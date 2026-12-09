// What a call of the db service takes and answers, the same on SQLite (run-sql.ts) and on Postgres (pg-sql.ts): its statements, each with its check,
// the rows within the caps, a value as JSON, and the refusals with what the agent may use. It loads nothing of the coordinator's but grants.ts, which
// run-sql.ts loads too, as run-sql.ts runs in a process of its own.

import type { ApiResponse } from "../../api-server.js";
import { deadlineMs } from "../shared/web-db.js";
import { type Grant, noTables } from "./grants.js";

/** The most rows a call answers, of all its statements; the agent pages with LIMIT and OFFSET. */
export const maxRows = 1000;
/** The most bytes of JSON a call answers. */
export const maxAnswer = 32_000_000;
/** The most statements a call runs. */
export const maxStatements = 20;

/** A statement's check: the changes a write makes, or the rows a read answers, exactly or at least. */
export type Expect = { changes: number } | { rows: number } | { minRows: number };

/** A statement of a call: its SQL, its values, as the agent sent them, and its check. */
export interface Statement {
	sql: string;
	params: unknown;
	expect?: Expect;
}

/** A refusal, 400 with why. */
export const refused = (error: string): ApiResponse => ({ status: 400, body: { error } });

/** The refusal of a call whose SQL holds no statement, or more than one. */
export const notOneStatement = refused("Send one SQL statement per call.");

/**
 * On Postgres, the reason a statement that is no SELECT, INSERT, UPDATE, DELETE or MERGE is refused: before it is sent, or rolled back, as is a call
 * that made a large object.
 */
export const onlyThose =
	"A call runs one SELECT, INSERT, UPDATE, DELETE or MERGE, each a transaction of its own: nothing else, such as BEGIN, SET, DO, CALL, COPY or a large object.";

/** On Postgres, the refusal of a statement that is no SELECT, INSERT, UPDATE, DELETE or MERGE, or of a call that made a large object. */
export const notCommitted = refused(onlyThose);

// Those refusals' words for a statement of a list, which they speak of as a call of one.
const inList = new Map<ApiResponse, string>([
	[notOneStatement, 'Send one SQL statement in each "sql".'],
	[notCommitted, "A statement is a SELECT, INSERT, UPDATE, DELETE or MERGE, in the call's one transaction: nothing else, such as BEGIN, SET, DO, CALL, COPY or a large object."],
]);

// The shape of a call's body.
const bodyShape = `The body must be JSON: { "sql", "params"?, "expect"? }, or { "statements": [{ "sql", "params"?, "expect"? }] }, ${maxStatements} at most.`;

/**
 * The statements of `body`, a call's: one, `{ sql, params?, expect? }`, or a `list`, `{ statements }`, which run in order as one transaction; or
 * the refusal of a body that is neither, or of a check that is not one.
 */
export function statementsOf(body: Record<string, unknown> | undefined): { list: boolean; statements: Statement[] } | ApiResponse {
	const { sql, statements: several } = body ?? {};
	const list = several !== undefined;
	const given: unknown[] = !list ? [body] : Array.isArray(several) && sql === undefined ? several : [];
	const each = given.filter((statement): statement is Record<string, unknown> => typeof statement === "object" && statement !== null && typeof (statement as { sql?: unknown }).sql === "string");
	if (each.length === 0 || each.length !== given.length || each.length > maxStatements) return refused(bodyShape);
	const statements = each.map(({ sql, params = [], expect }) => ({ sql: sql as string, params, expect: expect as Expect | undefined }));
	const wrong = statements.findIndex(({ expect }) => expect !== undefined && !isExpect(expect));
	if (wrong >= 0) return named(list, wrong, refused('"expect" is { "changes": n }, { "rows": n } or { "minRows": n }, n a whole number.'));
	return { list, statements };
}

/** `answer`, for the statement at `index` of a `list`, or for the whole list with none: a refusal names it, so the agent knows which one undid the call. */
export function named(list: boolean, index: number | undefined, answer: ApiResponse): ApiResponse {
	if (!list || answer.status === 200) return answer;
	const error = inList.get(answer) ?? (answer.body as { error: string }).error;
	return refused(index === undefined ? error : `statements[${index}]: ${error}`);
}

/** The refusal of a statement whose answer, `body`, fails its check, `expect`; undefined when it holds, or when there is none. */
export function failedCheck(expect: Expect | undefined, body: unknown): ApiResponse | undefined {
	if (expect === undefined) return undefined;
	const { rows, more, changes } = body as { rows?: unknown[]; more?: boolean; changes?: number };
	const undone = "Nothing of the call was committed.";
	const [[key, n]] = Object.entries(expect);
	const failed = (did: string) => refused(`The check { "${key}": ${n} } failed: it ${did}. ${undone}`);
	if ("changes" in expect) {
		if (rows !== undefined) return refused(`It answers rows: check them with "expect": { "rows": n } or { "minRows": n }. ${undone}`);
		return changes === expect.changes ? undefined : failed(`changed ${changes}`);
	}
	if (rows === undefined) return refused(`It answers changes: check them with "expect": { "changes": n }. ${undone}`);
	const answered = `answered ${rows.length}${more === true ? " and more" : ""}`;
	if ("rows" in expect) return rows.length === expect.rows && more !== true ? undefined : failed(answered);
	return rows.length >= expect.minRows ? undefined : failed(answered);
}

// Whether `value` is a check: one key, changes, rows or minRows, with a whole number of 0 or more.
function isExpect(value: unknown): value is Expect {
	if (typeof value !== "object" || value === null) return false;
	const entries = Object.entries(value);
	return entries.length === 1 && ["changes", "rows", "minRows"].includes(entries[0][0]) && Number.isSafeInteger(entries[0][1]) && (entries[0][1] as number) >= 0;
}

// The refusal of a row over the cap.
const rowTooLarge = refused(`A row is over ${maxAnswer / 1e6} MB as JSON: select fewer columns.`);

/** The refusal of a call that ran past the deadline. */
export const ranOver = refused(`The call ran over ${deadlineMs / 1000} s and was stopped. Make it do less: a WHERE on an indexed column, a LIMIT, or a WITH RECURSIVE that ends.`);

/** Whether `sql` holds only spaces, semicolons and comments. */
export const noStatement = (sql: string) => sql.replace(/\s+|;|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, "") === "";

/** Whether each value of `params` is one both databases bind alike: text, a number or null. */
export const plainValues = (params: object) => Object.values(params).every((value) => value === null || typeof value === "string" || typeof value === "number");

/** The rows a call's statements answer, as JSON, within the caps, which hold for the call as a whole. */
export class Rows {
	private count = 0;
	private bytes = 0;

	/** A statement's answer: the rows of `found` that the caps leave room for, with `more` when one did not fit; rowTooLarge when the call's first row is over the cap alone. */
	answer(found: Iterable<Record<string, unknown>>): ApiResponse {
		const rows: Record<string, unknown>[] = [];
		for (const each of found) {
			const row = Object.fromEntries(Object.entries(each).map(([column, value]) => [column, jsonValue(value)]));
			this.bytes += JSON.stringify(row).length;
			if (this.count === maxRows || (this.bytes > maxAnswer && this.count > 0)) return { status: 200, body: { rows, more: true } };
			if (this.bytes > maxAnswer) return rowTooLarge;
			rows.push(row);
			this.count++;
		}
		return { status: 200, body: { rows } };
	}
}

/** The refusal of a query from an agent agentx.json grants no table, which has no role on Postgres. */
export const noGrant = refused(grantHint(noTables()));

/** After a refusal for a table: what the agent may use, each part the grant has, and who to ask for more. */
export function grantHint({ read, write, update, readAll }: Grant): string {
	const only = [...read].filter((table) => !write.has(table) && !update.has(table));
	const columns = [...update].map(([table, names]) => `${[...names].join(", ")} of ${table}`).join("; ");
	const parts = [
		...(write.size > 0 ? [`read and write ${[...write].join(", ")}`] : []),
		...(update.size > 0 ? [`update only ${columns}`] : []),
		...(readAll ? ["read every table but the web app's own, web_user aside"] : only.length > 0 ? [`only read ${only.join(", ")}`] : []),
	];
	const may = parts.length === 0 ? "agentx.json grants you no table" : `You may ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`}`;
	return `${may}; the tables route shows them. A query that needs another table, or a change to the schema, is for the project's developer: a grant in agentx.json, or a migration of the web app.`;
}

/** A value as JSON: a whole number past what JSON keeps exactly as its digits, and a blob as base64. */
export function jsonValue(value: unknown): unknown {
	if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : String(value);
	if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString("base64") };
	return value;
}
