// Writes an agent's agent.json into its storage, which the agent's process reads at each start (contract/agent-config.ts): where and with which
// token it calls the coordinator, the agents it may send to, the limits of its process, and its environment, which the agent's process sets on
// itself, so Pi, the router, the workflows and every command inherit it.

import { createHash } from "node:crypto";
import { chmodSync, realpathSync, writeFileSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AgentConfig, agentConfigFile, type RunnerLimits, storageOf } from "../../contract/agent-config.js";
import { resolved } from "../project/config-values.js";
import { type AgentEntry, agentXOf, canSendTo, configFile } from "../project/project-config.js";
import type { ServiceAgent } from "./agent.js";

// The commands of agentx's own dependencies, where pnpm links them: `agent-browser`, the browser agentx pins.
const pinnedCommands = fileURLToPath(new URL("../../../node_modules/.bin", import.meta.url));

/**
 * Writes the agent.json of `agent`, readable by the coordinator's user alone: the coordinator's address `url`, the agent's own `token`, and from
 * `entry`, the agent's in agentx.json, its `env`, with the "$NAME" values in `values`, and its `runner` limits.
 */
export function writeAgentConfig(agent: ServiceAgent, url: string, token: string, entry: AgentEntry | undefined, values: Record<string, string>): void {
	const env = agentEnv(agent.root, resolved(entry?.env ?? {}, values) as Record<string, string>);
	const config: AgentConfig = { url, token, canSendTo: canSendTo(agent.root), env, runner: runnerLimits(agent, entry) };
	const file = join(agent.storage, agentConfigFile);
	writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
	// A new file gets its mode as it is made; one that was there, as from a copy, gets it now.
	chmodSync(file, 0o600);
}

/**
 * The variables of agent.json for the agent in `agentRoot`: `own`, the agent's `env` in agentx.json, then agentx's, which win. The project's commands and
 * agentx's come first on the PATH, so `agentx` and `agent-browser` are the pinned ones. Pi's agent directory is the project's agentx/.pi: one login
 * and one Pi state for all its agents. `AGENTX_AGENT` names the agent, so that the commands for people refuse inside one. The `AGENT_BROWSER_`
 * variables make `agent-browser` the agent's own browser: one Chrome profile, in its storage, so a sign-in lasts.
 */
export function agentEnv(agentRoot: string, own: Record<string, string> = {}): Record<string, string> {
	const agentX = agentXOf(agentRoot);
	const browser = join(storageOf(agentRoot), "workspace", "browser");
	return {
		...own,
		PATH: [join(agentX, "node_modules", ".bin"), pinnedCommands, process.env.PATH].filter(Boolean).join(delimiter),
		PI_CODING_AGENT_DIR: join(agentX, ".pi"),
		AGENTX_AGENT: basename(agentRoot),
		// agent-browser keeps its sockets in ~/.agent-browser/namespaces/<namespace>/, as a socket path in storage/ would be too long: one per agent,
		// so two agents, also of two projects, never share a browser.
		AGENT_BROWSER_NAMESPACE: `agentx-${createHash("sha256").update(realpathSync(agentRoot)).digest("hex").slice(0, 12)}`,
		AGENT_BROWSER_PROFILE: join(browser, "profile"),
		AGENT_BROWSER_DOWNLOAD_PATH: join(browser, "downloads"),
		AGENT_BROWSER_SCREENSHOT_DIR: join(browser, "screenshots"),
	};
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
