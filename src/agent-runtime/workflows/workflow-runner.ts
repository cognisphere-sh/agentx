// WorkflowRunner: one of the three loops of the agent's process. It runs the events of workflow threads, `workflow.<name>`: each in a child process
// of its own, one event at a time per workflow unless it says `parallel`, at most 4 runs at once. A run is never retried, because it may have done part of its work.
// When one fails, the agent hears of it: an event on the workflow's babysitter thread says why and where the log is.

import { createWriteStream, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { finished } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { type Call, callInChild } from "../utils/child-call.js";
import { dayDateTime } from "../utils/time.js";
import { type Event, Queue } from "../events/queue.js";
import { withoutBlockTag, workflowName, workflowPrefix } from "../../contract/event-and-inbox.js";
import { callService } from "../coordinator-call.js";
import { loadWorkflows, maxParallel, type WorkflowDefinition } from "../../contract/workflows.js";
import type { Wake } from "../utils/wake.js";

// How often the queue is checked for workflow events, besides when the router wakes the runner.
const pollMs = 1000;
// Runs at once, apart from the Pi runner's threads: as many as one workflow may have.
const maxRuns = maxParallel;
// The size at which a run's log stops growing.
const maxLog = 1024 * 1024;

/** Where the log of a workflow's run of an event is, from the agent directory. */
const runLog = (workflow: string, eventId: string) => join("storage", "workspace", "workflow-logs", workflow, `${eventId}.log`);

// The child process that calls a workflow's script.
const host = fileURLToPath(new URL("workflow-host.js", import.meta.url));

/** Runs the workflow events of the agent in `agentRoot`. */
export class WorkflowRunner {
	private readonly queue: Queue;
	// The runs in progress, by workflow thread, with the workflow as it was read when the thread was taken: its next events run under the same
	// entry, and an edit applies when the thread is taken again. A thread's lease is this process's while it has a run.
	private readonly runs = new Map<string, { workflow: WorkflowDefinition; calls: Set<Call> }>();
	private stopping = false;

	/** `queued` is woken when the router adds events to the queue, so their runs start at once rather than at the next poll. */
	constructor(
		private readonly agentRoot: string,
		private readonly queued: Wake,
	) {
		this.queue = new Queue(agentRoot);
	}

	/** Runs workflows until `stop` is called and the running ones have ended. */
	async run(): Promise<void> {
		while (!this.stopping || this.runs.size > 0) {
			for (const thread of this.runs.keys()) this.queue.renew(thread);
			if (!this.stopping) this.startRuns();
			await this.queued.nap(pollMs);
		}
		this.queue.close();
	}

	/** Starts no more runs; `run` returns when the running ones have ended. With `force`, ends them now, as failed. */
	stop(force = false): void {
		this.stopping = true;
		this.queued.wake();
		if (force) for (const { calls } of this.runs.values()) for (const call of calls) call.stop();
	}

	// The runs in progress, of every thread.
	private get running(): number {
		let count = 0;
		for (const { calls } of this.runs.values()) count += calls.size;
		return count;
	}

	// Starts what may start: first a run of each thread no one holds, so a workflow with a backlog does not keep the others waiting, then more
	// events of the threads this process holds, up to each workflow's `parallel`.
	private startRuns(): void {
		// Read only when a thread is taken.
		let workflows: Map<string, WorkflowDefinition> | undefined;
		// A thread looked at in this round and not started, such as one whose only event was cut off, is not offered again in it.
		const looked: string[] = [];
		while (this.running < maxRuns) {
			const thread = this.queue.nextThread([...this.runs.keys(), ...looked], true);
			if (thread === undefined) break;
			looked.push(thread);
			const name = workflowName(thread) ?? thread;
			// Events left in flight by a process that stopped: taking the thread over fails them, and the agent hears of each.
			const cutOff = this.queue.inFlightIds(thread);
			// A run is never repeated, so events left in flight fail instead of going back to the queue.
			if (!this.queue.acquire(thread, false)) continue;
			for (const id of cutOff) this.report(name, id, "cut off: the agent's process stopped during the run, so the workflow may still have been running");
			const workflow = (workflows ??= loadWorkflows(this.agentRoot)).get(name);
			// An event of a workflow that is gone fails without a run, so the next is taken.
			while (!this.runs.has(thread) && this.startOne(thread, name, workflow)) {}
			if (!this.runs.has(thread)) this.queue.release(thread);
		}
		for (const [thread, { workflow, calls }] of this.runs)
			while (this.running < maxRuns && calls.size < workflow.parallel && this.startOne(thread, workflow.name, workflow)) {}
	}

	// Starts a run of the thread's oldest queued event, which this process holds; false when it has none. An event of a workflow that is gone fails.
	private startOne(thread: string, name: string, workflow: WorkflowDefinition | undefined): boolean {
		const event = this.queue.claimOldest(thread);
		if (event === undefined) return false;
		if (workflow === undefined) {
			this.end(thread, name, event, "workflow not found: workflows.json has no such workflow, or its entry is wrong");
			return true;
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
		let held = this.runs.get(thread);
		if (held === undefined) this.runs.set(thread, (held = { workflow, calls: new Set() }));
		const { calls } = held;
		calls.add(call);
		console.log(`${thread}: running ${event.id}`);
		call.done
			.then(async (outcome) => {
				const took = `${((Date.now() - started) / 1000).toFixed(1)} s`;
				log.end(`[agentx] ${dayDateTime(Date.now())} ${"error" in outcome ? `failed after ${took}: ${outcome.error}` : `done after ${took}`}\n`);
				// Written to its end before the run counts as ended, so whoever reads the log then finds its last line.
				// A log that could not be written does not keep the run from ending.
				await finished(log).catch(() => undefined);
				calls.delete(call);
				// The thread's lease goes with its last run; until then its other runs hold it. Off the list before the run is recorded, so a record
				// that fails leaves no thread renewed forever.
				const last = calls.size === 0;
				if (last) this.runs.delete(thread);
				this.end(thread, name, event, "error" in outcome ? outcome.error : undefined, "result" in outcome && (outcome.result as { answered?: boolean } | null)?.answered === true);
				if (last) this.queue.release(thread);
				// Room for the next event, at once.
				this.queued.wake();
			})
			// Such as a queue file that stayed locked. The event stays in flight, and fails as cut off when the lease is taken over.
			.catch((error) => console.error(`${thread}: the end of the run of ${event.id} could not be recorded: ${(error as Error).message}`));
		return true;
	}

	// Records how the run ended, and reports a failure. `answered` when the run answered its webhook's caller.
	private end(thread: string, name: string, event: Event, error?: string, answered = false): void {
		this.queue.finish(thread, event.id, error);
		console.log(`${thread}: ${event.id} ${error === undefined ? "done" : `failed: ${error}`}`);
		if (error !== undefined) this.report(name, event.id, error);
		// A webhook's caller waits for this run's answer: told the run ended, so it hears now, not when its wait runs out. From here, not from the
		// run's child, which a timeout or a crash ends before it can say so.
		if (event.metadata.respond === "workflow" && !answered)
			callService(this.agentRoot, "webhooks", "respond", { event: event.id, unanswered: error === undefined ? "no answer" : "failed" }, { thread, workflow: name }).catch((failure: Error) =>
				console.error(`${thread}: the end of ${event.id} could not be told to its webhook's caller: ${failure.message}`),
			);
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
