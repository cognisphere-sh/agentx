// The db service's roles on Postgres: a login role for each agent agentx.json grants tables, which holds the agent's SQL to them, as SQLite's
// authorizer does (grants.ts). At each start the service makes the role, or takes back all it had, gives it a new password, kept in memory only, and
// grants it its tables; the roles of agents no longer granted go. The database's user, the URL's, does it: it owns the web app's tables, and needs
// CREATEROLE to make roles.

import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import pg from "pg";
import { webSchema } from "../../project/project-config.js";
import { deadlineMs } from "../shared/web-db.js";
import { type Grant, neverGranted } from "./grants.js";

/** An agent's role: its name and password, and the tables it is granted that the database had not yet when it was granted. */
export interface AgentRole {
	role: string;
	password: string;
	missing: string[];
}

// Postgres's longest name, in bytes.
const maxName = 63;

// How long a statement of the agent waits for another's lock, in ms, such as the web app's write.
const lockMs = 5000;

/** The error of a database user that may not make roles: the project's to fix, not a database that does not answer. */
export class CannotMakeRoles extends Error {}

/**
 * Makes each agent of `grants` its role on `client`, in its transaction, with its tables, and drops the roles of agents it no longer names; logs each
 * SECURITY DEFINER function a role may run. Throws CannotMakeRoles when the database's user may not make roles.
 */
export async function syncRoles(client: pg.PoolClient, grants: Map<string, Grant>): Promise<Map<string, AgentRole>> {
	const { rows } = await client.query<{ me: string; database: string; may: boolean }>(
		"SELECT current_user AS me, current_database() AS database, rolcreaterole OR rolsuper AS may FROM pg_roles WHERE rolname = current_user",
	);
	const [{ me, database, may }] = rows;
	if (!may) {
		throw new CannotMakeRoles(`the web app's database user, ${me}, cannot make roles: the db service makes one for each agent, so it needs CREATEROLE, as Supabase's postgres has.`);
	}
	const prefix = rolePrefix(database);
	const roles = new Map<string, AgentRole>();
	const ours = (await client.query<{ name: string }>("SELECT rolname AS name FROM pg_roles WHERE starts_with(rolname, $1)", [prefix])).rows.map(({ name }) => name);
	for (const [agent, grant] of grants) {
		const role = roleName(prefix, agent);
		const password = randomBytes(24).toString("hex");
		const name = id(role);
		// The password goes as SCRAM's verifier, so it is in no log of the server's.
		const secret = client.escapeLiteral(scramVerifier(password));
		await client.query(ours.includes(role) ? `ALTER ROLE ${name} LOGIN PASSWORD ${secret}` : `CREATE ROLE ${name} LOGIN PASSWORD ${secret}`);
		await takeBack(client, me, name);
		await client.query(`ALTER ROLE ${name} SET statement_timeout = ${deadlineMs}`);
		await client.query(`ALTER ROLE ${name} SET lock_timeout = ${lockMs}`);
		await client.query(`ALTER ROLE ${name} SET search_path = ${id(webSchema)}`);
		roles.set(agent, { role, password, missing: await grantTables(client, role, grant) });
	}
	for (const role of ours.filter((name) => ![...roles.values()].some((agent) => agent.role === name))) {
		await takeBack(client, me, id(role));
		await client.query(`DROP ROLE ${id(role)}`);
	}
	const definers = await client.query<{ fn: string; via: string | null; kind: string; target: string }>(definersSql, [[...roles.values()].map(({ role }) => role)]);
	for (const { fn, via, kind, target } of definers.rows) {
		const runs = via === null ? "" : `, which ${via} runs,`;
		console.error(`db: ${fn}${runs} is SECURITY DEFINER, and an agent may run it, as its owner, past its grant: REVOKE EXECUTE ON ${kind} ${target} FROM PUBLIC in a migration.`);
	}
	return roles;
}

// Each SECURITY DEFINER function, or procedure, outside pg_catalog that a role of $1 may run, as its owner, by its whole name, once for each function
// to revoke: PUBLIC may run one unless its owner revokes it. A role runs one by its name, with usage of its schema; through an aggregate, with usage of
// the aggregate's schema, whose functions run with its owner's right to, so the aggregate is revoked; or through an operator, with usage of the
// operator's schema, or a cast, which has none, as either runs its function with the role's own right to.
const definersSql = `WITH fn AS (
		SELECT p.oid, p.pronamespace AS schema, p.prosecdef AND n.nspname <> 'pg_catalog' AS definer, CASE p.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END AS kind,
			quote_ident(n.nspname) || '.' || quote_ident(p.proname) || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name
		FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
	), runs(definer, target, schema, via) AS (
		SELECT oid, oid, schema, NULL FROM fn
		UNION ALL SELECT s.fn, a.aggfnoid, f.schema, 'the aggregate ' || f.name FROM pg_aggregate a JOIN fn f ON f.oid = a.aggfnoid,
			unnest(ARRAY[a.aggtransfn, a.aggfinalfn, a.aggcombinefn, a.aggserialfn, a.aggdeserialfn, a.aggmtransfn, a.aggminvtransfn, a.aggmfinalfn]::oid[]) AS s(fn)
		UNION ALL SELECT o.oprcode, o.oprcode, o.oprnamespace, 'the operator ' || quote_ident(n.nspname) || '.' || o.oprname FROM pg_operator o JOIN pg_namespace n ON n.oid = o.oprnamespace
		UNION ALL SELECT castfunc, castfunc, NULL, 'the cast from ' || format_type(castsource, NULL) || ' to ' || format_type(casttarget, NULL) FROM pg_cast
	)
	SELECT DISTINCT ON (t.name) d.name AS fn, r.via, t.kind, t.name AS target
	FROM runs r JOIN fn d ON d.oid = r.definer JOIN fn t ON t.oid = r.target, unnest($1::text[]) AS g(role)
	WHERE d.definer AND (r.schema IS NULL OR has_schema_privilege(g.role, r.schema, 'USAGE')) AND has_function_privilege(g.role, r.target, 'EXECUTE')
	ORDER BY t.name, r.via NULLS FIRST`;

/**
 * Grants `role`, on `client`, the tables of `grant` the database has, the columns of those it may update, and usage of their schemas and of the
 * sequences of those it may write; with "*", then each table of the web app's that it may not read yet (everyTable). Answers those to grant again at
 * the next call: the tables the database has not yet, and those that lack a column it may update. A table the database's user may not grant, as it
 * neither owns it nor was granted it WITH GRANT OPTION, is logged and left out, as is one that is never granted (grants.ts).
 */
export async function grantTables(client: pg.PoolClient, role: string, grant: Grant): Promise<string[]> {
	// A name with no schema is the web app's, never one of Postgres's own that the search path would find first.
	type Found = { name: string; nsp: string | null; rel: string | null; table: string | null; schema: string | null; may: boolean; sequences: string[]; columns: string[] };
	const { rows } = await client.query<Found>(
		`SELECT g.name, n.nspname AS nsp, c.relname AS rel, quote_ident(n.nspname) || '.' || quote_ident(c.relname) AS table,
			CASE WHEN has_schema_privilege(n.oid, 'USAGE WITH GRANT OPTION') THEN quote_ident(n.nspname) END AS schema,
			has_table_privilege(c.oid, 'SELECT WITH GRANT OPTION') AND (g.name <> ALL($3)
				OR has_table_privilege(c.oid, 'INSERT WITH GRANT OPTION') AND has_table_privilege(c.oid, 'UPDATE WITH GRANT OPTION') AND has_table_privilege(c.oid, 'DELETE WITH GRANT OPTION'))
				AND (g.name <> ALL($4) OR has_table_privilege(c.oid, 'UPDATE WITH GRANT OPTION')) AS may,
			ARRAY(SELECT quote_ident(sn.nspname) || '.' || quote_ident(s.relname) FROM pg_depend d JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S'
				JOIN pg_namespace sn ON sn.oid = s.relnamespace WHERE d.refobjid = c.oid AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
				AND CASE WHEN s.relkind = 'S' THEN has_sequence_privilege(s.oid, 'USAGE WITH GRANT OPTION') END) AS sequences,
			ARRAY(SELECT a.attname FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns
		FROM unnest($1::text[]) AS g(name) LEFT JOIN pg_class c ON c.oid = to_regclass(CASE WHEN strpos(g.name, '.') > 0 THEN g.name ELSE $2 || '.' || g.name END)
		LEFT JOIN pg_namespace n ON n.oid = c.relnamespace`,
		[[...grant.read], webSchema, [...grant.write], [...grant.update.keys()]],
	);
	const name = id(role);
	const granted: Found[] = [];
	for (const row of rows) {
		const { nsp, rel, table } = row;
		if (nsp === null || rel === null) continue;
		// The table Postgres found, whatever the name's text, as grantsOf checked only the text.
		const never = neverGranted(nsp, rel, grant.write.has(row.name) || grant.update.has(row.name));
		if (never !== undefined) console.error(`db: agentx.json grants ${table}${never}.`);
		else if (!row.may) console.error(`db: agentx.json grants ${table}, which the web app's database user may not grant, so no agent may use it: its owner grants it to that user WITH GRANT OPTION.`);
		else granted.push(row);
	}
	const again = rows.filter((row) => row.table === null).map((row) => row.name);
	// A schema the user may not grant, such as public, whose usage every role has, is left as it is.
	for (const schema of new Set(granted.flatMap((row) => row.schema ?? []))) await client.query(`GRANT USAGE ON SCHEMA ${schema} TO ${name}`);
	for (const { name: table, table: qualified, sequences, columns } of granted) {
		const write = grant.write.has(table);
		// A column a migration has not made yet is granted at the next call, as a table is.
		const update = [...(grant.update.get(table) ?? [])];
		const found = update.filter((column) => columns.includes(column));
		if (found.length < update.length) again.push(table);
		const privileges = write ? "SELECT, INSERT, UPDATE, DELETE" : found.length > 0 ? `SELECT, UPDATE (${found.map(id).join(", ")})` : "SELECT";
		await client.query(`GRANT ${privileges} ON ${qualified} TO ${name}`);
		if (write) for (const sequence of sequences) await client.query(`GRANT USAGE ON SEQUENCE ${sequence} TO ${name}`);
	}
	if (grant.readAll) {
		const every = { read: new Set((await everyTable(client, role)).map((table) => table.name)), write: new Set<string>(), update: new Map<string, Set<string>>(), readAll: false };
		if (every.read.size > 0) await grantTables(client, role, every);
	}
	return again;
}

/**
 * The tables "*" reads: each of the web app's schema, by its whole name, but the private ones (grants.ts), with whether the database's user may grant
 * it. Tables only: a view reads with its owner's rights, so one over a private table would open it. With `role`, only those it may not read yet.
 */
export async function everyTable(client: pg.ClientBase | pg.Pool, role?: string): Promise<{ name: string; may: boolean }[]> {
	const { rows } = await client.query<{ name: string; rel: string; may: boolean }>(
		`SELECT quote_ident(n.nspname) || '.' || quote_ident(c.relname) AS name, c.relname AS rel, has_table_privilege(c.oid, 'SELECT WITH GRANT OPTION') AS may
		FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND ($2::name IS NULL OR NOT has_table_privilege($2::name, c.oid, 'SELECT'))
		ORDER BY c.relname`,
		[webSchema, role ?? null],
	);
	return rows.filter(({ rel }) => neverGranted(webSchema, rel, false) === undefined).map(({ name, may }) => ({ name, may }));
}

/** The role of `agent` with `prefix`, its database's: the agent's name, cut and told apart by a hash when the whole would be longer than Postgres takes. */
export function roleName(prefix: string, agent: string): string {
	const whole = `${prefix}${agent}`;
	return whole.length <= maxName ? whole : `${prefix}${agent.slice(0, maxName - prefix.length - 9)}_${hash(agent)}`;
}

/** The start of the name of every role the db service makes in the database `database`: roles are the server's, so two projects' do not clash. */
export const rolePrefix = (database: string) => `agentx_${hash(database)}_`;

// Takes back all `role` has in the database: its privileges, and anything it made, such as a large object. Postgres lets only a member of the role
// do it, so the database's user, `me`, becomes one, by name: GRANT ... TO current_user ends Supabase's server.
async function takeBack(client: pg.PoolClient, me: string, role: string): Promise<void> {
	await client.query(`GRANT ${role} TO ${id(me)}`);
	await client.query(`DROP OWNED BY ${role}`);
}

// SCRAM-SHA-256's verifier of `password`, as Postgres keeps it, from RFC 5802 and 7677.
function scramVerifier(password: string): string {
	const iterations = 4096;
	const salt = randomBytes(16);
	const salted = pbkdf2Sync(password, salt, iterations, 32, "sha256");
	const stored = createHash("sha256").update(createHmac("sha256", salted).update("Client Key").digest()).digest("base64");
	const server = createHmac("sha256", salted).update("Server Key").digest("base64");
	return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored}:${server}`;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 8);
const id = (name: string) => pg.escapeIdentifier(name);
