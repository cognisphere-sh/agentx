// AgentHost: what runs an agent for the coordinator. Here a process on this machine; a sandbox will be another host with the same three parts.
// A host only starts an agent, ends it hard, and says when it ended. Everything else between the coordinator and an agent is in the agent's
// storage (agent.json, the inbox, control.json, the heartbeat) and in the agent's calls to the services, so it is the same on every host.

import { spawn } from "node:child_process";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { baseEnv } from "./agent-env.js";

/** An agent a host runs. */
export interface HostedAgent {
	/** What the host calls it, for `/agents`: a process id here. */
	id: number | null;
	/** Ends it hard, with all it started, as for one that is hung. */
	kill(): void;
}

/** Runs agents. */
export interface AgentHost {
	/** Starts the agent in `root`; `onExit` hears how it ended, in a few words. */
	start(root: string, onExit: (how: string) => void): HostedAgent;
}

// The agent runtime's own entry, run with this Node, so the agent runs the same agentx as the coordinator, without the CLI.
const agentProcess = fileURLToPath(new URL("../../agent-runtime/supervisor/agent-process.js", import.meta.url));

/** A host that runs each agent as a process of this machine, in the agent's directory: `entry` with this Node. */
export const processHost = (entry = agentProcess): AgentHost => ({
	start(root, onExit) {
		const name = basename(root);
		// A process group of its own, so a terminal's Ctrl-C reaches only the coordinator, which decides what it means, and a kill takes what it started too.
		// Nothing of the coordinator's environment but what a process needs: the rest of the agent's variables are in its agent.json.
		const child = spawn(process.execPath, [entry], { cwd: root, env: baseEnv(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
		createInterface({ input: child.stdout }).on("line", (line) => console.log(`${name}: ${line}`));
		createInterface({ input: child.stderr }).on("line", (line) => console.error(`${name}: ${line}`));
		child.once("error", (error) => console.error(`${name}: could not start: ${error.message}`));
		child.once("exit", (code, signal) => onExit(signal === null ? `exited with code ${code}` : `stopped by ${signal}`));
		return {
			id: child.pid ?? null,
			kill() {
				try {
					if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
				} catch {
					// It has just ended.
				}
			},
		};
	},
});
