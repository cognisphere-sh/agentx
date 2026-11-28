// EventRouter: one of the three loops of the agent's process, and the only one that adds events to the queue. It takes the agent's inbox oldest first:
// an event without a thread gets the thread its router picks, .pi/knowledge/router/event_router.ts when it exists, called in a child process of its
// own for each event; else `main`. An event that names a thread keeps it. A router that fails counts as one that picked none, and the event gets
// `agentX-RouterError: <why>`, so no event is stuck and the agent learns that its router broke.
//
// The inbox is a folder per event, kept, with its `event.json` and its files, and an empty marker in `.pending/` per event that waits, which only the
// coordinator writes (deliver-event.ts). This file is its reading side.

import { existsSync, lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { checkEvent, isEventId, isThreadId, type NewEvent, Queue, withoutBlockTag, workflowName } from "./queue.js";
import { inbox, storageOf } from "../storage.js";
import { type Call, callInChild, type Outcome } from "../utils/child-call.js";
import { loadWorkflows } from "../workflows/workflows.js";

// How often the inbox is checked when it is empty.
const pollMs = 1000;
// How long the router may take for one event.
const routerMs = 60_000;

// The router, from the agent directory, which its developer and the agent both edit. It may be missing.
const router = join(".pi", "knowledge", "router", "event_router.ts");
// The child process that calls it.
const host = fileURLToPath(new URL("router-host.js", import.meta.url));

/** An event as the agent's router and its workflows get it. */
export interface Event {
	id: string;
	/** Markdown. When files came with it, its last line names them, and each is in its folder of the agent's inbox, `storage/workspace/inbox/<id>/`. */
	content: string;
	/** Facts about the event, such as `source`. */
	metadata: Record<string, unknown>;
	/** When it was sent, in milliseconds since 1970. */
	createdAt: number;
}

/** The router's answer: a thread of the agent, such as `main`, `workflow.<name>` to run a workflow, or `pass` to drop the event. A router that returns nothing leaves the event to `main`. */
export interface RouteResult {
	thread: string;
}

/** The default export of the agent's event router, `.pi/knowledge/router/event_router.ts`, a .ts file, which agentx asks about every event without a thread. */
export type Router = (event: Event) => RouteResult | void | Promise<RouteResult | void>;

/** An event in an inbox, as its `event.json` holds it. */
export interface Mail {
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

/** The markers of the events that wait in the inbox `box`, oldest first: each is named `<time>-<id>`. */
export function pending(box: string): string[] {
	const dir = join(box, ".pending");
	return existsSync(dir) ? readdirSync(dir).filter((name) => !name.startsWith(".")).sort() : [];
}

/** The id of the event a marker stands for, or undefined when the marker is not one. */
export function markerId(marker: string): string | undefined {
	const id = marker.split("-").slice(1).join("-");
	return isEventId(id) ? id : undefined;
}

/** The event `id` in the inbox `box`, as its event.json holds it; undefined when there is no such event. Throws when its event.json is not a file or not JSON. */
export function read(box: string, id: string): Mail | undefined {
	const folder = join(box, id);
	const file = join(folder, eventFile);
	if (!existsSync(file)) return undefined;
	// A folder that is a link, as the agent could make in its own storage, would lead out of the inbox.
	if (!lstatSync(folder).isDirectory()) throw new Error(`${folder} is not a folder.`);
	if (!lstatSync(file).isFile()) throw new Error(`${file} is not a plain file.`);
	const mail: unknown = JSON.parse(readFileSync(file, "utf8"));
	if (typeof mail !== "object" || mail === null || Array.isArray(mail) || (mail as Mail).id !== id) throw new Error(`${file} is not this event.`);
	return mail as Mail;
}

/** Takes the inbox of the agent in `agentRoot` into its queue, oldest first, with up to a minute for each router call of an event without a thread. */
export class EventRouter {
	private readonly queue: Queue;
	private readonly inbox: string;
	private stopping = false;
	private call: Call | undefined;

	constructor(private readonly agentRoot: string) {
		this.queue = new Queue(agentRoot);
		this.inbox = inbox(storageOf(agentRoot));
	}

	/** Takes events until `stop` is called. A router call in progress ends first. */
	async run(): Promise<void> {
		while (!this.stopping) {
			let took = false;
			// The markers are listed once, so a backlog costs one listing.
			for (const marker of pending(this.inbox)) {
				took = true;
				await this.takeOne(marker);
				if (this.stopping) break;
			}
			if (!took) await sleep(pollMs);
		}
		this.queue.close();
	}

	/** Takes no more events; with `force`, ends the router call in progress too, and its event waits for the next start. */
	stop(force = false): void {
		this.stopping = true;
		if (force) this.call?.stop();
	}

	// Adds the event of a marker to the queue, and ends its wait: deletes the marker.
	private async takeOne(marker: string): Promise<void> {
		const done = () => rmSync(join(this.inbox, ".pending", marker), { force: true });
		let mail: Mail | undefined;
		try {
			const id = markerId(marker);
			mail = id === undefined ? undefined : read(this.inbox, id);
			if (mail === undefined) throw new Error("it has no event.json");
			checkEvent(mail.event);
		} catch (error) {
			// The agent can write its own storage, so an entry may be anything, and one that cannot be taken must not stop the loop. Its folder stays.
			console.error(`router: inbox event ${marker} cannot be taken and is dropped: ${(error as Error).message}`);
			return done();
		}
		// Sent again with its key, it has the id of an event on the queue already, and adds nothing: no router is asked.
		if (this.queue.get(mail.id) !== undefined) return done();
		let { threadId } = mail.event;
		let facts = mail.facts;
		if (threadId === undefined) {
			const routed = await this.thread({ id: mail.id, content: mail.event.content, metadata: { ...mail.event.metadata, ...mail.facts }, createdAt: mail.sentAt });
			// Stopped: the event waits in the inbox for the next start.
			if (routed === undefined) return;
			threadId = routed.thread;
			facts = { ...facts, ...routed.facts };
		}
		this.queue.enqueue({ ...mail.event, threadId }, facts, { id: mail.id, sentAt: mail.sentAt });
		done();
	}

	// The thread for an event without one, with the facts it gets on the way; undefined when the call was stopped.
	private async thread(event: Event): Promise<{ thread: string; facts: Record<string, string> } | undefined> {
		const answer = existsSync(join(this.agentRoot, router)) ? await this.ask(event) : {};
		// Stopped: the event waits in the inbox for the next start.
		if (answer === undefined) return undefined;
		const thread = "why" in answer ? "main" : (answer.thread ?? "main");
		console.log(`router: ${event.id} goes to ${thread}`);
		// One line, which the model sees with the event; a failure must not keep the event from being delivered.
		return { thread, facts: "why" in answer ? { "agentX-RouterError": withoutBlockTag(answer.why.replace(/\s+/g, " ")) } : {} };
	}

	// What the router answered: a thread, none, or why it failed; undefined when the call was stopped.
	private async ask(event: Event): Promise<{ thread?: string } | { why: string } | undefined> {
		this.call = callInChild(this.agentRoot, host, { file: join(this.agentRoot, router), event }, routerMs, () => {});
		const outcome = await this.call.done;
		this.call = undefined;
		if ("kind" in outcome && outcome.kind === "stopped") return undefined;

		// The workflows are read for each event, so a new one can be named at once.
		const answer = checked(outcome, loadWorkflows(this.agentRoot));
		if (!("why" in answer)) return answer;
		const why = `${router}: ${answer.why}`;
		console.error(`router: ${event.id}: ${why}`);
		return { why };
	}
}

// The thread the router answered, none, or why its answer cannot be used, starting with what kind of failure it was.
function checked(outcome: Outcome, workflows: Map<string, unknown>): { thread?: string } | { why: string } {
	// "timeout: ..." and "exit: ..." say their kind already.
	if ("error" in outcome) return { why: outcome.kind === "threw" ? `failed: ${outcome.error}` : outcome.error };
	// Nothing: the event goes to main.
	if (outcome.result === null) return {};
	const thread = (outcome.result as { thread?: unknown }).thread;
	if (typeof outcome.result !== "object" || !isThreadId(thread)) {
		return { why: `bad answer: it returned ${JSON.stringify(outcome.result)}, not { thread: "<thread id>" } or nothing.` };
	}
	const workflow = workflowName(thread);
	if (workflow !== undefined && !workflows.has(workflow)) return { why: `unknown workflow: it named ${thread}, and the agent has no such workflow.` };
	return { thread };
}
