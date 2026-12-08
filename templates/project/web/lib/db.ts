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

/** One statement and its values, for a transaction. */
export type Statement = [sql: string, params: Param[]];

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
	/** Runs the statements in one transaction, all or none. */
	transaction(statements: Statement[]): Promise<void>;
	/**
	 * Runs work while no other process runs locked work, for the migrations, before the app serves. On SQLite it is one transaction,
	 * BEGIN IMMEDIATE, which every query on the one connection joins while work awaits, Better Auth's too. On Postgres an advisory
	 * lock is held by the connection that tx queries on, outside a transaction.
	 */
	locked<T>(work: (tx: Queries) => Promise<T>): Promise<T>;
	/** Closes the connection, or every connection of the pool. */
	close(): Promise<void>;
};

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
				for (const [sql, params] of statements) native.prepare(sql).run(...params);
				native.exec("COMMIT");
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
				for (const [sql, params] of statements) await client.query(numbered(sql), params);
				await client.query("COMMIT");
				client.release();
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
