#!/usr/bin/env node
// `agentx` command line, a developer's: creates projects and agents, upgrades a project, runs its agents, on a laptop or a server, logs the project in
// to a model, and removes a thread of an agent. No process of an agent or of the coordinator runs it.

import { dev } from "./commands/dev.js";
import { initAgent } from "./commands/init-agent.js";
import { initProject } from "./commands/init-project.js";
import { login } from "./commands/login.js";
import { removeThread } from "./commands/remove-thread.js";
import { serve } from "./commands/serve.js";
import { server } from "./commands/server.js";
import { upgradeProject } from "./commands/upgrade-project.js";
import { pinnedCli, runCli } from "./project.js";
import { harnessVersion } from "./templates.js";

const usage = `usage:
  agentx --version, -v         print the version of agentx: inside a project, the one the project pins, which runs its commands
  agentx init-project [name]   create a project with web/ (Next.js) and agentx/, in ./<name> or the current directory

in a project's root, agentx/ or agentx/agents/:
  agentx init-agent <name>     create agentx/agents/<name>
  agentx upgrade-project       move agentx to the latest agentx, then add the settings and keys of its templates that the project and its agents lack
  agentx serve [--port <port>] run every agent of the project until stopped, and deliver events between them
  agentx dev                   run the project on this machine: log in the agents that lack a model login, open an ngrok tunnel to the agents,
                               and run the agents and the web app (next dev) until stopped
  agentx login [<provider>] [--api-key] [--no-browser]
                               log the project in to a model provider, or to each one its agents name; every agent uses the login
  agentx server setup|start|stop|status|logs|backup|restore
                               on the project's Ubuntu server: set it up with HTTPS, run the agents and the web app as systemd services,
                               and back up agentx/storage to a bucket
  agentx remove-thread <thread-id> --agent <name> [--yes]
                               delete a thread of an agent: its sessions, and its episodes and its entry in the agent's memory; asks first, unless --yes
`;

// Each command takes the directory it runs in and its arguments, and may return its exit status.
const commands: Record<string, (cwd: string, args: string[]) => unknown> = {
	"init-project": initProject,
	"init-agent": initAgent,
	"upgrade-project": upgradeProject,
	serve,
	dev,
	server,
	login,
	"remove-thread": removeThread,
	"--version": () => console.log(harnessVersion()),
	"-v": () => console.log(harnessVersion()),
};

const [command = "", ...args] = process.argv.slice(2);
const cwd = process.cwd();

try {
	// The command is the developer's: an agent's own processes send and call through the coordinator, which holds them to their rights.
	if (process.env.AGENTX_AGENT !== undefined) throw new Error("agentx is for people, not an agent's processes.");
	// Inside a project, the version it pins does the work, whichever `agentx` was started (a global install, a copy fetched from the registry).
	// init-project creates a new project, so it runs from this copy.
	const pinned = command === "init-project" ? undefined : pinnedCli(cwd);
	if (pinned) process.exit(await runCli(pinned, [command, ...args]));
	if (!Object.hasOwn(commands, command)) throw new Error(usage);
	const status = await commands[command](cwd, args);
	if (typeof status === "number") process.exit(status);
} catch (error) {
	console.error((error as Error).message);
	process.exit(1);
}
