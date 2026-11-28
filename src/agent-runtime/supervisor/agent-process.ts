// The process the coordinator starts for one agent, in the agent's directory: it runs the agent until it is stopped, routing its events and running
// its Pi threads and its workflows. The first SIGINT or SIGTERM lets running work finish; the second stops it.

import { basename } from "node:path";
import { agentConfig } from "../coordinator-call.js";
import { AgentSupervisor } from "./agent-supervisor.js";
import { runnerSettings } from "./runner-settings.js";
import { onStopSignals } from "./stop-signals.js";

try {
	const agentRoot = process.cwd();
	// The variables the coordinator gave the agent, which every process it starts inherits: Pi, its router, its workflows and their commands.
	Object.assign(process.env, agentConfig(agentRoot).env);
	const settings = runnerSettings(agentRoot);
	const supervisor = new AgentSupervisor(agentRoot, settings);
	console.log(`Running agent "${basename(agentRoot)}", up to ${settings.maxThreads} Pi threads at once.`);
	onStopSignals((force) => supervisor.stop(force));
	// The IPC channel closes when the coordinator is gone, even killed, and the agent ends with it at once. Its Pi processes end as their input closes,
	// and its router and workflow processes as their own channels close.
	const lifeline = () => process.exit(1);
	process.once("disconnect", lifeline);
	await supervisor.run();
	// An open channel would keep this process running.
	process.off("disconnect", lifeline);
	process.disconnect?.();
} catch (error) {
	console.error((error as Error).message);
	process.exit(1);
}
