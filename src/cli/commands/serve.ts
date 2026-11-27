// `agentx serve`: runs every agent of the project and the coordinator's services until it is stopped, and serves their health and the services over HTTP.

import { parseArgs } from "node:util";
import { hasModelLogin, modelProvider } from "../../agent-runtime/pi/model-login.js";
import { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { projectAgentX } from "../project.js";
import { agentsPort } from "../deploy/server-files.js";
import { onStopSignals } from "../../agent-runtime/supervisor/stop-signals.js";

/**
 * Starts `coordinator` at `port` and says what runs; `stopped` resolves once it has stopped. The first SIGINT or SIGTERM lets running work
 * finish; the second stops it.
 */
export async function runCoordinator(coordinator: Coordinator, port: number): Promise<{ address: string; stopped: Promise<void> }> {
	const stopped = new Promise<void>((resolve) => onStopSignals((force) => coordinator.stop(force).then(resolve)));
	const address = await coordinator.start(port);
	const names = coordinator.agents.map((agent) => agent.agent);
	console.log(`Agents ${names.length === 0 ? "none" : names.join(", ")} on ${address} with services ${coordinator.servicesOn().join(", ")}. Ctrl-C lets running work finish; a second Ctrl-C stops it.`);
	return { address, stopped };
}

/** Runs `agentx serve [--port <port>]`: the coordinator of the project whose root, agentx/ or agentx/agents/ is `cwd`, until it is stopped. */
export async function serve(cwd: string, args: string[]): Promise<void> {
	const { values } = parseArgs({ args, options: { port: { type: "string", default: String(agentsPort) } } });
	const port = Number(values.port);
	if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`usage: agentx serve [--port <port>], the port of its API (default: ${agentsPort}; 0 for any free one)`);
	const coordinator = new Coordinator(projectAgentX(cwd));
	const { stopped } = await runCoordinator(coordinator, port);
	// The services say why they are off; nothing else says an agent cannot reach its model until it runs. One at a time: they share the project's login.
	for (const { agent, root } of coordinator.agents) {
		const provider = modelProvider(root);
		if (provider !== undefined && !(await hasModelLogin(root, provider))) console.error(`Agent "${agent}" has no ${provider} login, so it cannot think: log in with agentx login ${provider}.`);
	}
	await stopped;
}
