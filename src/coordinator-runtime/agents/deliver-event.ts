// Delivers an event: puts it into an agent's inbox, where its router loop takes it into the queue (event-router.ts reads what this file writes). The only code that writes an inbox, and the coordinator runtime's:
// the coordinator delivers what agents send through the relay, and the events of schedules and webhooks. It reaches the agent's state in the project's central storage, as a sandbox's host does.
// Besides a file its caller names, it reads nothing of the agent's own directory: what an event's thread means, such as a workflow, is the agent's to say.

import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { checkEvent, eventFile, type InboxEvent, inboxOf, markerId, type NewEvent, newId, pendingMarkers } from "../../contract/event-and-inbox.js";
import { centralStorage } from "./central-storage.js";

/** A file that goes with an event: a path, whose file is copied into the event's folder by its name, or a name and its content, written there. */
export type EventFile = string | { name: string; content: string | Uint8Array };

/** What goes with a delivered event. */
export interface DeliverOptions {
	/** The harness's `agentX-` lines, which no sender may name. */
	facts?: Record<string, string>;
	/** Files that go with the event, into its folder: a path is copied, a name with its content written. The last line of its content names them. */
	files?: EventFile[];
	/** When it was sent; now when left out. */
	sentAt?: number;
}

/**
 * Delivers `event` into the inbox of the agent in `agentRoot` and returns its id, made from the agent and the event's key, a random one when it has
 * none: the same key sent again is one event. Throws when the event is refused. A file given by its path is any the caller can read.
 */
export function deliverEvent(agentRoot: string, event: NewEvent, { facts = {}, files = [], sentAt = Date.now() }: DeliverOptions = {}): string {
	for (const file of files) if (typeof file === "string" && !statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`${file} is not a file.`);
	const names = files.map(fileName);
	// With files, the content ends with a line that names them, and the receiver finds them in the event's folder. The event is checked with the
	// line, as a file's name is the sender's word too; content that is not text gets no line, so that the check refuses it.
	const content = files.length === 0 || typeof event.content !== "string" ? event.content : `${event.content}\n\nFiles: ${names.map((name) => `\`${name}\``).join(", ")}`;
	checkEvent({ ...event, content });
	for (const name of names) if (!isFileName(name)) throw new Error(`A file of an event cannot be called "${name}".`);
	if (new Set(names).size < names.length) throw new Error("Two files of an event have the same name.");
	const key = event.key ?? newId();
	const entry: InboxEvent = { id: mailId(basename(agentRoot), key), sentAt, event: { ...event, content, key }, facts };
	put(inboxOf(centralStorage(agentRoot)), entry, files);
	return entry.id;
}

// The file's name in the event's folder.
const fileName = (file: EventFile) => (typeof file === "string" ? basename(file) : file.name);

// What a file of an event may be called: a plain name, with no folder in it, nothing hidden, and not the harness's file.
const isFileName = (name: string) => name !== "" && name === basename(name) && !name.startsWith(".") && name !== eventFile;

// The id of the event with `key` for the agent `receiver`: sending again gets the same id, and the same key sent to two agents gets two.
const mailId = (receiver: string, key: string) => createHash("sha256").update(`${receiver}\0${key}`).digest("base64url").slice(0, 12).replace(/^-/, "_");

// The time in the name of the last marker this process made. Each marker gets a later one, so events keep their order within a millisecond too,
// where markers would otherwise sort by their ids.
let lastAt = 0;

// Puts `entry` into the inbox `box`, with `files`, each by its name, and marks it waiting. The folder is written under a hidden name and then renamed,
// so a reader never sees half of it; a folder of that id already there, from an earlier delivery of the same event, is kept.
function put(box: string, entry: InboxEvent, files: EventFile[]): void {
	const folder = join(box, entry.id);
	// The folder is there when the event was put before, as one sent again with its key. While it waits, it needs no second marker. Otherwise it gets
	// one: the earlier put may have died between the folder and its marker. If it was taken already, the queue ignores it the second time.
	if (existsSync(folder)) {
		if (pendingMarkers(box).some((marker) => markerId(marker) === entry.id)) return;
	} else {
		const temporary = join(box, `.${entry.id}.${process.pid}`);
		try {
			rmSync(temporary, { recursive: true, force: true });
			mkdirSync(temporary, { recursive: true });
			for (const file of files) {
				const to = join(temporary, fileName(file));
				// A clone where the file system can make one, so a large file costs no copying; still a file of its own, which the sender cannot change.
				if (typeof file === "string") copyFileSync(file, to, constants.COPYFILE_FICLONE);
				// Content, as a service's download, goes straight into the event's folder, with no file of its own to copy.
				else writeFileSync(to, file.content);
			}
			writeFileSync(join(temporary, eventFile), JSON.stringify(entry));
			renameSync(temporary, folder);
		} finally {
			// Renamed, it is no longer there; a write that failed leaves no hidden folder behind.
			rmSync(temporary, { recursive: true, force: true });
		}
	}
	// Created after the folder, so a marker always finds its event. Its name starts with the time, so markers sort oldest first.
	lastAt = Math.max(Date.now(), lastAt + 1);
	mkdirSync(join(box, ".pending"), { recursive: true });
	writeFileSync(join(box, ".pending", `${lastAt}-${entry.id}`), "");
}
