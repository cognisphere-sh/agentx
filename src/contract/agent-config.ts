// agent.json, in an agent's storage: what the coordinator gives the agent at each start. The coordinator writes it before it starts the agent, and the
// agent's process reads no other config.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { storageOf } from "./agent-storage.js";

/** What the coordinator gives an agent. */
export interface AgentConfig {
	/** Where the agent reaches the coordinator. */
	url: string;
	/** The agent's own token for it, new at each start. */
	token: string;
	/** The agents it may send events to. */
	canSendTo: { name: string; description: string }[];
	/** The variables of its processes. */
	env: Record<string, string>;
	runner: RunnerLimits;
}

/** The limits of an agent's process. */
export interface RunnerLimits {
	/** Pi threads that run at once. */
	maxThreads: number;
	/** A Pi process that writes nothing this many seconds is stopped. */
	stallSeconds: number;
}

/** Writes `config` for the agent whose storage folder is `storage`, readable by its owner alone. */
export const writeAgentConfig = (storage: string, config: AgentConfig) => writeFileSync(join(storage, "agent.json"), JSON.stringify(config), { mode: 0o600 });

/** What the coordinator gave the agent in `agentRoot`. Throws when it has written none. */
export const readAgentConfig = (agentRoot: string) => JSON.parse(readFileSync(join(storageOf(agentRoot), "agent.json"), "utf8")) as AgentConfig;
