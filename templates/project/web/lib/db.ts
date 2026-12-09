// The web app's database: the SQLite file in its storage folder, or Postgres when AGENTX_DATABASE_URL names one, behind one async interface.
// The SQL is written once for both: ? placeholders, and only what SQLite and Postgres share.
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import { storageDir } from "./storage.ts";

/** The Postgres schema that holds the web app's tables, made when it is missing. */
export const schema = "agentx";

/** A value a query binds, of the types SQLite and Postgres read alike: a boolean is INTEGER 0 or 1, a time ISO 8601 text. */
export type Param = string | number | null;

/** A statement's check in a transaction: the rows a write changes, or the rows a read answers, exactly or at least. */
export type Expect = { changes: number } | { rows: number } | { minRows: number };

/** One statement of a transaction: its SQL, its values, and its check, whose failure undoes the transaction. */
export type Statement = [sql: string, params: Param[], expect?: Expect];

/** A row a statement answers, by its columns' names. */
export type Row = Record<string, unknown>;

/** What a statement of a transaction answers: its rows, for one that answers rows, as a SELECT or a write's RETURNING does; else the rows it changed. */
export type Result = { rows: Row[]; changes?: undefined } | { changes: number; rows?: undefined };

/** The failed check of a statement, which undid its transaction. Its message names the statement by its place in the list. */
export class CheckFailed extends Error {
	name = "CheckFailed";

	// Told by its name: the database is kept on globalThis, so the error may come from another copy of this file, as Next loads it more than once.
	static [Symbol.hasInstance](value: unknown): boolean {
		return value instanceof Error && value.name === "CheckFailed";
	}
}

/** Queries on the database, or in a transaction. */
export type Queries = {
	/** The rows a statement answers. */
	all<T>(sql: string, params?: Param[]): Promise<T[]>;
	/** The first row a statement answers, if any. */
	get<T>(sql: string, params?: Param[]): Promise<T | undefined>;
	/** Runs a statement that answers no rows. */
	run(sql: string, params?: Param[]): Promise<void>;
	/** Runs several statements without values, such as a migration's file. */
	exec(sql: string): Promise<void>;
};

/** The database: its queries, its transactions, and the connection Better Auth is given. */
export type Database = Queries & {
	dialect: "sqlite" | "postgres";
	/** The connection Better Auth takes: node:sqlite's, or the pg pool. */
	native: DatabaseSync | pg.Pool;
	/** Runs the statements in one transaction, all or none, and answers each one's result. A failed check undoes it and throws CheckFailed. */
	transaction(statements: Statement[]): Promise<Result[]>;
	/**
	 * Runs work while no other process runs locked work, for the migrations, before the app serves. On SQLite it is one transaction,
	 * BEGIN IMMEDIATE, which every query on the one connection joins while work awaits, Better Auth's too. On Postgres an advisory
	 * lock is held by the connection that tx queries on, outside a transaction.
	 */
	locked<T>(work: (tx: Queries) => Promise<T>): Promise<T>;
	/** Closes the connection, or every connection of the pool. */
	close(): Promise<void>;
};

// Throws CheckFailed when `result`, of the statement at `index`, fails its check, `expect`; an Error when the check is of the wrong kind for it, the code's mistake.
function check(index: number, expect: Expect | undefined, result: Result): void {
	if (expect === undefined) return;
	const [[key, n]] = Object.entries(expect);
	const found = key === "changes" ? result.changes : result.rows?.length;
	if (found === undefined) throw new Error(`statements[${index}] answers ${key === "changes" ? "rows" : "changes"}, so its check is ${key === "changes" ? "{ rows } or { minRows }" : "{ changes }"}.`);
	if (key === "minRows" ? found >= n : found === n) return;
	throw new CheckFailed(`statements[${index}]: the check { "${key}": ${n} } failed: it ${key === "changes" ? "changed" : "answered"} ${found}. Nothing was committed.`);
}

function sqliteQueries(native: DatabaseSync): Queries {
	return {
		all: async <T>(sql: string, params: Param[] = []) => native.prepare(sql).all(...params) as T[],
		get: async <T>(sql: string, params: Param[] = []) => native.prepare(sql).get(...params) as T | undefined,
		run: async (sql, params = []) => void native.prepare(sql).run(...params),
		exec: async (sql) => native.exec(sql),
	};
}

function openSqlite(): Database {
	mkdirSync(storageDir, { recursive: true });
	const file = join(storageDir, ".app.db");
	// The file holds password hashes and sessions, so only the project's user reads it. It is made with that mode, never
	// readable by others for a moment, and an older file gets it too. SQLite gives -wal and -shm the database's mode when
	// it makes them; those already there are set here.
	closeSync(openSync(file, "a", 0o600));
	for (const path of [file, `${file}-wal`, `${file}-shm`]) {
		if (existsSync(/* turbopackIgnore: true */ path)) chmodSync(/* turbopackIgnore: true */ path, 0o600);
	}
	// An agent's write through the db service holds the lock for up to its 10 s deadline, so the app waits longer than that.
	const native = new DatabaseSync(file, { timeout: 15_000 });
	// WAL lets the agents read while the app writes. Foreign keys are per connection in SQLite, so off unless set.
	native.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
	// IMMEDIATE takes the write lock first, so no other process, such as create-admin beside the app, writes in between.
	const begin = () => native.exec("BEGIN IMMEDIATE");
	return {
		...sqliteQueries(native),
		dialect: "sqlite",
		native,
		// node:sqlite is synchronous, so the statements run from BEGIN to COMMIT with no await, and no other code, in between.
		transaction: async (statements) => {
			begin();
			try {
				const results = statements.map(([sql, params, expect], index): Result => {
					const statement = native.prepare(sql);
					const result = statement.columns().length > 0 ? { rows: statement.all(...params) as Row[] } : { changes: Number(statement.run(...params).changes) };
					check(index, expect, result);
					return result;
				});
				native.exec("COMMIT");
				return results;
			} catch (error) {
				native.exec("ROLLBACK");
				throw error;
			}
		},
		locked: async (work) => {
			begin();
			try {
				const result = await work(sqliteQueries(native));
				native.exec("COMMIT");
				return result;
			} catch (error) {
				native.exec("ROLLBACK");
				throw error;
			}
		},
		close: async () => native.close(),
	};
}

// Postgres numbers its placeholders: ? becomes $1, $2 and on. A ? within quotes, a string's or a name's, is kept.
function numbered(sql: string): string {
	let n = 0;
	return sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\?/g, (match) => (match === "?" ? `$${++n}` : match));
}

function pgQueries(on: pg.Pool | pg.PoolClient): Queries {
	const all = async <T>(sql: string, params: Param[] = []) => (await on.query(numbered(sql), params)).rows as T[];
	return {
		all,
		get: async <T>(sql: string, params: Param[] = []) => (await all<T>(sql, params))[0],
		run: async (sql, params = []) => void (await on.query(numbered(sql), params)),
		// Without values, pg sends the text as it is, and the server runs each of its statements.
		exec: async (sql) => void (await on.query(sql)),
	};
}

function openPostgres(url: string): Database {
	if (!/^postgres(ql)?:\/\//.test(url)) throw new Error("AGENTX_DATABASE_URL is not a postgres:// URL: set it to the database's, or leave it empty for the SQLite file.");
	const pool = new pg.Pool({
		connectionString: url,
		// Each connection sees the web app's schema alone, so the SQL names none. The pool hands a connection out once this is done.
		onConnect: (client) => client.query(`SET search_path TO ${schema}`),
	});
	// The server may drop a connection idle in the pool; without a listener, its error would end the process.
	pool.on("error", (error) => console.error(`The database dropped an idle connection: ${error.message}`));
	return {
		...pgQueries(pool),
		dialect: "postgres",
		native: pool,
		// On a client of its own, given back after, or dropped when even ROLLBACK failed, as on a broken connection.
		transaction: async (statements) => {
			const client = await pool.connect();
			try {
				await client.query("BEGIN");
				const results: Result[] = [];
				for (const [index, [sql, params, expect]] of statements.entries()) {
					const { fields, rows, rowCount } = await client.query(numbered(sql), params);
					results.push(fields.length > 0 ? { rows } : { changes: rowCount ?? 0 });
					check(index, expect, results[index]);
				}
				await client.query("COMMIT");
				client.release();
				return results;
			} catch (error) {
				await client.query("ROLLBACK").then(
					() => client.release(),
					(failed: Error) => client.release(failed),
				);
				throw error;
			}
		},
		locked: async (work) => {
			const client = await pool.connect();
			try {
				// The key is the same number in every process. Held by the session, which ends below, and the lock with it.
				await client.query("SELECT pg_advisory_lock(hashtext('agentx web migrations'))");
				return await work(pgQueries(client));
			} finally {
				client.release(true);
			}
		},
		close: () => pool.end(),
	};
}

const cache = globalThis as typeof globalThis & { appDb?: Database };

/** The database, opened at the first import: Postgres when AGENTX_DATABASE_URL has a value. Kept on globalThis, as next dev evaluates this file again on each reload. */
export const db = (cache.appDb ??= process.env.AGENTX_DATABASE_URL ? openPostgres(process.env.AGENTX_DATABASE_URL) : openSqlite());

/** The placeholders of a list of values for IN, such as (?, ?); (NULL), which matches nothing, for none. */
export const inList = (values: unknown[]) => `(${values.map(() => "?").join(", ") || "NULL"})`;

/** The values of each row's column `value` by its column `key`: the lists beside the rows of another query, made here, as SQLite and Postgres build JSON apart. */
export function listsBy<R>(rows: R[], key: keyof R, value: keyof R): Map<string, string[]> {
	const lists = new Map<string, string[]>();
	for (const row of rows) {
		const id = String(row[key]);
		lists.set(id, [...(lists.get(id) ?? []), String(row[value])]);
	}
	return lists;
}
