// Writes an agent's agent.json into its storage, which the agent's process reads at each start (contract/agent-config.ts): where and with which
// token it calls the coordinator, the agents it may send to, its environment (agent-env.ts) and the limits of its process.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentConfig, agentConfigFile, type RunnerLimits } from "../../contract/agent-config.js";
import { resolved } from "../project/config-values.js";
import { type AgentEntry, agentXOf, canSendTo, configFile } from "../project/project-config.js";
import type { ServiceAgent } from "./agent.js";
import { agentEnv } from "./agent-env.js";

/**
 * Writes the agent.json of `agent`, readable by the coordinator's user alone: the coordinator's address `url`, the agent's own `token`, and from
 * `entry`, the agent's in agentx.json, its `env`, with the "$NAME" values in `values`, and its `runner` limits.
 */
export function writeAgentConfig(agent: ServiceAgent, url: string, token: string, entry: AgentEntry | undefined, values: Record<string, string>): void {
	const env = agentEnv(agent.root, resolved(entry?.env ?? {}, values) as Record<string, string>);
	const config: AgentConfig = { url, token, canSendTo: canSendTo(agent.root), env, runner: runnerLimits(agent, entry) };
	writeFileSync(join(agent.storage, agentConfigFile), JSON.stringify(config), { mode: 0o600 });
}

// The limits of the agent's process: its `runner` in agentx.json over the defaults, key by key. A value that is not a number above 0 is
// reported, and the default used.
function runnerLimits(agent: ServiceAgent, entry: AgentEntry | undefined): RunnerLimits {
	const limits: RunnerLimits = { maxThreads: 4, stallSeconds: 600 };
	for (const key of Object.keys(limits) as (keyof RunnerLimits)[]) {
		const given = entry?.runner?.[key];
		if (given === undefined) continue;
		if (typeof given === "number" && given > 0) limits[key] = given;
		else console.error(`${configFile(agentXOf(agent.root))}: agents.${agent.name}.runner.${key} must be a number above 0; ${limits[key]} is used.`);
	}
	return limits;
}
