// The agent's thread list: each thread's entry, what it is for and what it works on, which the thread writes into its own session as an entry of Pi's that
// the model does not see, and which the memory index copies with its episodes; and finding threads by their names and entries.

import { basename, dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";

/** The custom type of a thread's entry in its session. */
export const entryType = "agentx-thread-entry";

/** The most characters an entry holds: a short brief, which the thread's own prompt shows. */
export const maxEntry = 1000;

/** The most threads a search gives. */
const maxFound = 20;

/** A thread's entry, as its session holds it: the text, and when it was written. */
export interface ThreadEntry {
	entry: string;
	at: number;
}

/** A thread as the list gives it: its entry and when it wrote it, if it wrote one, and when its last episode ended, if one did. */
export interface ListedThread {
	thread: string;
	entry?: string;
	updatedAt?: number;
	lastActive?: number;
}

/** The thread of the Pi session whose file is `file`, storage/sessions/<thread>/<name>.jsonl. */
export const threadOf = (file: string) => basename(dirname(file));

/** `entry` as a thread's entry, trimmed; throws when it is empty or too long. */
export function checkedEntry(entry: string): string {
	const text = entry.trim();
	if (text === "") throw new Error("Give what the thread is for and what it works on now.");
	if (text.length > maxEntry) throw new Error(`An entry holds at most ${maxEntry} characters; this one has ${text.length}.`);
	return text;
}

/** The latest of the thread's entries among a session's `entries`; undefined when there is none. */
export function latestEntry(entries: SessionEntry[]): ThreadEntry | undefined {
	const found = entries.findLast((entry) => entry.type === "custom" && entry.customType === entryType);
	if (found?.type !== "custom") return undefined;
	return { entry: String((found.data as { entry?: unknown } | undefined)?.entry ?? ""), at: Date.parse(found.timestamp) };
}

/** Puts `thread`'s entry in the list, unless the list holds a later one: a thread's older session file, indexed again, keeps the newer. */
export function putEntry(db: DatabaseSync, thread: string, { entry, at }: ThreadEntry): void {
	db.prepare(
		"INSERT INTO threads (thread, description, updated_at) VALUES (?, ?, ?) ON CONFLICT (thread) DO UPDATE SET description = excluded.description, updated_at = excluded.updated_at WHERE excluded.updated_at >= threads.updated_at",
	).run(thread, entry, at);
}

/** The threads that have an entry or an episode. With `words`, those whose name or entry holds any of them, those with more of them first; without, all.
 * Then the most recently active first, and at most 20. */
export function findThreads(db: DatabaseSync, words = ""): ListedThread[] {
	const threads = new Map<string, ListedThread>();
	for (const row of db.prepare("SELECT thread, max(ended_at) AS last FROM episodes GROUP BY thread").all()) {
		threads.set(String(row.thread), { thread: String(row.thread), lastActive: Number(row.last) });
	}
	for (const row of db.prepare("SELECT thread, description, updated_at FROM threads").all()) {
		const thread = String(row.thread);
		threads.set(thread, { ...threads.get(thread), thread, entry: String(row.description), updatedAt: Number(row.updated_at) });
	}
	const wanted = words.toLowerCase().match(/\S+/g) ?? [];
	const recent = (found: ListedThread) => Math.max(found.lastActive ?? 0, found.updatedAt ?? 0);
	return [...threads.values()]
		.map((found) => ({ found, hits: wanted.filter((word) => `${found.thread} ${found.entry ?? ""}`.toLowerCase().includes(word)).length }))
		.filter(({ hits }) => wanted.length === 0 || hits > 0)
		.sort((a, b) => b.hits - a.hits || recent(b.found) - recent(a.found))
		.slice(0, maxFound)
		.map(({ found }) => found);
}
