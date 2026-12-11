// `agentx serve`: runs every agent of the project and the coordinator's services until it is stopped, and serves their health and the services over HTTP.

import { parseArgs } from "node:util";
import { hasModelLogin, modelProvider, templateProvider } from "../model-login.js";
import { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { projectModels } from "../../coordinator-runtime/models/project-models.js";
import { projectAgentX } from "../project.js";
import { defaultPorts, projectPorts } from "../../coordinator-runtime/project/ports.js";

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
	// The services say why they are off; nothing else says an agent cannot reach its model until it runs. A project starts without a login, as an
	// admin signs it in from the web app. One at a time, and once a provider, as they share the project's login.
	const models = projectModels(coordinator.agentX);
	const checked = new Map<string | undefined, boolean>();
	for (const { agent, root } of coordinator.agents) {
		const provider = modelProvider(root, models);
		if (!checked.has(provider)) checked.set(provider, await hasModelLogin(root, provider));
		if (!checked.get(provider)) {
			console.error(`Agent "${agent}" has no ${provider ?? "model"} login, so it cannot think until the project signs in: in the web app's Settings › Models, or with agentx login ${provider ?? templateProvider()}.`);
		}
	}
	return { address, stopped };
}

/**
 * Runs `agentx serve [--port <port>]`: the coordinator of the project whose root, agentx/ or agentx/agents/ is `cwd`, until it is stopped, at `--port`,
 * else at the agents' port in agentx.json.
 */
export async function serve(cwd: string, args: string[]): Promise<void> {
	const { values } = parseArgs({ args, options: { port: { type: "string" } } });
	const flag = values.port === undefined ? undefined : Number(values.port);
	if (flag !== undefined && !(Number.isInteger(flag) && flag >= 0 && flag <= 65535)) throw new Error(`usage: agentx serve [--port <port>], the port of its API (default: ports.agents in agentx.json, else ${defaultPorts.agents}; 0 for any free one)`);
	const agentX = projectAgentX(cwd);
	const port = flag ?? projectPorts(agentX).agents;
	const coordinator = new Coordinator(agentX);
	const { stopped } = await runCoordinator(coordinator, port);
	await stopped;
}
