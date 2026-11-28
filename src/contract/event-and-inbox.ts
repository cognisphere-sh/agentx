// An event, from its sender to the agent's queue. First what a sender gives and the rules both sides hold it to: its fields, thread ids, event ids,
// and the names of agents and workflows; the coordinator checks an event when it is sent, and the agent again when it goes on its queue. Then the
// agent's inbox, `storage/workspace/inbox/`, through which every event reaches it: a folder per event, kept, with its `event.json` and its files,
// and an empty marker in `.pending/` per event that waits, named `<time>-<id>`, so markers sort oldest first. Only the coordinator writes it
// (deliver-event.ts), and the agent's router loop reads it (event-router.ts).

import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Pi's rule for session ids, which thread ids are, capped at 200 characters because Pi puts the id in a file name.
const threadIdRule = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
// The tag of the harness's metadata block, which the agent's event queue extension writes. No sender's text may hold it, so no event can fake a block or end one early.
const blockTag = /<\/?agentX-metadata\b/i;

/** What a sender puts on the queue. */
export interface NewEvent {
	/** The thread the event belongs to: the id of the Pi session that receives it, `workflow.<name>`, or `pass`. Without one, the agent's router picks it. */
	threadId?: string;
	content: string;
	/** Facts for the model about the event, shown to it one per line. */
	metadata?: Record<string, unknown>;
	/** Sending an event again with its key adds nothing, so a sender can repeat itself safely: the coordinator makes the event's id from it. */
	key?: string;
	/** Never enters a run that is in progress; waits for the next one. */
	doNotSteer?: boolean;
	/** Never starts a run; goes along with the next event that does. */
	isSilent?: boolean;
}

/** The start of a workflow's thread id: `workflow.<name>`. Pi never runs such a thread. */
export const workflowPrefix = "workflow.";

/** The workflow whose thread `threadId` is, or undefined for any other thread. */
export function workflowName(threadId: string | undefined): string | undefined {
	return threadId?.startsWith(workflowPrefix) ? threadId.slice(workflowPrefix.length) : undefined;
}

/** A new event's id: 72 random bits, so that ids are unique without a check and nobody can guess one. A leading "-" becomes "_",
 * so that a command line does not take the id for an option. */
export const newId = () => randomBytes(9).toString("base64url").replace(/^-/, "_");

/** Whether `id` has the shape of an event's id. */
const isEventId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_][A-Za-z0-9_-]{11}$/.test(id);

/** `text` with the tag of the harness's metadata block broken, for text from code the agent wrote, such as an error message, that goes into an event. */
export function withoutBlockTag(text: string): string {
	return text.replace(/<(\/?agentX-metadata)/gi, "\u2039$1");
}

/** Agent names and workflow names: letters, digits and dashes. A name is a folder name or part of a thread id, so it cannot point anywhere else. */
export const nameRule = /^[a-zA-Z0-9-]+$/;

/** Throws when the queue would refuse `event`: a bad thread id, a field of the wrong type, a metadata name that is the harness's or could fake a line, or the tag of the harness's block in its text. */
export function checkEvent(event: NewEvent): void {
	if (event.threadId !== undefined && !isThreadId(event.threadId)) {
		throw new Error(`Invalid thread id "${event.threadId}": use letters, digits, ".", "_" and "-", starting and ending with a letter or digit, 200 characters at most.`);
	}
	// Not left to TypeScript: a workflow's script or a file in the inbox can hold anything, and a value the queue file cannot store would stop the router at that event each time it starts.
	if (typeof event.content !== "string") throw new Error("Invalid event: its content must be text.");
	if (typeof (event.key ?? "") !== "string") throw new Error("Invalid event: its key must be text.");
	if (typeof (event.doNotSteer ?? false) !== "boolean" || typeof (event.isSilent ?? false) !== "boolean") throw new Error("Invalid event: doNotSteer and isSilent must be true or false.");
	const metadata = event.metadata ?? {};
	if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) throw new Error("Invalid event: its metadata must be an object.");
	// Names starting with agentX- are the harness's own lines, and a name with a colon or a line break could fake one.
	const badKey = Object.keys(metadata).find((key) => /^agentX-|[:\r\n\u2028\u2029]/i.test(key));
	if (badKey !== undefined) throw new Error(`Invalid metadata name "${badKey}": names must not start with "agentX-" or contain ":" or a line break.`);
	if ([event.content, ...Object.entries(metadata).map(([name, value]) => `${name} ${JSON.stringify(value)}`)].some((text) => blockTag.test(text))) {
		throw new Error('Invalid event: its content or metadata contains "<agentX-metadata", the tag of the harness\'s own block.');
	}
}

/** Whether `threadId` can be a thread's id: Pi's rule for session ids. */
export function isThreadId(threadId: unknown): threadId is string {
	return typeof threadId === "string" && threadIdRule.test(threadId);
}

/** An event in an inbox, as its `event.json` holds it. */
export interface InboxEvent {
	id: string;
	/** When the sender sent it, in milliseconds since 1970. */
	sentAt: number;
	/** The event, always with a key: the sender's, or a random one. */
	event: NewEvent & { key: string };
	/** The harness's `agentX-` lines. */
	facts: Record<string, string>;
}

/** The harness's file in an event's folder; every other file there is the event's, by its name. */
export const eventFile = "event.json";

/** The agent's inbox, from its storage folder: `storageOf` inside the agent, `centralStorage` in the coordinator. */
export const inboxOf = (storage: string) => join(storage, "workspace", "inbox");

/** The name of the marker of the event `id`, made at the time `at`. */
export const markerName = (at: number, id: string) => `${String(at).padStart(15, "0")}-${id}`;

/** The id of the event a marker stands for, or undefined when the marker is not one. */
export function markerId(marker: string): string | undefined {
	const id = marker.split("-").slice(1).join("-");
	return isEventId(id) ? id : undefined;
}

/** The markers of the events that wait in `inbox`, oldest first. */
export function pendingMarkers(inbox: string): string[] {
	const dir = join(inbox, ".pending");
	return existsSync(dir) ? readdirSync(dir).filter((name) => !name.startsWith(".")).sort() : [];
}

/** The event `id` in `inbox`, as its event.json holds it; undefined when there is none. Throws when its event.json is not a file or not this event. */
export function readInboxEvent(inbox: string, id: string): InboxEvent | undefined {
	const folder = join(inbox, id);
	const file = join(folder, eventFile);
	if (!existsSync(file)) return undefined;
	// A folder that is a link, as the agent could make in its own storage, would lead out of the inbox.
	if (!lstatSync(folder).isDirectory()) throw new Error(`${folder} is not a folder.`);
	if (!lstatSync(file).isFile()) throw new Error(`${file} is not a plain file.`);
	const found = JSON.parse(readFileSync(file, "utf8")) as InboxEvent | null;
	if (typeof found !== "object" || found?.id !== id) throw new Error(`${file} is not this event.`);
	return found;
}
