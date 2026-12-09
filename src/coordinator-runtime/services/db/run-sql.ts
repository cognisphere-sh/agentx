// The process of one call of the db service (web-db.ts says why a process): it reads the call on stdin, opens the web app's database, read-only for
// tables, under the agent's grant for a query, runs the call, closes the file, and writes its answer on stdout as JSON. Several statements, or one
// with a check, run as one transaction, which closing the file rolls back unless they all hold.

import { constants, type DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import type { ApiResponse } from "../../api-server.js";
import { webSchema } from "../../project/project-config.js";
import { noDatabase, openWebDb, readCall, writeAnswer } from "../shared/web-db.js";
import { failedCheck, grantHint, jsonValue, named, noStatement, notOneStatement, plainValues, refused, Rows, type Statement, statementsOf } from "./answers.js";
import { authorizer, type Grant, neverGranted } from "./grants.js";

/** A call, as the service writes it on stdin: the database file, the agent's grant, the route, and the call's body, parsed. */
export interface SqlCall {
	file: string;
	grant: { read: string[]; write: string[]; update: Record<string, string[]>; readAll: boolean };
	route: "tables" | "query";
	body: Record<string, unknown> | undefined;
}

// The longest text or blob SQLite makes or reads, in bytes, so one value cannot fill the process's memory, such as a zeroblob(1e9).
const maxValue = 16_000_000;

// SQLite's code for a statement its authorizer refused.
const sqliteAuth = 23;

function answer(): ApiResponse {
	const db = openWebDb(call.file, call.route === "tables");
	if (db === undefined) return refused(noDatabase);
	try {
		// "*" reads every table of the file but the private ones, those there now: one a migration made since the last call too. Tables only, as
		// pragma_table_list tells them apart and sqlite_schema does not: no virtual table, such as an FTS5 index, nor the shadow tables of its data.
		if (grant.readAll) {
			for (const { name } of db.prepare("SELECT lower(name) AS name FROM pragma_table_list WHERE schema = 'main' AND type = 'table'").all() as { name: string }[]) {
				if (neverGranted(webSchema, name, false) === undefined) grant.read.add(name);
			}
		}
		if (call.route === "tables") return tables(db);
		db.enableDefensive(true);
		db.limits.length = maxValue;
		const names = new Set((db.prepare("SELECT lower(name) AS name FROM sqlite_schema").all() as { name: string }[]).map(({ name }) => name));
		const allow = authorizer(grant);
		return query(db, (action, table, column) => {
			const answer = allow(action, table, column);
			// SQLite names a WITH table a query reads no column of, as in count(*), as it names a table, and does not say it is one; nor is SQLite's own.
			const name = (table ?? "").toLowerCase();
			if (answer === constants.SQLITE_DENY && action === constants.SQLITE_READ && column === "" && name !== "" && !names.has(name) && !/^(sqlite|pragma)_/.test(name)) withTable = table ?? undefined;
			return answer;
		});
	} finally {
		db.close();
	}
}

function tables(db: DatabaseSync): ApiResponse {
	const schema = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table'").all() as { name: string; sql: string }[];
	const tables = schema.flatMap(({ name, sql }) => {
		const table = name.toLowerCase();
		const update = grant.update.get(table);
		return grant.read.has(table) ? [{ name, access: grant.write.has(table) ? "write" : "read", ...(update === undefined ? {} : { update: [...update] }), sql }] : [];
	});
	const found = new Set(tables.map(({ name }) => name.toLowerCase()));
	return { status: 200, body: { database: "sqlite", tables, missing: [...grant.read].filter((name) => !found.has(name)) } };
}

// Runs the call's statements under `guard`, the agent's authorizer: several, or one with a check, between BEGIN IMMEDIATE, which takes the write
// lock first, so no write of the web app's comes between them, and COMMIT, which only the service may send. For a grant that writes nothing, a plain
// BEGIN: its statements read one snapshot, as the file is in WAL mode, and hold no lock a write of the web app's would wait for. A refusal leaves the
// transaction open, and closing the file rolls it back.
function query(db: DatabaseSync, guard: (action: number, table: string | null, column: string | null) => number): ApiResponse {
	const given = statementsOf(call.body);
	if ("status" in given) return given;
	const { list, statements } = given;
	for (const [index, statement] of statements.entries()) {
		const wrong = wrongValues(statement);
		if (wrong !== undefined) return named(list, index, wrong);
	}
	const whole = list || statements[0].expect !== undefined;
	try {
		if (whole) db.exec(grant.write.size === 0 && grant.update.size === 0 ? "BEGIN" : "BEGIN IMMEDIATE");
		db.setAuthorizer(guard);
		const results: unknown[] = [];
		for (const [index, statement] of statements.entries()) {
			const answer = run(db, statement);
			const refusal = answer.status === 200 ? failedCheck(statement.expect, answer.body) : answer;
			if (refusal !== undefined) return named(list, index, refusal);
			results.push(answer.body);
		}
		db.setAuthorizer(null);
		if (whole) db.exec("COMMIT");
		return { status: 200, body: list ? { results } : results[0] };
	} catch (error) {
		// BEGIN IMMEDIATE that waited too long for the web app's write, or a COMMIT that failed: the call's, not a statement's.
		return refused((error as Error).message.replace(/\.?$/, "."));
	}
}

// The refusal of `statement`'s values, or of SQL that holds no statement; undefined when they are fine.
function wrongValues({ sql, params }: Statement): ApiResponse | undefined {
	if (typeof params !== "object" || params === null) return refused('"params" is a list, for each ?, or an object, for each :name.');
	// Later Node 26 versions bind true and false as 1 and 0, and 26.0 refuses them: the rule is checked here, so it is the same on each.
	if (!plainValues(params)) return refused('A value in "params" is text, a number or null: write true and false as 1 and 0.');
	// Node 26.0 prepares SQL with no statement, and later versions throw: refuse it first, so the answer is the same on each.
	return noStatement(sql) ? notOneStatement : undefined;
}

// Runs one statement: its rows, within what the call's caps leave, or its changes; or SQLite's refusal, with what the agent may use.
function run(db: DatabaseSync, { sql, params }: Statement): ApiResponse {
	try {
		const statement = db.prepare(sql);
		if (!oneStatement(sql, statement)) return notOneStatement;
		statement.setReadBigInts(true);
		const bound = (Array.isArray(params) ? params : [params]) as SQLInputValue[];
		if (statement.columns().length === 0) {
			const { changes, lastInsertRowid } = statement.run(...bound);
			return { status: 200, body: { changes: jsonValue(changes), lastInsertRowid: jsonValue(lastInsertRowid) } };
		}
		return rows.answer(statement.iterate(...bound));
	} catch (error) {
		return refused(`${(error as Error).message.replace(/\.?$/, ".")}${(error as { errcode?: number }).errcode === sqliteAuth ? ` ${hint()}` : ""}`);
	}
}

// What the agent may use, after a refusal; or, for a WITH table read by no column, how to read it.
function hint(): string {
	if (withTable !== undefined) return `${withTable} is no table of the database, so a WITH table: read it by a column, such as count(n) in place of count(*).`;
	return grantHint(grant);
}

// Whether `sql` is the one statement `statement` compiled: SQLite compiles the first and leaves the rest, which the authorizer never saw, so what
// follows it may hold only spaces, comments and semicolons.
function oneStatement(sql: string, statement: StatementSync): boolean {
	let first: string;
	try {
		first = statement.sourceSQL;
	} catch {
		return false;
	}
	const at = sql.indexOf(first);
	if (at < 0) return false;
	return noStatement(sql.slice(at + first.length));
}

const call = await readCall<SqlCall>();
const grant: Grant = {
	read: new Set(call.grant.read),
	write: new Set(call.grant.write),
	update: new Map(Object.entries(call.grant.update).map(([table, columns]) => [table, new Set(columns)])),
	readAll: call.grant.readAll,
};
// The rows of the call's statements, within its caps.
const rows = new Rows();
// A WITH table the authorizer refused, as it was read by no column, for the hint.
let withTable: string | undefined;
writeAnswer(answer());
