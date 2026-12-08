// agent.json, in an agent's storage: what the coordinator gives the agent, readable by its owner alone. The coordinator writes it when agentx serve starts, before it
// starts the agent (coordinator-runtime/agents/agent-config.ts), and the agent's process reads it (agent-runtime/utils/agent-config.ts) and no other config.

import { join } from "node:path";

/** The storage of the agent in `agentRoot`: `storage/` in its directory, which holds every file through which it and the coordinator talk. */
export const storageOf = (agentRoot: string) => join(agentRoot, "storage");

/** The file's name, in the agent's storage. */
export const agentConfigFile = "agent.json";

/** What the coordinator gives an agent. */
export interface AgentConfig {
	/** Where the agent reaches the coordinator. */
	url: string;
	/** The agent's own token for it, new at each start of agentx serve. */
	token: string;
	/** The agents it may send events to. */
	canSendTo: { name: string; description: string }[];
	/** The variables of its processes. */
	env: Record<string, string>;
	/** The values its developer set for its system prompt, after its notes, by name; none in an agent.json from an older coordinator. */
	promptVars?: Record<string, string>;
	runner: RunnerLimits;
}

/** The limits of an agent's process. */
export interface RunnerLimits {
	/** Pi threads that run at once. */
	maxThreads: number;
	/** A Pi process that writes nothing this many seconds is stopped. */
	stallSeconds: number;
}
