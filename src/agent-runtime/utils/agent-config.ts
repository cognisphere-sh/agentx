// The agent's side of agent.json (contract/agent-config.ts): what the coordinator gave the agent when agentx serve started.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentConfig, agentConfigFile, storageOf } from "../../contract/agent-config.js";

/** What the coordinator gave the agent in `agentRoot`. Throws when it has written none. */
export const readAgentConfig = (agentRoot: string) => JSON.parse(readFileSync(join(storageOf(agentRoot), agentConfigFile), "utf8")) as AgentConfig;
