// An event, from its sender to the agent's queue. First what a sender gives and the rules both sides hold it to: its fields, thread ids, event ids,
// and the names of agents and workflows; the coordinator checks an event when it is sent, and the agent again when it goes on its queue. Then the
// agent's inbox, `storage/workspace/inbox/`, through which every event reaches it: a folder per event, kept, with its `event.json` and its files,
// and an empty marker in `.pending/` per event that waits, named `<time>-<id>`, so markers sort oldest first. Only the coordinator writes it
// (deliver-event.ts), and the agent's router loop reads it (event-router.ts).

import { randomBytes } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Pi's rule for session ids, which thread ids are, capped at 200 characters because Pi puts the id in a file name.
const threadIdRule = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
// The tag of the harness's metadata block, which the agent's event queue extension writes. No sender's text may hold it, so no event can fake a block or end one early.
const blockTag = /<\/?agentX-metadata\b/i;
// A metadata name: printable ASCII but space and ":".
const metadataName = /^[\x21-\x39\x3b-\x7e]+$/;
// A name the model could take for the harness's: agentX in any case or spelling, such as agentX_Service or _agentX-Service.
const harnessName = /^[^a-z0-9]*agent[^a-z0-9]*x/i;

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

/** Throws when the queue would refuse `event`: a bad thread id, a field of the wrong type, a metadata name that is not printable ASCII without space and ":", or starts with agentX in any spelling, or the tag of the harness's block in its text. */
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
	// Names starting with agentX- are the harness's own lines. A name is plain ASCII, so no look-alike, such as a leading space, a zero-width
	// character or a Greek Chi, gets past that check, and with no ":" or space it cannot hold a line of its own.
	const badKey = Object.keys(metadata).find((key) => !metadataName.test(key) || harnessName.test(key));
	if (badKey !== undefined) {
		throw new Error(`Invalid metadata name ${JSON.stringify(badKey)}: a name is printable ASCII with no space and no ":", and does not start with "agentX" in any case or spelling.`);
	}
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
