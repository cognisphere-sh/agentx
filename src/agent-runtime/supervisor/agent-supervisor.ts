// AgentSupervisor: the parent inside the agent's process. It runs the agent's three loops, the EventRouter, the PiRunner and the WorkflowRunner,
// writes the agent's heartbeat, and stops them. A loop that crashes ends the agent's process: whoever started it, the
// coordinator, starts it again, so there is one way to restart an agent.
// One process, not three: the code that can fail, the router, workflows and Pi, already runs in child processes of the loops.

import type { RunnerLimits } from "../../contract/agent-config.js";
import { EventRouter } from "../events/event-router.js";
import { PiRunner } from "../pi/pi-runner.js";
import { writeHeartbeat } from "../../contract/control-and-heartbeat.js";
import { storageOf } from "../../contract/agent-storage.js";
import { WorkflowRunner } from "../workflows/workflow-runner.js";

// How often the agent's process writes its heartbeat.
const heartbeatMs = 10_000;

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
		this.loops = {
			router: new EventRouter(agentRoot),
			pi: new PiRunner(agentRoot, runner.maxThreads, runner.stallSeconds * 1000),
			workflows: new WorkflowRunner(agentRoot),
		};
	}

	/** Runs the loops; returns when `stop` was called and each has ended. Throws when one crashes. */
	async run(): Promise<void> {
		this.beat();
		const timer = setInterval(() => this.beat(), heartbeatMs);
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

	// The heartbeat says the agent's process works: a hung one writes none. The coordinator reads it.
	private beat(): void {
		writeHeartbeat(storageOf(this.agentRoot));
	}
}
