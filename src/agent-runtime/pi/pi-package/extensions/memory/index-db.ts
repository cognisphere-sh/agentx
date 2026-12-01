// The memory index's file, storage/memory/index.db: its tables, and taking a thread's episodes out of it. The episode index (episode-index.ts)
// fills it from the session files. Nothing here loads Pi, so `agentx remove-thread` opens it at no cost.

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openDatabase, transaction } from "../../../../utils/sqlite.js";

// `sessions`: for each session file, by its path relative to storage/sessions/, the id of the last end message indexed: what follows is indexed next. An
// episode's text is in `episodes_text`, FTS5's table, in the row with the episode's `rowid`.
const schema = `
	CREATE TABLE IF NOT EXISTS sessions (
		path TEXT PRIMARY KEY,
		last_end TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS episodes (
		rowid INTEGER PRIMARY KEY,
		id TEXT NOT NULL UNIQUE,
		thread TEXT NOT NULL,
		started_at INTEGER NOT NULL,
		ended_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS episodes_by_thread ON episodes (thread, started_at);
	CREATE VIRTUAL TABLE IF NOT EXISTS episodes_text USING fts5 (text, tokenize = 'porter unicode61');`;

/** The memory index's file of the agent in `agentRoot`. */
export const indexPath = (agentRoot: string) => join(agentRoot, "storage", "memory", "index.db");

/** Opens the memory index of the agent in `agentRoot`, made when it is missing. */
export function openIndex(agentRoot: string): DatabaseSync {
	return openDatabase(indexPath(agentRoot), "sessions", schema);
}

/** Takes a thread's episodes out of the index of the agent in `agentRoot`, with what it knows of the thread's session files, in one transaction. */
export function forgetThread(agentRoot: string, thread: string): void {
	if (!existsSync(indexPath(agentRoot))) return;
	const db = openIndex(agentRoot);
	try {
		transaction(db, () => {
			db.prepare("DELETE FROM episodes_text WHERE rowid IN (SELECT rowid FROM episodes WHERE thread = ?)").run(thread);
			db.prepare("DELETE FROM episodes WHERE thread = ?").run(thread);
			// A file's path starts with its thread's folder.
			db.prepare("DELETE FROM sessions WHERE substr(path, 1, ?) = ?").run(thread.length + 1, `${thread}/`);
		});
	} finally {
		db.close();
	}
}
