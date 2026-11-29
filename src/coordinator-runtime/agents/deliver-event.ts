// Delivers an event: puts it into an agent's inbox, where its router loop takes it into the queue (event-router.ts reads what this file writes). The only code that writes an inbox, and the coordinator runtime's:
// the coordinator delivers what agents send through the relay, and the events of schedules and webhooks. It reaches the agent's state in the project's central storage, as a sandbox's host does.

import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { checkEvent, eventFile, type InboxEvent, inboxOf, markerId, type NewEvent, newId, pendingMarkers, workflowName } from "../../contract/event-and-inbox.js";
import { agentIn } from "../project/project-config.js";
import { centralStorage, storageProblem } from "./central-storage.js";

/** A file that goes with an event: a path, whose file is copied into the event's folder by its name, or a name and its content, written there. */
export type EventFile = string | { name: string; content: string | Uint8Array };

/** Whether the list of workflows of the agent in `agentRoot`, its .pi/knowledge/workflows/workflows.json, names the workflow `name`. The agent's runtime checks the entry when it runs it. */
export function hasWorkflow(agentRoot: string, name: string): boolean {
	try {
		return Object.hasOwn(JSON.parse(readFileSync(join(agentRoot, ".pi", "knowledge", "workflows", "workflows.json"), "utf8")) ?? {}, name);
	} catch {
		return false;
	}
}

/** The workflow `threadId` names when the agent in `agentRoot` has no such workflow; undefined for any other thread. */
export function missingWorkflow(agentRoot: string, threadId: string | undefined): string | undefined {
	const workflow = workflowName(threadId);
	return workflow !== undefined && !hasWorkflow(agentRoot, workflow) ? workflow : undefined;
}

/** What goes with a delivered event. */
export interface DeliverOptions {
	/** The harness's `agentX-` lines, which no sender may name. */
	facts?: Record<string, string>;
	/** Files that go with the event, into its folder: a path is copied, a name with its content written. The last line of its content names them. */
	files?: EventFile[];
	/** When it was sent; now when left out. */
	sentAt?: number;
}

/** Delivers `event` to the agent `name` of the project whose `agentx/` directory is `agentX`, and returns its id. Throws when agentx.json lists no such agent, or the event is refused. */
export function deliverTo(agentX: string, name: string, event: NewEvent, options: DeliverOptions = {}): string {
	const agentRoot = agentIn(agentX, name);
	if (agentRoot === undefined) throw new Error(`This project has no agent "${name}".`);
	return deliverEvent(agentRoot, event, options);
}

/** Delivers `event` into the inbox of the agent in `agentRoot` and returns its id. Throws when it is refused. */
export function deliverEvent(agentRoot: string, event: NewEvent, options: DeliverOptions = {}): string {
	const { facts, files = [], sentAt } = options;
	const name = basename(agentRoot);
	const entry = newEntry(withFilesLine(event, files), name, files, facts, sentAt);
	// The agent's state is reached in the central folder only. One whose storage/ is a folder of its own reads another inbox, and the coordinator does not run it.
	const problem = storageProblem(agentRoot);
	if (problem !== undefined) throw new Error(problem);
	const workflow = missingWorkflow(agentRoot, event.threadId);
	if (workflow !== undefined) throw new Error(`Agent "${name}" has no workflow "${workflow}".`);
	put(hostInbox(centralStorage(agentRoot)), entry, files);
	return entry.id;
}

// The file's name in the event's folder.
const fileName = (file: EventFile) => (typeof file === "string" ? basename(file) : file.name);

// What a file of an event may be called: a plain name, with no folder in it, nothing hidden, and not the harness's file.
const isFileName = (name: string) => name !== "" && name === basename(name) && !name.startsWith(".") && name !== eventFile;

// The id of the event with `key` for the agent `receiver`: sending again gets the same id, and the same key sent to two agents gets two.
const mailId = (receiver: string, key: string) => createHash("sha256").update(`${receiver}\0${key}`).digest("base64url").slice(0, 12).replace(/^-/, "_");

// A new event for the agent `receiver`, checked, with `files`, sent at `sentAt`. Its id is made from the receiver and its key, a random one when it has
// none. A file given by its path is any the caller can read.
function newEntry(event: NewEvent, receiver: string, files: EventFile[], facts: Record<string, string> = {}, sentAt = Date.now()): InboxEvent {
	for (const file of files) if (typeof file === "string" && !statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`${file} is not a file.`);
	checkEvent(event);
	const names = files.map(fileName);
	for (const name of names) if (!isFileName(name)) throw new Error(`A file of an event cannot be called "${name}".`);
	if (new Set(names).size < names.length) throw new Error("Two files of an event have the same name.");
	const key = event.key ?? newId();
	return { id: mailId(receiver, key), sentAt, event: { ...event, key }, facts };
}

// `event` as it goes into an inbox: with files, its content ends with a line that names them, and the receiver finds them in the event's folder.
// Checked after: a file's name is the sender's word too.
function withFilesLine(event: NewEvent, files: EventFile[]): NewEvent {
	if (files.length === 0) return event;
	return { ...event, content: `${event.content}\n\nFiles: ${files.map((file) => `\`${fileName(file)}\``).join(", ")}` };
}

// The inbox of the agent's central storage folder `storage`. Throws when a folder on the way is a link: the agent owns its storage, and could point
// its inbox at another folder of the host, such as another agent's inbox.
function hostInbox(storage: string): string {
	let path = storage;
	for (const name of ["", ...relative(storage, inboxOf(storage)).split(sep)]) {
		path = join(path, name);
		if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${path} is a link, which the host does not follow in an agent's storage.`);
	}
	return path;
}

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
		try {
			renameSync(temporary, folder);
		} catch (error) {
			// Another writer put the same event at the same moment.
			rmSync(temporary, { recursive: true, force: true });
			if (!existsSync(folder)) throw error;
		}
	}
	// Created after the folder, so a marker always finds its event. Its name starts with the time, so markers sort oldest first.
	lastAt = Math.max(Date.now(), lastAt + 1);
	mkdirSync(join(box, ".pending"), { recursive: true });
	writeFileSync(join(box, ".pending", `${String(lastAt).padStart(15, "0")}-${entry.id}`), "");
}
