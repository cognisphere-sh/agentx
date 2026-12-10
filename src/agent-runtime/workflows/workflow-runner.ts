// WorkflowRunner: one of the three loops of the agent's process. It runs the events of workflow threads, `workflow.<name>`: each in a child process
// of its own, one event at a time per workflow, a few workflows at once. A run is never retried, because it may have done part of its work.
// When one fails, the agent hears of it: an event on the workflow's babysitter thread says why and where the log is.

import { createWriteStream, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { finished } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { type Call, callInChild } from "../utils/child-call.js";
import { dayDateTime } from "../utils/time.js";
import { type Event, Queue } from "../events/queue.js";
import { withoutBlockTag, workflowName, workflowPrefix } from "../../contract/event-and-inbox.js";
import { callService } from "../coordinator-call.js";
import { loadWorkflows } from "./workflows.js";

// How often the queue is checked for workflow events.
const pollMs = 1000;
// Runs at once, apart from the Pi runner's threads.
const maxRuns = 4;
// The size at which a run's log stops growing.
const maxLog = 1024 * 1024;

/** Where the log of a workflow's run of an event is, from the agent directory. */
const runLog = (workflow: string, eventId: string) => join("storage", "workspace", "workflow-logs", workflow, `${eventId}.log`);

// The child process that calls a workflow's script.
const host = fileURLToPath(new URL("workflow-host.js", import.meta.url));

/** Runs the workflow events of the agent in `agentRoot`. */
export class WorkflowRunner {
	private readonly queue: Queue;
	// The run in progress on each workflow thread.
	private readonly runs = new Map<string, Call>();
	private stopping = false;

	constructor(private readonly agentRoot: string) {
		this.queue = new Queue(agentRoot);
	}

	/** Runs workflows until `stop` is called and the running ones have ended. */
	async run(): Promise<void> {
		while (!this.stopping || this.runs.size > 0) {
			for (const thread of this.runs.keys()) this.queue.renew(thread);
			// A thread looked at in this round and not started, such as one whose only event was cut off, is not offered again in it.
			const looked: string[] = [];
			while (!this.stopping && this.runs.size < maxRuns) {
				const thread = this.queue.nextThread([...this.runs.keys(), ...looked], true);
				if (thread === undefined) break;
				looked.push(thread);
				this.start(thread);
			}
			await sleep(pollMs);
		}
		this.queue.close();
	}

	/** Starts no more runs; `run` returns when the running ones have ended. With `force`, ends them now, as failed. */
	stop(force = false): void {
		this.stopping = true;
		if (force) for (const call of this.runs.values()) call.stop();
	}

	private start(thread: string): void {
		const name = workflowName(thread) ?? thread;
		// Events left in flight by a process that stopped: taking the thread over fails them, and the agent hears of each.
		const cutOff = this.queue.inFlightIds(thread);
		// A run is never repeated, so events left in flight fail instead of going back to the queue.
		if (!this.queue.acquire(thread, false)) return;
		for (const id of cutOff) this.report(name, id, "cut off: the agent's process stopped during the run, so the workflow may still have been running");
		const event = this.queue.claimOldest(thread);
		const workflow = loadWorkflows(this.agentRoot).get(name);
		if (event === undefined || workflow === undefined) {
			if (event !== undefined) this.end(thread, name, event, "workflow not found: workflows.json has no such workflow, or its entry is wrong");
			this.queue.release(thread);
			return;
		}

		const logFile = join(this.agentRoot, runLog(name, event.id));
		mkdirSync(dirname(logFile), { recursive: true });
		const log = createWriteStream(logFile, { flags: "a" });
		// agentx's own lines open and close the log, so it says when the run started and how it ended, even when the script printed nothing.
		const started = Date.now();
		log.write(`[agentx] ${dayDateTime(started)} start: workflow ${name}, event ${event.id}\n`);
		let written = 0;
		const call = callInChild(
			this.agentRoot,
			host,
			// Of the event, only what the script's contract gives it.
			{ file: workflow.script, event: { id: event.id, content: event.content, metadata: event.metadata, createdAt: event.createdAt }, workflow: name, babysitterThread: workflow.babysitterThread },
			workflow.timeoutSeconds * 1000,
			(chunk) => {
				if (written < maxLog) log.write(written + chunk.length > maxLog ? `${chunk.subarray(0, maxLog - written)}\n[agentx: the log stops here, at 1 MB]\n` : chunk);
				written += chunk.length;
			},
		);
		this.runs.set(thread, call);
		console.log(`${thread}: running ${event.id}`);
		call.done
			.then(async (outcome) => {
				const took = `${((Date.now() - started) / 1000).toFixed(1)} s`;
				log.end(`[agentx] ${dayDateTime(Date.now())} ${"error" in outcome ? `failed after ${took}: ${outcome.error}` : `done after ${took}`}\n`);
				// Written to its end before the run counts as ended, so whoever reads the log then finds its last line.
				// A log that could not be written does not keep the run from ending.
				await finished(log).catch(() => undefined);
				this.runs.delete(thread);
				this.end(thread, name, event, "error" in outcome ? outcome.error : undefined);
				this.queue.release(thread);
			})
			// Such as a queue file that stayed locked. The event stays in flight, and fails as cut off when the lease is taken over.
			.catch((error) => console.error(`${thread}: the end of the run of ${event.id} could not be recorded: ${(error as Error).message}`));
	}

	// Records how the run ended, and reports a failure.
	private end(thread: string, name: string, event: Event, error?: string): void {
		this.queue.finish(thread, event.id, error);
		console.log(`${thread}: ${event.id} ${error === undefined ? "done" : `failed: ${error}`}`);
		if (error !== undefined) this.report(name, event.id, error);
	}

	// Tells the workflow's babysitter thread, or main when the workflow is gone.
	private report(name: string, eventId: string, why: string): void {
		const thread = loadWorkflows(this.agentRoot).get(name)?.babysitterThread ?? "main";
		const content = [
			`Workflow \`${name}\` failed on event \`${eventId}\`: ${withoutBlockTag(why)}`,
			"",
			`Its log: \`${runLog(name, eventId)}\`.`,
		].join("\n");
		// Sent as the workflow's own events are, from its babysitter thread, through the coordinator's relay. Not steered into a run in progress:
		// a report is not part of what that run works on, and waits for the thread's next run.
		callService(this.agentRoot, "relay", "send", { event: { threadId: thread, content, key: `failed:${eventId}`, doNotSteer: true, metadata: { source: `workflow.${name}` } } }, { thread, workflow: name }).catch((error: Error) =>
			console.error(`${workflowPrefix}${name}: the failure of ${eventId} could not be reported to ${thread}: ${error.message}`),
		);
	}
}
