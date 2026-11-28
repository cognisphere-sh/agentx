// The process that runs one agent, in the agent's directory, until the coordinator tells it to stop: it routes the agent's events and runs its Pi threads
// and its workflows. Everything between it and the coordinator is in the agent's storage, so it runs the same in a sandbox: agent.json, what the
// coordinator gave it; control.json, whether to go on, finish the running work and stop, or stop now; and its own heartbeat.

import { basename } from "node:path";
import { readAgentConfig } from "../../contract/agent-config.js";
import { readControl } from "../../contract/control-and-heartbeat.js";
import { storageOf } from "../../contract/agent-storage.js";
import { AgentSupervisor } from "./agent-supervisor.js";

// How often the agent reads what the coordinator tells it.
const controlMs = 1000;

try {
	const agentRoot = process.cwd();
	// The variables the coordinator gave the agent, which every process it starts inherits: Pi, its router, its workflows and their commands.
	const { env, runner } = readAgentConfig(agentRoot);
	Object.assign(process.env, env);
	const supervisor = new AgentSupervisor(agentRoot, runner);
	console.log(`Running agent "${basename(agentRoot)}", up to ${runner.maxThreads} Pi threads at once.`);
	let told = "run";
	const watch = setInterval(() => {
		const state = readControl(storageOf(agentRoot));
		if (state === told || state === "run") return;
		told = state;
		// `drain`: no new work, and running work finishes. `stop`, also when the coordinator is gone: running work stops now.
		supervisor.stop(state === "stop");
	}, controlMs);
	await supervisor.run();
	clearInterval(watch);
} catch (error) {
	console.error((error as Error).message);
	process.exit(1);
}
