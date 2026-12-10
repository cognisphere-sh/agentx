// The index of an agent's episodes, storage/memory/index.db: every thread's episodes, read from its session files, each as Markdown that FTS5
// finds by keyword and ranks by BM25. Pi's session files stay the record. Each session indexes only its own file, which no other process writes, while the
// agent's other sessions index theirs into the same index.

import { basename, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { transaction } from "../../../../utils/sqlite.js";
import { type Episode, endOf, episodesIn } from "../episodes/episodes.js";
import { openIndex } from "./index-db.js";
import { latestEntry, putEntry, threadOf } from "./thread-list.js";
import { transcript } from "./transcript.js";

const columns = "id, thread, started_at, ended_at";

/** An episode as the index holds it: its thread, and when its first and last messages were written. */
export interface StoredEpisode {
	id: string;
	thread: string;
	startedAt: number;
	endedAt: number;
}

const stored = (row: Record<string, unknown>): StoredEpisode => ({ id: String(row.id), thread: String(row.thread), startedAt: Number(row.started_at), endedAt: Number(row.ended_at) });

/** The episode index of the agent in `agentRoot`. */
export class EpisodeIndex {
	/** The index's file, which the thread list (thread-list.ts) shares. */
	readonly db: DatabaseSync;

	constructor(agentRoot: string) {
		this.db = openIndex(agentRoot);
	}

	/** Closes the file. The index must not be used afterwards. */
	close(): void {
		this.db.close();
	}

	/** The 10 episodes at most with the most of `words`, rarer words counting more (BM25), each with the lines around its best match. */
	search(words: string, thread?: string): (StoredEpisode & { snippet: string })[] {
		// Each word is a phrase of its own, so nothing in it is FTS5's syntax: "auth.ts" finds "auth" followed by "ts".
		const match = (words.match(/[^\s"]+/g) ?? []).map((word) => `"${word}"`).join(" OR ");
		if (match === "") throw new Error("Give words to search for.");
		return this.db
			.prepare(
				`SELECT ${columns}, snippet(episodes_text, 0, '**', '**', '…', 24) AS snippet
				 FROM episodes_text JOIN episodes ON episodes.rowid = episodes_text.rowid
				 WHERE episodes_text MATCH :match AND (:thread IS NULL OR thread = :thread)
				 ORDER BY bm25(episodes_text) LIMIT 10`,
			)
			.all({ match, thread: thread ?? null })
			.map((row) => ({ ...stored(row), snippet: String(row.snippet) }));
	}

	/** The episode `id` with its text, and as many episodes of its thread before it and after it, oldest first. */
	read(id: string, before: number, after: number): (StoredEpisode & { text: string })[] {
		const row = this.db.prepare(`SELECT ${columns} FROM episodes WHERE id = ?`).get(id);
		if (row === undefined) throw new Error(`There is no episode ${id}.`);
		const episode = stored(row);
		const near = (side: string, order: string, count: number) =>
			this.db
				.prepare(`SELECT ${columns} FROM episodes WHERE thread = ? AND (started_at, id) ${side} (?, ?) ORDER BY started_at ${order}, id ${order} LIMIT ?`)
				.all(episode.thread, episode.startedAt, episode.id, count)
				.map(stored);
		return [...near("<", "DESC", before).reverse(), episode, ...near(">", "ASC", after)].map((found) => ({
			...found,
			text: String(this.db.prepare("SELECT text FROM episodes_text WHERE rowid = (SELECT rowid FROM episodes WHERE id = ?)").get(found.id)?.text),
		}));
	}

	/** Indexes the episodes that ended in the session file `file`, storage/sessions/<thread>/<name>.jsonl, whose entries, in the order they were written, are
	 * `entries`: those after the last end message indexed, or all when the index holds none of the file or no longer finds that message. The latest entry
	 * of the thread among them goes in the thread list. */
	updateSession(file: string, entries: SessionEntry[]): void {
		const thread = threadOf(file);
		const path = join(thread, basename(file));
		const indexed = this.db.prepare("SELECT last_end FROM session_files WHERE path = ?").get(path)?.last_end;
		const after = entries.slice(entries.findLastIndex((entry) => entry.id === indexed) + 1);
		const ended = episodesIn(after).filter((episode) => episode.id !== undefined);
		const lastEnd = after.findLast((entry) => endOf(entry) !== undefined);
		const described = latestEntry(after);
		if (!lastEnd && !described) return;
		transaction(this.db, () => {
			if (described) putEntry(this.db, thread, described);
			if (!lastEnd) return;
			for (const episode of ended) this.put(thread, episode);
			this.db.prepare("INSERT INTO session_files (path, last_end) VALUES (?, ?) ON CONFLICT (path) DO UPDATE SET last_end = excluded.last_end").run(path, lastEnd.id);
		});
	}

	// Puts an episode of `thread` that ended in the index, in place of what it held of it: a file indexed again from its start repeats its episodes.
	private put(thread: string, episode: Episode): void {
		const id = String(episode.id);
		const time = (at: number) => Date.parse(episode.items[at].entry.timestamp);
		// The old text goes first: once the row is replaced, the rowid it had is not known.
		this.db.prepare("DELETE FROM episodes_text WHERE rowid = (SELECT rowid FROM episodes WHERE id = ?)").run(id);
		const { lastInsertRowid } = this.db.prepare(`INSERT OR REPLACE INTO episodes (${columns}) VALUES (?, ?, ?, ?)`).run(id, thread, time(0), time(episode.items.length - 1));
		this.db.prepare("INSERT INTO episodes_text (rowid, text) VALUES (?, ?)").run(lastInsertRowid, transcript(episode));
	}
}
