// The process of one call of the db service (web-db.ts says why a process): it reads the call on stdin, opens the web app's database, read-only for
// tables, under the agent's grant for a query, runs the call, closes the file, and writes its answer on stdout as JSON.

import { constants, type DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import type { ApiResponse } from "../../api-server.js";
import { noDatabase, openWebDb, readCall, writeAnswer } from "../shared/web-db.js";
import { grantHint, jsonValue, noStatement, notOneStatement, plainValues, refused, Rows } from "./answers.js";
import { authorizer, type Grant } from "./grants.js";

/** A call, as the service writes it on stdin: the database file, the agent's grant by its tables, the route, and the call's body, parsed. */
export interface SqlCall {
	file: string;
	grant: { read: string[]; write: string[] };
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
		if (call.route === "tables") return tables(db);
		db.enableDefensive(true);
		db.limits.length = maxValue;
		const names = new Set((db.prepare("SELECT lower(name) AS name FROM sqlite_schema").all() as { name: string }[]).map(({ name }) => name));
		const allow = authorizer(grant);
		db.setAuthorizer((action, table, column) => {
			const answer = allow(action, table);
			// SQLite names a WITH table a query reads no column of, as in count(*), as it names a table, and does not say it is one; nor is SQLite's own.
			const name = (table ?? "").toLowerCase();
			if (answer === constants.SQLITE_DENY && action === constants.SQLITE_READ && column === "" && name !== "" && !names.has(name) && !/^(sqlite|pragma)_/.test(name)) withTable = table ?? undefined;
			return answer;
		});
		return query(db);
	} finally {
		db.close();
	}
}

function tables(db: DatabaseSync): ApiResponse {
	const schema = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table'").all() as { name: string; sql: string }[];
	const tables = schema.flatMap(({ name, sql }) => (grant.read.has(name.toLowerCase()) ? [{ name, access: grant.write.has(name.toLowerCase()) ? "write" : "read", sql }] : []));
	const found = new Set(tables.map(({ name }) => name.toLowerCase()));
	return { status: 200, body: { database: "sqlite", tables, missing: [...grant.read].filter((name) => !found.has(name)) } };
}

function query(db: DatabaseSync): ApiResponse {
	const given = call.body;
	if (given === undefined || typeof given.sql !== "string") return refused('The body must be JSON: { "sql", "params"? }.');
	const { params = [] } = given;
	if (typeof params !== "object" || params === null) return refused('"params" is a list, for each ?, or an object, for each :name.');
	// Later Node 26 versions bind true and false as 1 and 0, and 26.0 refuses them: the rule is checked here, so it is the same on each.
	if (!plainValues(params)) {
		return refused('A value in "params" is text, a number or null: write true and false as 1 and 0.');
	}
	// Node 26.0 prepares SQL with no statement, and later versions throw: refuse it first, so the answer is the same on each.
	if (noStatement(given.sql)) return notOneStatement;
	try {
		const statement = db.prepare(given.sql);
		if (!oneStatement(given.sql, statement)) return notOneStatement;
		statement.setReadBigInts(true);
		const bound = (Array.isArray(params) ? params : [params]) as SQLInputValue[];
		if (statement.columns().length === 0) {
			const { changes, lastInsertRowid } = statement.run(...bound);
			return { status: 200, body: { changes: jsonValue(changes), lastInsertRowid: jsonValue(lastInsertRowid) } };
		}
		const rows = new Rows();
		for (const found of statement.iterate(...bound)) {
			const added = rows.add(found);
			if (added !== "added") return rows.answer(added);
		}
		return rows.answer("added");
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
const grant: Grant = { read: new Set(call.grant.read), write: new Set(call.grant.write) };
// A WITH table the authorizer refused, as it was read by no column, for the hint.
let withTable: string | undefined;
writeAnswer(answer());
