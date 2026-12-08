// The coordinator's way to the web app's database when it is Postgres, which the db and pages services share: a small pool of connections, each
// seeing the web app's schema, and a service's own statements, such as the pages service's, run in one transaction. Postgres stops a statement
// itself and lets writers wait on rows, not on the database, so unlike SQLite (web-db.ts) a call runs in the coordinator's process, with no queue.

import pg from "pg";
import type { ApiResponse } from "../../api-server.js";
import { webSchema } from "../../project/project-config.js";
import type { Statement, StatementsAnswer } from "./run-statements.js";
import { deadlineMs } from "./web-db.js";

/** How long a connection may take to open, in ms: the services start one at a time, so a database that does not answer must not hold agentx serve. */
export const connectMs = 10_000;

// Postgres's codes for a table, or a schema, that is not there.
const missingCodes = new Set(["42P01", "3F000"]);

/** Postgres's code for a statement it stopped at its statement_timeout. */
export const timedOut = "57014";

/** The error of a database that did not answer, such as one down or still starting: its message says why. */
export class NotAnswered extends Error {}

/** The answer of a call when the web app's database did not answer: 503, with why, to try again. */
export const notAnswered = (error: Error): ApiResponse => ({ status: 503, body: { error: `The web app's database did not answer: ${sentence(error)} Try again.` } });

/** `error`'s message as a sentence: a host none of whose addresses answered, such as localhost, fails with no message, but a code. */
export const sentence = (error: Error & { code?: string }) => (error.message || error.code || error.name).replace(/\.?$/, ".");

/** Whether `error` is a login the database refused, such as a wrong password: the project's config, not a database that did not answer. */
export const loginRefused = (error: Error & { code?: string }) => error.code?.startsWith("28") === true;

/**
 * A pool of at most `max` connections to the database at `url`. Each one finds the web app's tables by their names, and stops a statement of the
 * service's at the deadline of a call.
 */
export function webPool(url: string, max: number): pg.Pool {
	const pool = new pg.Pool({
		connectionString: url,
		max,
		connectionTimeoutMillis: connectMs,
		// Before the pool hands the connection out.
		onConnect: (client) => client.query(`SET search_path TO ${webSchema}; SET statement_timeout = ${deadlineMs}`),
	});
	return quiet(pool);
}

/** `pool`, whose connections' errors end no process: a connection the server dropped, or one the db service ended, fails its query, and the pool makes another. */
export function quiet(pool: pg.Pool): pg.Pool {
	pool.on("error", () => {});
	pool.on("connect", (client) => client.on("error", () => {}));
	return pool;
}

/** `sql` for Postgres, which numbers its placeholders: each ? becomes $1, $2 and on. A ? within quotes, a string's or a name's, is kept. */
export function numbered(sql: string): string {
	let n = 0;
	return sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\?/g, (match) => (match === "?" ? `$${++n}` : match));
}

/**
 * Runs `work` in a transaction on a connection of `pool`: committed when it resolves, rolled back when it throws. Throws NotAnswered when it cannot
 * connect, but for a login the database refused.
 */
export async function inTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
	const client = await pool.connect().catch((error: Error) => {
		throw loginRefused(error) ? error : new NotAnswered(sentence(error));
	});
	try {
		await client.query("BEGIN");
		const result = await work(client);
		await client.query("COMMIT");
		client.release();
		return result;
	} catch (error) {
		// A connection that cannot even roll back is broken: the pool drops it.
		await client.query("ROLLBACK").then(
			() => client.release(),
			(failed: Error) => client.release(failed),
		);
		throw error;
	}
}

/**
 * Runs `statements` on `client`, in its transaction, and answers as run-statements.ts does: each one's rows, or its changes; `missing` when a table
 * is not there yet; undefined when one ran past the deadline. After an error the transaction is aborted, so its COMMIT rolls back.
 */
export async function pgStatements(client: pg.PoolClient, statements: Statement[]): Promise<StatementsAnswer | undefined> {
	const results: (Record<string, unknown>[] | { changes: number })[] = [];
	try {
		for (const { sql, params = [] } of statements) {
			const { rows, fields, rowCount } = await client.query(numbered(sql), params);
			results.push(fields.length === 0 ? { changes: rowCount ?? 0 } : rows);
		}
		return { results };
	} catch (error) {
		const { code, message, name } = error as Error & { code?: string };
		if (code === timedOut) return undefined;
		// A host of several addresses, such as localhost, fails to connect with no message of its own, but its code.
		return code !== undefined && missingCodes.has(code) ? { missing: true } : { error: message || code || name };
	}
}
