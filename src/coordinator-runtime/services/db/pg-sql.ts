// The db service on Postgres: each agent's SQL runs on a pool of its own role's connections (pg-roles.ts), so the database holds it to the tables
// agentx.json grants it. A call is one transaction: its statements, in order, each of which must start as a query or a write does, all checked before
// any is sent, each sent with the extended protocol, which takes one statement only, and read with a cursor, so no more rows come than the answer
// holds. The connection is reset after, so nothing a statement set outlives its call.
//
// The rows are read in one go: Postgres reads statement_timeout anew at each read of a cursor, so a statement that set it to 0 in its first rows
// would run on unbounded in a later read. For the same reason, each statement after the first gets the timeout again.

import pg from "pg";
import Cursor from "pg-cursor";
import type { ApiResponse } from "../../api-server.js";
import { webSchema } from "../../project/project-config.js";
import { deadlineMs, noDatabase } from "../shared/web-db.js";
import { connectMs, inTransaction, quiet, timedOut, webPool } from "../shared/web-pg.js";
import { failedCheck, grantHint, maxAnswer, maxRows, named, noGrant, notCommitted, notOneStatement, onlyThose, plainValues, ranOver, refused, Rows, statementsOf } from "./answers.js";
import { type Grant, noTables } from "./grants.js";
import { type AgentRole, everyTable, grantTables, syncRoles } from "./pg-roles.js";

// An agent's way to the database: its role, its grant, and its pool.
type AgentDb = AgentRole & { grant: Grant; pool: pg.Pool };

// The most bytes the server may send for a call: rows larger than the answer's cap, such as SELECT repeat('x', 1e9), are stopped as they come,
// before they fill the coordinator's memory. Twice the cap, as a value takes more bytes as text, such as a bytea in hex, than as JSON.
const maxBytes = 2 * maxAnswer;

// The server stops a statement at the deadline itself (pg-roles.ts); the coordinator ends one it did not stop a moment later.
const graceMs = 1000;

// The first words of a statement the service sends: any other, such as DO or CALL, whose block may catch the deadline's cancel and run on, or
// EXPLAIN ANALYZE, which runs its statement, is refused before it reaches the server.
const sent = new Set(["SELECT", "INSERT", "UPDATE", "DELETE", "MERGE", "WITH", "VALUES", "TABLE"]);

// The commands a call may commit, as Postgres reports them; any other is rolled back and refused.
const committed = new Set(["SELECT", "INSERT", "UPDATE", "DELETE", "MERGE"]);

// Postgres's types as JSON: a bigint as a BigInt, which the answer turns into a number or its digits; a date or time as Postgres writes it, as a
// JavaScript Date would move it to the coordinator's time zone.
const asText = new Set([1082, 1083, 1114, 1184, 1186, 1266]);
const types = {
	getTypeParser: ((oid: number, format?: "text" | "binary") =>
		asText.has(oid) ? (text: string) => text : oid === 20 ? (text: string) => BigInt(text) : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
};

// Whether the role owns a large object, which lives outside any table until the next start takes it back: only the call's statements can have made
// it, as each start takes back all a role made, and no call commits one, so it is asked once, before the commit. Named in full, as the search path
// finds a temporary table of the same name first. The owner is compared by name: a cast of current_user to regrole folds it to lower case.
const madeLargeObject = "SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_largeobject_metadata WHERE pg_catalog.pg_get_userbyid(lomowner) = current_user) AS made";

// A cursor that refuses COPY, which pg-cursor does not take, should one get past the first word's check: one from the coordinator is failed, and
// data to it is dropped, so the statement ends.
class AgentCursor extends Cursor<Record<string, unknown>> {
	handleCopyInResponse(connection: pg.Connection): void {
		(connection as pg.Connection & { sendCopyFail(message: string): void }).sendCopyFail(onlyThose);
	}
	handleCopyData(): void {}
}

/** The db service's agents on Postgres: their roles, made at start, and their calls. */
export class PgAgents {
	private constructor(
		// The database's user's own connections: for the roles, the tables route, and to end a call.
		private readonly coordinator: pg.Pool,
		private readonly agents: Map<string, AgentDb>,
	) {}

	/** Connects to the database at `url` and makes the roles of `grants`. Throws when it cannot. */
	static async open(url: string, grants: Map<string, Grant>): Promise<PgAgents> {
		const coordinator = webPool(url, 3);
		try {
			const roles = await inTransaction(coordinator, (client) => syncRoles(client, grants));
			const agents = new Map([...roles].map(([agent, role]) => [agent, { ...role, grant: grants.get(agent) as Grant, pool: agentPool(url, role) }]));
			return new PgAgents(coordinator, agents);
		} catch (error) {
			await coordinator.end();
			throw error;
		}
	}

	/** The tables route for `agent`: each table its role was granted, with its CREATE TABLE statement, and those the database has not yet. */
	async tables(agent: string): Promise<ApiResponse> {
		const db = this.agents.get(agent);
		if (db !== undefined) await this.granted(db);
		const { rows: schema } = await this.coordinator.query<{ none: boolean }>("SELECT to_regnamespace($1) IS NULL AS none", [webSchema]);
		if (schema[0].none) return refused(noDatabase);
		const grant = db?.grant ?? noTables();
		const every = grant.readAll ? (await everyTable(this.coordinator)).map(({ name }) => name) : [];
		const { rows } = await this.coordinator.query<{ name: string; table: string | null; sql: string | null }>(tablesSql, [[...grant.read, ...every], webSchema, db?.role ?? null]);
		// A table "*" reads that the grant names too is listed once, as named.
		const tables = new Map<string, { name: string; access: string; update?: string[]; sql: string | null }>();
		for (const { name, table, sql } of rows) {
			if (table === null || (tables.has(table) && !grant.read.has(name))) continue;
			const update = grant.update.get(name);
			tables.set(table, { name: table, access: grant.write.has(name) ? "write" : "read", ...(update === undefined ? {} : { update: [...update] }), sql });
		}
		return { status: 200, body: { database: "postgres", tables: [...tables.values()], missing: rows.filter(({ table }) => table === null).map(({ name }) => name) } };
	}

	/** The query route for `agent`: `body`'s statements, as its role, in one transaction. */
	async query(agent: string, body: Record<string, unknown> | undefined): Promise<ApiResponse> {
		const given = statementsOf(body);
		if ("status" in given) return given;
		const { list, statements } = given;
		// Every statement is checked before any is sent.
		for (const [index, { sql, params }] of statements.entries()) {
			const word = firstWord(sql);
			const wrong = !Array.isArray(params)
				? refused('"params" is a list, for each $1, $2 and on.')
				: !plainValues(params)
					? refused('A value in "params" is text, a number or null: write true and false as 1 and 0.')
					: word === ""
						? notOneStatement
						: !sent.has(word)
							? notCommitted
							: undefined;
			if (wrong !== undefined) return named(list, index, wrong);
		}
		const db = this.agents.get(agent);
		if (db === undefined) return noGrant;
		await this.granted(db);
		const client = await db.pool.connect();
		// Ends the call: the server's process first, so nothing it holds, such as a lock, outlives it, then the connection, so no more comes.
		let stopped: "late" | "large" | undefined;
		const stop = (why: "late" | "large") => {
			if (stopped !== undefined) return;
			stopped = why;
			this.coordinator.query("SELECT pg_terminate_backend($1)", [(client as pg.PoolClient & { processID: number }).processID]).catch(() => {});
			client.connection.stream.destroy();
		};
		let bytes = 0;
		const count = (chunk: Buffer) => {
			bytes += chunk.length;
			if (bytes > maxBytes) stop("large");
		};
		client.connection.stream.on("data", count);
		const started = Date.now();
		const deadline = setTimeout(() => stop("late"), deadlineMs + graceMs);
		let open = false;
		let committing = false;
		// The statement running, which a refusal names; none for COMMIT, such as a deferred constraint's failure.
		let at: number | undefined;
		try {
			await client.query("BEGIN");
			open = true;
			const rows = new Rows();
			const results: unknown[] = [];
			for (const [index, { sql, params, expect }] of statements.entries()) {
				at = index;
				// The first statement has the role's timeout; one may lift it for the rest of the transaction, so each after it has what is left of the call's.
				if (index > 0) await client.query(`SET LOCAL statement_timeout = ${Math.max(1, deadlineMs - (Date.now() - started))}`);
				const answer = await statement(client, sql, params as unknown[], rows);
				const refusal = answer.status === 200 ? failedCheck(expect, answer.body) : answer;
				if (refusal !== undefined) return named(list, index, refusal);
				results.push(answer.body);
			}
			at = undefined;
			if ((await client.query<{ made: boolean }>(madeLargeObject)).rows[0].made) return named(list, undefined, notCommitted);
			committing = true;
			await client.query("COMMIT");
			open = false;
			return { status: 200, body: list ? { results } : results[0] };
		} catch (error) {
			if (stopped !== undefined) return committing ? notKnown : stopped === "late" ? ranOver : tooLarge;
			const refusal = await this.refusal(error as Error & { code?: string }, db.grant);
			// The call's own limit, not a statement's.
			return refusal === ranOver ? refusal : named(list, at, refusal);
		} finally {
			clearTimeout(deadline);
			client.connection.stream.off("data", count);
			if (stopped !== undefined) client.release(true);
			else await reset(client, open);
		}
	}

	/** Ends every pool. */
	async close(): Promise<void> {
		await Promise.all([this.coordinator, ...[...this.agents.values()].map(({ pool }) => pool)].map((pool) => pool.end()));
	}

	// Grants the tables of `db` that were missing at its last grant, or lacked a column it may update, as the web app's migrations may have made them
	// since; and with "*", each table of the web app's it may not read yet: one query finds them, and a grant comes only when there is one.
	private async granted(db: AgentDb): Promise<void> {
		const every = db.grant.readAll ? (await everyTable(this.coordinator, db.role)).filter(({ may }) => may).map(({ name }) => name) : [];
		if (db.missing.length === 0 && every.length === 0) return;
		const again = { ...db.grant, read: new Set([...db.missing, ...every]), readAll: false };
		db.missing = await inTransaction(this.coordinator, (client) => grantTables(client, db.role, again));
	}

	// The refusal of `error`, with what the agent may use after one for a table, or that the web app has not made its tables yet.
	private async refusal({ code, message }: Error & { code?: string }, grant: Grant): Promise<ApiResponse> {
		// A failed COPY has the code of a stopped statement too.
		if (code === timedOut && message.includes("statement timeout")) return ranOver;
		if (code === "42601" && message.includes("multiple commands")) return notOneStatement;
		const text = message.replace(/\.?$/, ".");
		if (code !== "42501" && code !== "42P01") return refused(text);
		const { rows } = await this.coordinator.query<{ none: boolean }>("SELECT to_regnamespace($1) IS NULL AS none", [webSchema]);
		return refused(rows[0].none ? noDatabase : `${text} ${grantHint(grant)}`);
	}
}

// The refusal of an answer that the server sent more of than the cap.
const tooLarge = refused(`The answer is over ${maxAnswer / 1e6} MB: select fewer columns, or fewer rows with LIMIT.`);

// The answer of a call the service ended as it committed, such as one whose many notifications made its commit long: the server may have
// committed it or not.
const notKnown = refused(
	`The call ran over ${deadlineMs / 1000} s and was stopped as it committed, so whether its change was made is not known: read the rows before you write them again.`,
);

// The first word of `sql` as Postgres reads it, after white space, semicolons, comments, a -- one ending at \n or \r and a /* */ one nesting, and
// opening parentheses, with its letters in upper case, as a keyword is in any case; its first character when it starts with no word, "" for none.
function firstWord(sql: string): string {
	let at = 0;
	while (at < sql.length) {
		if (" \t\n\r\f\v;(".includes(sql[at])) at++;
		else if (sql.startsWith("--", at)) while (at < sql.length && sql[at] !== "\n" && sql[at] !== "\r") at++;
		else if (sql.startsWith("/*", at)) at = commentEnd(sql, at);
		else break;
	}
	const word = /^[A-Za-z_\x80-\uffff][A-Za-z0-9_$\x80-\uffff]*/.exec(sql.slice(at))?.[0] ?? sql.slice(at, at + 1);
	// Only ASCII's letters, as Postgres: in JavaScript, the long s, ſ, is an S in upper case.
	return word.replace(/[a-z]/g, (letter) => letter.toUpperCase());
}

// Where the comment that starts at `at` in `sql` ends: Postgres's comments nest.
function commentEnd(sql: string, at: number): number {
	let depth = 0;
	for (let i = at; i < sql.length; i++) {
		if (sql.startsWith("/*", i)) {
			depth++;
			i++;
		} else if (sql.startsWith("*/", i)) {
			depth--;
			i++;
			if (depth === 0) return i + 1;
		}
	}
	return sql.length;
}

// Runs `sql` with `params` on `client`, in its transaction, and answers its rows within what the call's caps, `rows`, leave, or its changes;
// notCommitted for another statement, and notOneStatement for none.
async function statement(client: pg.PoolClient, sql: string, params: unknown[], rows: Rows): Promise<ApiResponse> {
	const cursor = client.query(new AgentCursor(sql, params, { types }));
	// One row past the cap, so the answer knows there are more.
	const { found, result } = await new Promise<{ found: Record<string, unknown>[]; result: pg.QueryResult }>((resolve, reject) =>
		cursor.read(maxRows + 1, (error, found, result) => (error ? reject(error) : resolve({ found, result }))),
	);
	await cursor.close();
	// The command is known once the statement is done, so not for one with rows past the cap; a statement that is done has one, but SQL that holds
	// none, such as /* /* */ */, as Postgres's comments nest.
	if (result.command === null && found.length <= maxRows) return notOneStatement;
	if (result.command !== null && !committed.has(result.command)) return notCommitted;
	return result.fields.length === 0 ? { status: 200, body: { changes: result.rowCount ?? 0 } } : rows.answer(found);
}

// Rolls back a transaction left `open`, and resets the session, so nothing an agent's statement set, such as a temporary table, a setting or an
// advisory lock, reaches its next call; then gives the connection back, or drops it when it cannot be reset.
async function reset(client: pg.PoolClient, open: boolean): Promise<void> {
	try {
		if (open) await client.query("ROLLBACK");
		await client.query("DISCARD ALL");
		client.release();
	} catch (error) {
		client.release(error as Error);
	}
}

// The pool of the role of an agent, on the database at `url`.
function agentPool(url: string, { role, password }: AgentRole): pg.Pool {
	const at = new URL(url);
	at.username = role;
	at.password = password;
	return quiet(new pg.Pool({ connectionString: at.href, max: 2, connectionTimeoutMillis: connectMs }));
}

// Each table of $1, by its name, that the role $3 was granted, with its own name and a CREATE TABLE statement made from Postgres's catalog; a null
// table for one not there. A name with no schema is the web app's, $2. One the service left out, and logged, is not listed.
const tablesSql = `SELECT g.name, c.oid::regclass::text AS table,
	'CREATE TABLE ' || c.oid::regclass::text || ' (' || concat_ws(', ',
		(SELECT string_agg(quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod)
			|| CASE a.attidentity WHEN 'a' THEN ' GENERATED ALWAYS AS IDENTITY' WHEN 'd' THEN ' GENERATED BY DEFAULT AS IDENTITY' ELSE '' END
			|| CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END
			|| CASE WHEN a.attgenerated = 's' THEN ' GENERATED ALWAYS AS (' || pg_get_expr(d.adbin, d.adrelid) || ') STORED'
				ELSE COALESCE(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') END, ', ' ORDER BY a.attnum)
			FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
			WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
		(SELECT string_agg(pg_get_constraintdef(k.oid), ', ' ORDER BY k.contype DESC, k.conname)
			FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype IN ('p', 'u', 'f', 'c'))) || ')' AS sql
	FROM unnest($1::text[]) AS g(name) LEFT JOIN pg_class c ON c.oid = to_regclass(CASE WHEN strpos(g.name, '.') > 0 THEN g.name ELSE $2 || '.' || g.name END)
	WHERE c.oid IS NULL OR has_table_privilege($3::name, c.oid, 'SELECT')
	ORDER BY g.name`;
