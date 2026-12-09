// `agentx dev`: runs a project on a laptop. It logs in each agent that lacks a model login, runs the project's deploy/check.sh, opens an ngrok tunnel, through a proxy that
// sends /agentx/* to the agents and the rest to the web app, as Caddy does on a server, and runs the agents, as agentx serve does, and the web app, with next dev. Ctrl-C stops it at once.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { databaseUrl } from "../../coordinator-runtime/project/config-values.js";
import { agentxPath, publicUrlVariable, webDatabaseVariable } from "../../coordinator-runtime/project/project-config.js";
import { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { projectAgentX } from "../project.js";
import { askSetup } from "../deploy/ask-setup.js";
import { runProjectScript } from "../deploy/project-scripts.js";
import { projectPorts } from "../../coordinator-runtime/project/ports.js";
import { startProxy } from "../deploy/proxy.js";
import { openTunnel } from "../deploy/tunnel.js";
import { nextCli } from "../deploy/server-files.js";
import { runCoordinator } from "./serve.js";

/** Runs the project whose root, agentx/ or agentx/agents/ is `cwd` until it is stopped. */
export async function dev(cwd: string): Promise<void> {
	const agentX = projectAgentX(cwd);
	const root = dirname(agentX);
	const ports = projectPorts(agentX);
	const children: ChildProcess[] = [];
	// However this process ends, the tunnel and the web app end with it.
	process.on("exit", () => {
		for (const child of children) child.kill();
	});

	const tunnel = await openTunnel(await startProxy(ports));
	if (typeof tunnel === "string") console.error(`No tunnel, so outside services cannot reach the agents, nor people the web app, and the services that need an address are off. ${tunnel}`);
	else children.push(tunnel.ngrok);
	// The tunnel's address is the project's for this run, in the agents' processes too, as the web app's and agentx serve's; publicUrl in agentx.json is the server's.
	process.env[publicUrlVariable] = typeof tunnel === "string" ? "" : tunnel.url;

	const coordinator = new Coordinator(agentX);
	await askSetup(agentX, coordinator);
	runProjectScript(root, "check");

	const { address, stopped } = await runCoordinator(coordinator, ports.agents);
	if (typeof tunnel !== "string") console.log(`Tunnel: ${tunnel.url}, the web app, and ${tunnel.url}${agentxPath} -> ${address}. Telegram's bots, if any, now send here: use bots of their own on this machine, never the server's.`);

	const next = nextCli(root);
	// On 127.0.0.1 only, as next start: next dev's default, every address, would open the app to the network. Of agentx/.env, the web app
	// gets the database alone; an empty one is the SQLite file.
	const env = { ...process.env, [webDatabaseVariable]: databaseUrl(agentX) ?? "" };
	if (existsSync(next)) children.push(spawn(next, ["dev", "--port", String(ports.web), "--hostname", "127.0.0.1"], { cwd: join(root, "web"), env, stdio: "inherit" }));
	else console.error("web/ is not installed, so the web app does not run: run pnpm install in the project's root.");
	await stopped;
	for (const child of children) child.kill();
}
