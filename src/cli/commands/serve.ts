// `agentx serve`: runs every agent of the project and the coordinator's services until it is stopped, and serves their health and the services over HTTP.

import { parseArgs } from "node:util";
import { hasModelLogin, modelProvider, templateProvider } from "../model-login.js";
import { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { projectAgentX } from "../project.js";
import { agentsPort } from "../deploy/server-files.js";

/**
 * Starts `coordinator` at `port` and says what runs; `stopped` resolves once it has stopped. A SIGTERM, as a service manager's stop, lets
 * running work finish; a SIGINT, as a terminal's Ctrl-C, stops it now.
 */
export async function runCoordinator(coordinator: Coordinator, port: number): Promise<{ address: string; stopped: Promise<void> }> {
	const stopped = new Promise<void>((resolve) => {
		process.on("SIGTERM", () => void coordinator.stop().then(resolve));
		process.on("SIGINT", () => void coordinator.stop(true).then(resolve));
	});
	const address = await coordinator.start(port);
	const names = coordinator.agents.map((agent) => agent.agent);
	console.log(`Agents ${names.length === 0 ? "none" : names.join(", ")} on ${address} with services ${coordinator.servicesOn().join(", ")}. Ctrl-C stops it.`);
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
		if (!(await hasModelLogin(root, provider))) console.error(`Agent "${agent}" has no ${provider ?? "model"} login, so it cannot think: log in with agentx login ${provider ?? templateProvider()}.`);
	}
	await stopped;
}
