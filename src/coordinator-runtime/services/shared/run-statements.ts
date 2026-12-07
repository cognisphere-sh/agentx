// The process of one call of a service's own SQL on the web app's database, such as the pages service's: it reads the call on stdin, runs its
// statements in one transaction, closes the file, and writes its answer on stdout as JSON. The service writes the statements, so no authorizer
// holds them, unlike an agent's in run-sql.ts; they run in a process all the same, as web-db.ts says why.

import type { SQLInputValue } from "node:sqlite";
import { openWebDb, readCall, writeAnswer } from "./web-db.js";

/** A statement of a call, with its values for each `?`. */
export interface Statement {
	sql: string;
	params?: SQLInputValue[];
}

/** A call, as the service writes it on stdin: the database file, and its statements. */
export interface StatementsCall {
	file: string;
	statements: Statement[];
}

/** An answer on stdout: each statement's rows or changes; `missing` when the file or a table is not there yet; or SQLite's error. */
export type StatementsAnswer = { results: (Record<string, unknown>[] | { changes: number })[] } | { missing: true } | { error: string };

function answer(): StatementsAnswer {
	const db = openWebDb(call.file);
	if (db === undefined) return { missing: true };
	try {
		const many = call.statements.length > 1;
		if (many) db.exec("BEGIN IMMEDIATE");
		try {
			const results = call.statements.map(({ sql, params = [] }) => {
				const statement = db.prepare(sql);
				return statement.columns().length === 0 ? { changes: Number(statement.run(...params).changes) } : (statement.all(...params) as Record<string, unknown>[]);
			});
			if (many) db.exec("COMMIT");
			return { results };
		} catch (error) {
			if (many) db.exec("ROLLBACK");
			const { message } = error as Error;
			return message.startsWith("no such table") ? { missing: true } : { error: message };
		}
	} finally {
		db.close();
	}
}

const call = await readCall<StatementsCall>();
writeAnswer(answer());
