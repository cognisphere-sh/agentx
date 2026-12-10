// AgentSupervisor: the parent inside the agent's process. It runs the agent's three loops, the EventRouter, the PiRunner and the WorkflowRunner,
// writes the agent's heartbeat, and stops them. A loop that crashes ends the agent's process: whoever started it, the
// coordinator, starts it again, so there is one way to restart an agent.
// One process, not three: the code that can fail, the router, workflows and Pi, already runs in child processes of the loops.

import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EventRouter } from "../events/event-router.js";
import { PiRunner } from "../pi/pi-runner.js";
import { type RunnerLimits, storageOf } from "../../contract/agent-config.js";
import { heartbeatEveryMs, heartbeatFile } from "../../contract/control-and-heartbeat.js";
import { WorkflowRunner } from "../workflows/workflow-runner.js";
import { Wake } from "../utils/wake.js";

/** One of the loops: it runs until stopped. */
interface Loop {
	run(): Promise<void>;
	stop(force?: boolean): void;
}

/** Runs the agent in `agentRoot` until `stop`. */
export class AgentSupervisor {
	private readonly loops: Record<string, Loop>;

	constructor(
		private readonly agentRoot: string,
		runner: RunnerLimits,
	) {
		// The router wakes the workflow runner when it adds events, so a webhook's caller that waits for a workflow's answer does not wait on a poll too.
		const queued = new Wake();
		this.loops = {
			router: new EventRouter(agentRoot, queued),
			pi: new PiRunner(agentRoot, runner.maxThreads, runner.stallSeconds * 1000),
			workflows: new WorkflowRunner(agentRoot, queued),
		};
	}

	/** Runs the loops; returns when `stop` was called and each has ended. Throws when one crashes. */
	async run(): Promise<void> {
		this.beat();
		const timer = setInterval(() => this.beat(), heartbeatEveryMs);
		try {
			await Promise.all(
				Object.entries(this.loops).map(([name, loop]) =>
					loop.run().catch((error: Error) => {
						throw new Error(`${name}: the loop crashed: ${error.stack ?? error}`);
					}),
				),
			);
		} finally {
			clearInterval(timer);
		}
	}

	/** First call: no new work, and running work finishes. With `force`: running work stops now. */
	stop(force = false): void {
		for (const loop of Object.values(this.loops)) loop.stop(force);
	}

	// The heartbeat says the agent's process works: a hung one writes none. The coordinator reads it: written beside and renamed, so it never reads
	// an empty one, which it would take for no heartbeat.
	private beat(): void {
		const file = join(storageOf(this.agentRoot), heartbeatFile);
		writeFileSync(`${file}.new`, String(Date.now()));
		renameSync(`${file}.new`, file);
	}
}
