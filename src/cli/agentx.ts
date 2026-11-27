#!/usr/bin/env node
// `agentx` command line, a developer's: creates and upgrades projects and agents, runs a project's agents, on a laptop or a server, logs the project in
// to a model, removes a thread of an agent, and gives an agent events. No process of an agent or of the coordinator runs it.

import { dev } from "./commands/dev.js";
import { deliver } from "./commands/event.js";
import { initAgent } from "./commands/init-agent.js";
import { initProject } from "./commands/init-project.js";
import { login } from "./commands/login.js";
import { removeAgent } from "./commands/remove-agent.js";
import { removeThread } from "./commands/remove-thread.js";
import { serve } from "./commands/serve.js";
import { server } from "./commands/server.js";
import { upgradeAgent } from "./commands/upgrade-agent.js";
import { upgradeProject } from "./commands/upgrade-project.js";
import { pinnedCli, runCli } from "./pinned-cli.js";

const usage = `usage:
  agentx init-project [name]   create a project with web/ (Next.js) and agent-x/, in ./<name> or the current directory

in a project's root, agent-x/ or agent-x/agents/:
  agentx init-agent <name>     create agent-x/agents/<name>
  agentx remove-agent <name> [--yes]
                               delete an agent: its folder, its state in agent-x/storage/ and its entry in agentx.json; asks first, unless --yes
  agentx upgrade-project       move agent-x to the latest agentx, then add the settings and keys of its templates that the project and its agents lack
  agentx upgrade-agent <name>  add the settings and keys the agent lacks, and move its Pi packages to the versions the template pins
  agentx serve [--host <host>] [--port <port>]
                               run every agent of the project until stopped, and deliver events between them
  agentx dev                   run the project on this machine: ask for the logins and keys it lacks, open an ngrok tunnel to the agents,
                               and run the agents and the web app (next dev) until stopped
  agentx login [<provider>] [--api-key] [--no-browser]
                               log the project in to a model provider, or to each one its agents name; every agent uses the login
  agentx server setup|start|restart|stop|status|logs
                               on the project's Ubuntu server: set it up with HTTPS, and run the agents and the web app as systemd services
  agentx event deliver --agent <name> [--thread-id <id>] [--meta <name>=<value> ...] [--file <path> ...] <content>
                               give an agent an event; without a thread, the agent's router picks one
  agentx remove-thread <thread-id> --agent <name> [--yes]
                               delete a thread of an agent: its sessions and its episodes in the agent's memory; asks first, unless --yes
`;

const [command, name] = process.argv.slice(2);
const args = process.argv.slice(3);
const cwd = process.cwd();

try {
	// The command is the developer's: an agent's own processes send and call through the coordinator, which holds them to their rights.
	if (process.env.AGENTX_AGENT !== undefined) throw new Error("agentx is for people, not an agent's processes.");
	// Inside a project, the version it pins does the work, whichever `agentx` was started (a global install, a copy fetched from the registry).
	// init-project creates a new project, so it runs from this copy.
	const pinned = command === "init-project" ? undefined : pinnedCli(cwd);
	if (pinned) process.exit(await runCli(pinned, process.argv.slice(2)));
	if (command === "init-project") initProject(name ?? ".", cwd);
	else if (command === "init-agent" && name) initAgent(name, cwd);
	else if (command === "remove-agent") await removeAgent(cwd, args);
	else if (command === "upgrade-project" && args.length === 0) process.exit(await upgradeProject(cwd));
	else if (command === "upgrade-agent" && name && args.length === 1) upgradeAgent(name, cwd);
	else if (command === "serve") await serve(cwd, args);
	else if (command === "dev" && args.length === 0) await dev(cwd);
	else if (command === "server") await server(cwd, args);
	else if (command === "login") process.exit(login(cwd, args));
	else if (command === "event" && name === "deliver") deliver(cwd, args.slice(1));
	else if (command === "remove-thread") await removeThread(cwd, args);
	else throw new Error(usage);
} catch (error) {
	console.error((error as Error).message);
	process.exit(1);
}
