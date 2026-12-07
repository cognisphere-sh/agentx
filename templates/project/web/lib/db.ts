// The web app's database: one SQLite file in its storage folder, shared with the agents through agentx's db service.
import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** The web app's storage folder, agentx/storage/web/, which agentx's backups take. The web app runs in web/. */
export const storageDir = join(/* turbopackIgnore: true */ process.cwd(), "..", "agentx", "storage", "web");

const cache = globalThis as typeof globalThis & { appDb?: DatabaseSync };

function open(): DatabaseSync {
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
	const db = new DatabaseSync(file, { timeout: 15_000 });
	// WAL lets the agents read while the app writes. Foreign keys are per connection in SQLite, so off unless set.
	db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
	return db;
}

/** The connection. Kept on globalThis, as next dev evaluates this file again on each reload. */
export const db = (cache.appDb ??= open());

/** Runs run in one transaction, rolled back if it throws. */
export function transaction(run: () => void): void {
	// IMMEDIATE takes the write lock first, so no other process, such as create-admin beside the app, writes between its reads and its writes.
	db.exec("BEGIN IMMEDIATE");
	try {
		run();
		db.exec("COMMIT");
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
}
