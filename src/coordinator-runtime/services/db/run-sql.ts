// The process of one call of the db service (web-db.ts says why a process): it reads the call on stdin, opens the web app's database, read-only for
// tables, under the agent's grant for a query, runs the call, closes the file, and writes its answer on stdout as JSON.

import { constants, type DatabaseSync, type SQLInputValue, type StatementSync } from "node:sqlite";
import type { ApiResponse } from "../../api-server.js";
import { noDatabase, openWebDb, readCall, writeAnswer } from "../shared/web-db.js";
import { authorizer, type Grant } from "./grants.js";

/** A call, as the service writes it on stdin: the database file, the agent's grant by its tables, the route, and the call's body, parsed. */
export interface SqlCall {
	file: string;
	grant: { read: string[]; write: string[] };
	route: "tables" | "query";
	body: Record<string, unknown> | undefined;
}

// The most rows a call answers, and the most bytes of JSON; the agent pages with LIMIT and OFFSET.
const maxRows = 1000;
const maxAnswer = 32_000_000;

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
	return { status: 200, body: { tables, missing: [...grant.read].filter((name) => !found.has(name)) } };
}

function query(db: DatabaseSync): ApiResponse {
	const given = call.body;
	if (given === undefined || typeof given.sql !== "string") return refused('The body must be JSON: { "sql", "params"? }.');
	const { params = [] } = given;
	if (typeof params !== "object" || params === null) return refused('"params" is a list, for each ?, or an object, for each :name.');
	// Later Node 26 versions bind true and false as 1 and 0, and 26.0 refuses them: the rule is checked here, so it is the same on each.
	if (!Object.values(params).every((value) => value === null || typeof value === "string" || typeof value === "number")) {
		return refused('A value in "params" is text, a number or null: write true and false as 1 and 0.');
	}
	// Node 26.0 prepares SQL with no statement, and later versions throw: refuse it first, so the answer is the same on each.
	if (noStatement(given.sql)) return refused("Send one SQL statement per call.");
	try {
		const statement = db.prepare(given.sql);
		if (!oneStatement(given.sql, statement)) return refused("Send one SQL statement per call.");
		statement.setReadBigInts(true);
		const bound = (Array.isArray(params) ? params : [params]) as SQLInputValue[];
		if (statement.columns().length === 0) {
			const { changes, lastInsertRowid } = statement.run(...bound);
			return { status: 200, body: { changes: jsonValue(changes), lastInsertRowid: jsonValue(lastInsertRowid) } };
		}
		const rows: Record<string, unknown>[] = [];
		let bytes = 0;
		for (const found of statement.iterate(...bound)) {
			const row = Object.fromEntries(Object.entries(found).map(([column, value]) => [column, jsonValue(value)]));
			bytes += JSON.stringify(row).length;
			if (rows.length === maxRows || (bytes > maxAnswer && rows.length > 0)) return { status: 200, body: { rows, more: true } };
			if (bytes > maxAnswer) return refused(`A row is over ${maxAnswer / 1e6} MB as JSON: select fewer columns.`);
			rows.push(row);
		}
		return { status: 200, body: { rows } };
	} catch (error) {
		return refused(`${(error as Error).message.replace(/\.?$/, ".")}${(error as { errcode?: number }).errcode === sqliteAuth ? ` ${hint()}` : ""}`);
	}
}

// What the agent may use, after a refusal; or, for a WITH table read by no column, how to read it.
function hint(): string {
	if (withTable !== undefined) return `${withTable} is no table of the database, so a WITH table: read it by a column, such as count(n) in place of count(*).`;
	const { read, write } = grant;
	const only = [...read].filter((table) => !write.has(table));
	const may = read.size === 0 ? "agentx.json grants you no table" : `You may read and write ${list(write)}, and only read ${list(only)}`;
	return `${may}; the tables route shows them. A query that needs another table, or a change to the schema, is for the project's developer: a grant in agentx.json, or a migration of the web app.`;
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

// Whether `sql` holds only spaces, semicolons and comments.
const noStatement = (sql: string) => sql.replace(/\s+|;|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, "") === "";

// A value of SQLite as JSON: a whole number past what JSON keeps exactly as its digits, and a blob as base64.
function jsonValue(value: unknown): unknown {
	if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString("base64") };
	return value;
}

const list = (tables: Iterable<string>) => [...tables].join(", ") || "none";

// The service's refused, which this process does not import: it would load the API server.
const refused = (error: string): ApiResponse => ({ status: 400, body: { error } });

const call = await readCall<SqlCall>();
const grant: Grant = { read: new Set(call.grant.read), write: new Set(call.grant.write) };
// A WITH table the authorizer refused, as it was read by no column, for the hint.
let withTable: string | undefined;
writeAnswer(answer());
