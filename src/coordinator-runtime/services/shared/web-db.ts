// The coordinator's way to the web app's database when it is the SQLite file, which the db and pages services share (web-pg.ts is Postgres's): each
// call runs in a Node process of its own, killed at a deadline (child-process.ts), as node:sqlite cannot stop a statement, so one that never ends in
// the coordinator's process would hold it, and every service, for good. The process opens the file with openWebDb; a call that may write waits its
// turn in one queue.
//
// The timings hold each other up: the web app's write waits 15 s for the lock (web/lib/db.ts), longer than a call may run, 10 s, so it outlasts any
// call; a call's statement waits 5 s for the web app's write; and after a slow call the next waits 0.5 s, in which the web app's write gets the lock.

import { existsSync } from "node:fs";
import { text } from "node:stream/consumers";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { runInProcess } from "./child-process.js";

/** How long a call may run before its process is killed, in ms. */
export const deadlineMs = 10_000;

// How long a statement waits for the web app's write to end, in ms.
const busyTimeoutMs = 5000;

// A call that ran this long, in ms, may have held the write lock while the web app waited; the next call waits the pause, in ms, before it runs.
const slowMs = 1000;
const pauseMs = 500;

/** The answer while the web app's database, or its tables, are not there yet. */
export const noDatabase = "The web app has not made its database yet: a person starts the web app once, with agentx dev or agentx server start, and it makes it.";

// The last queued call, which the next waits for, with the pause after it when it was slow.
let queue: Promise<unknown> = Promise.resolve();

/** Runs `script`, a call's process, on `call` now; resolves to its answer, or undefined when it ran past the deadline and was killed. */
export const runCall = <Answer>(script: string, call: unknown) => runInProcess<Answer>(script, call, deadlineMs);

/**
 * Runs `work`, which may write, once every work queued before it has ended. So the coordinator holds SQLite's write lock for one call's deadline at
 * most, not for as many as the agents send at once. A waiting writer, such as the web app, only polls for the lock, sleeping between tries; a call
 * that started as the last one ended would take it again first. So after a slow one the next waits the pause.
 */
export function queued<T>(work: () => Promise<T>): Promise<T> {
	let started = 0;
	const done = queue.then(() => {
		started = Date.now();
		return work();
	});
	queue = done.catch(() => {}).then(() => (Date.now() - started >= slowMs ? sleep(pauseMs) : undefined));
	return done;
}

/** For a call's process: the call, which the service writes as JSON on stdin. */
export const readCall = async <Call>() => JSON.parse(await text(process.stdin)) as Call;

/** For a call's process: writes `answer` as JSON on stdout. Written, not exited: an exit can cut off a large answer that the pipe has not taken yet. */
export const writeAnswer = (answer: unknown) => process.stdout.write(JSON.stringify(answer));

/**
 * For a call's process: the web app's database `file`, opened with its busy timeout and foreign keys on, as the web app keeps them; undefined when the
 * file is not there, as opening it would make it, and the web app makes it.
 */
export function openWebDb(file: string, readOnly = false): DatabaseSync | undefined {
	if (!existsSync(file)) return undefined;
	const db = new DatabaseSync(file, { readOnly, timeout: busyTimeoutMs });
	// Per connection; set first, as run-sql.ts's authorizer refuses a pragma.
	db.exec("PRAGMA foreign_keys = ON");
	return db;
}
