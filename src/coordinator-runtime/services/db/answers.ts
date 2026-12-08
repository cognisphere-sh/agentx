// What a call of the db service answers, the same on SQLite (run-sql.ts) and on Postgres (pg-sql.ts): the rows within the caps, a value as JSON, and
// the refusals with what the agent may use. It loads nothing of the coordinator's, as run-sql.ts runs in a process of its own.

import type { ApiResponse } from "../../api-server.js";
import { deadlineMs } from "../shared/web-db.js";
import type { Grant } from "./grants.js";

/** The most rows a call answers; the agent pages with LIMIT and OFFSET. */
export const maxRows = 1000;
/** The most bytes of JSON a call answers. */
export const maxAnswer = 32_000_000;

/** A refusal, 400 with why. */
export const refused = (error: string): ApiResponse => ({ status: 400, body: { error } });

/** The refusal of a call whose SQL holds no statement, or more than one. */
export const notOneStatement = refused("Send one SQL statement per call.");

// The refusal of a row over the cap.
const rowTooLarge = refused(`A row is over ${maxAnswer / 1e6} MB as JSON: select fewer columns.`);

/** The refusal of a call that ran past the deadline. */
export const ranOver = refused(`The statement ran over ${deadlineMs / 1000} s and was stopped. Make it do less: a WHERE on an indexed column, a LIMIT, or a WITH RECURSIVE that ends.`);

/** Whether `sql` holds only spaces, semicolons and comments. */
export const noStatement = (sql: string) => sql.replace(/\s+|;|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, "") === "";

/** Whether each value of `params` is one both databases bind alike: text, a number or null. */
export const plainValues = (params: object) => Object.values(params).every((value) => value === null || typeof value === "string" || typeof value === "number");

/** The rows a statement answers, as JSON, within the caps. */
export class Rows {
	private readonly rows: Record<string, unknown>[] = [];
	private bytes = 0;

	/** Adds `found`: "full" when the answer has no room for it, so it has more; "too large" when it is the first and over the cap alone. */
	add(found: Record<string, unknown>): "added" | "full" | "too large" {
		const row = Object.fromEntries(Object.entries(found).map(([column, value]) => [column, jsonValue(value)]));
		this.bytes += JSON.stringify(row).length;
		if (this.rows.length === maxRows || (this.bytes > maxAnswer && this.rows.length > 0)) return "full";
		if (this.bytes > maxAnswer) return "too large";
		this.rows.push(row);
		return "added";
	}

	/** The answer: the rows, and `more` when a row did not fit; rowTooLarge when the first was over the cap. */
	answer(last: "added" | "full" | "too large"): ApiResponse {
		if (last === "too large") return rowTooLarge;
		return { status: 200, body: last === "full" ? { rows: this.rows, more: true } : { rows: this.rows } };
	}
}

/** The refusal of a query from an agent agentx.json grants no table, which has no role on Postgres. */
export const noGrant = refused(grantHint({ read: new Set(), write: new Set() }));

/** After a refusal for a table: what the agent may use, and who to ask for more. */
export function grantHint({ read, write }: Grant): string {
	const only = [...read].filter((table) => !write.has(table));
	const may = read.size === 0 ? "agentx.json grants you no table" : `You may read and write ${list(write)}, and only read ${list(only)}`;
	return `${may}; the tables route shows them. A query that needs another table, or a change to the schema, is for the project's developer: a grant in agentx.json, or a migration of the web app.`;
}

/** A value as JSON: a whole number past what JSON keeps exactly as its digits, and a blob as base64. */
export function jsonValue(value: unknown): unknown {
	if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString("base64") };
	return value;
}

const list = (tables: Iterable<string>) => [...tables].join(", ") || "none";
