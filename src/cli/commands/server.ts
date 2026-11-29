// `agentx server setup|start|stop|status|logs`: runs a project on an Ubuntu server. Its two processes, the agents (agentx serve) and the web app
// (next start), run as systemd user services, so they start at boot, restart after a crash and log to the journal; Caddy brings HTTPS to them.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { publicUrl } from "../../coordinator-runtime/project/config-values.js";
import { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { projectAgentX } from "../project.js";
import { askSetup } from "../deploy/ask-setup.js";
import { runProjectScript } from "../deploy/project-scripts.js";
import { agentsUnit, nextCli, serverDomain, servesDomain, unitNames, webUnit } from "../deploy/server-files.js";
import { caddyConfig, setUpServer } from "../deploy/server-setup.js";
import { run } from "../deploy/system.js";

const usage = `usage, on the server, in the project's root, agentx/ or agentx/agents/:
  agentx server setup      set this Ubuntu server up: Caddy with HTTPS for publicUrl, Chrome, the model logins, then deploy/setup.sh
  agentx server start      build the web app, then start it and the agents, again when they run, and at every boot from now on
  agentx server stop [--force]
                           stop both, the agents once their running work is done, or now with --force, and keep them stopped
  agentx server status     whether each runs, with its latest log lines
  agentx server logs [journalctl options]
                           follow both logs, such as with --since today`;

/** Runs `agentx server <action> ...` for the project whose root, agentx/ or agentx/agents/ is `cwd`. */
export async function server(cwd: string, args: string[]): Promise<void> {
	const [action, ...rest] = args;
	const force = action === "stop" && rest.length === 1 && rest[0] === "--force";
	if (!["setup", "start", "stop", "status", "logs"].includes(action ?? "") || (action !== "logs" && rest.length > 0 && !force)) throw new Error(usage);
	if (process.platform !== "linux") throw new Error("agentx server runs on the project's Ubuntu server. On this machine, run the project with agentx dev.");
	if (process.getuid?.() === 0) throw new Error("Run agentx server as the user who runs the project, without sudo: it asks for the sudo password when it needs it.");
	const agentX = projectAgentX(cwd);
	const root = dirname(agentX);
	const { agents, web } = unitNames(root);
	if (action === "setup") await setUpServer(agentX);
	else if (action === "start") await start(agentX, agents, web);
	else if (action === "stop") {
		console.log(force ? "Stopping the web app and the agents now." : "Stopping the web app, and the agents once their running work is done (up to 10 minutes).");
		// agentx serve takes a SIGINT as a stop now, when it runs; the stop that follows is its SIGTERM, which then finds nothing left to finish.
		if (force) run("systemctl", ["--user", "kill", "--signal=SIGINT", "--kill-whom=main", agents], true);
		systemctl("disable", "--now", web, agents);
	} else if (action === "status") systemctl("status", "--no-pager", "--lines=20", web, agents);
	else run("journalctl", ["--user", `--unit=${web}`, `--unit=${agents}`, "--follow", "--lines=100", ...rest]);
}

// Builds the web app, writes the units `agents` and `web` when they changed, and starts both, again when they run.
async function start(agentX: string, agents: string, web: string): Promise<void> {
	const root = dirname(agentX);
	const domain = serverDomain(publicUrl(agentX));
	if (domain === undefined || !(existsSync(caddyConfig) && servesDomain(readFileSync(caddyConfig, "utf8"), domain))) {
		throw new Error("Caddy does not serve the project's publicUrl: set it to https://<domain>, in agentx/.env as the variable agentx.json's publicUrl names, then run agentx server setup.");
	}
	await askSetup(agentX, new Coordinator(agentX));
	runProjectScript(root, "check");
	if (!existsSync(nextCli(root))) throw new Error("web/ is not installed: run pnpm install in the project's root.");
	// Into web/.next, which the running app serves: its pages may fail until it starts again on the new build.
	if (spawnSync(nextCli(root), ["build"], { cwd: join(root, "web"), stdio: "inherit" }).status !== 0) throw new Error("The web app's build failed: nothing was started again.");
	const folder = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user");
	mkdirSync(folder, { recursive: true });
	let changed = false;
	for (const [name, text] of [
		[agents, agentsUnit(root, process.execPath)],
		[web, webUnit(root, process.execPath)],
	]) {
		const file = join(folder, `${name}.service`);
		if (existsSync(file) && readFileSync(file, "utf8") === text) continue;
		writeFileSync(file, text);
		changed = true;
	}
	if (changed) systemctl("daemon-reload");
	systemctl("enable", "--quiet", web, agents);
	systemctl("restart", web);
	console.log("Starting the agents, once their running work is done when they run (up to 10 minutes).");
	systemctl("restart", agents);
	systemctl("status", "--no-pager", "--lines=5", web, agents);
}

// Runs `systemctl --user` with `args`. `status` fails when a unit is not running, which it shows itself.
function systemctl(...args: string[]): void {
	run("systemctl", ["--user", ...args], args[0] === "status");
}
