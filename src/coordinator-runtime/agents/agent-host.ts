// AgentHost: what runs an agent for the coordinator. Here a process on this machine; a sandbox will be another host with the same three parts.
// A host only starts an agent, ends it hard, and says when it ended. Everything else between the coordinator and an agent is in the agent's
// storage (agent.json, the inbox, control.json, the heartbeat) and in the agent's calls to the services, so it is the same on every host.

import { spawn } from "node:child_process";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

/** An agent a host runs. */
export interface HostedAgent {
	/** What the host calls it, for `/agents`: a process id here. */
	id: number | null;
	/** Ends it hard, as for one that is hung. What it started ends by itself, once it finds the agent gone. */
	kill(): void;
}

/** Runs agents. */
export interface AgentHost {
	/** Starts the agent in `root`; `onExit` hears how it ended, in a few words, also when it could not start. */
	start(root: string, onExit: (how: string) => void): HostedAgent;
}

// The agent runtime's own entry, run with this Node, so the agent runs the same agentx as the coordinator, without the CLI.
const agentProcess = fileURLToPath(new URL("../../agent-runtime/supervisor/agent-process.js", import.meta.url));

// The variables of the coordinator's environment an agent's process starts with: what a process needs to run on this machine, which only its
// host knows, and nothing of the project's. What agentx decides is in the agent's agent.json (agent-config.ts).
const base = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TZ|LANG|LC_\w+|(HTTPS?|ALL|NO)_PROXY)$/i;

/** A host that runs each agent as a process of this machine, in the agent's directory: `entry` with this Node. */
export const processHost = (entry = agentProcess): AgentHost => ({
	start(root, onExit) {
		const name = basename(root);
		const env = Object.fromEntries(Object.entries(process.env).filter(([variable]) => base.test(variable)));
		// A process group of its own, so a terminal's Ctrl-C reaches only the coordinator, which decides what it means.
		const child = spawn(process.execPath, [entry], { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
		createInterface({ input: child.stdout }).on("line", (line) => console.log(`${name}: ${line}`));
		createInterface({ input: child.stderr }).on("line", (line) => console.error(`${name}: ${line}`));
		// A process that could not be made has no id and never exits, so this is its end. Any other error, such as of a kill, ends nothing.
		child.once("error", (error) => (child.pid === undefined ? onExit(`could not start: ${error.message}`) : console.error(`${name}: ${error.message}`)));
		child.once("exit", (code, signal) => onExit(signal === null ? `exited with code ${code}` : `stopped by ${signal}`));
		// Never for one that has no id: a kill of a process that was not made would signal the coordinator's own group.
		return { id: child.pid ?? null, kill: () => void (child.pid !== undefined && child.kill("SIGKILL")) };
	},
});
