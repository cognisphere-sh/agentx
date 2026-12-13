// Writes an agent's agent.json into its storage, which the agent's process reads at each start (contract/agent-config.ts): where and with which
// token it calls the coordinator, the agents it may send to, the limits of its process, the values for its system prompt, the project's models, and
// its environment, which the agent's process sets on itself, so Pi, the router, the workflows and every command inherit it.

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AgentConfig, agentConfigFile, type ProjectModels, type RunnerLimits, storageOf } from "../../contract/agent-config.js";
import { isObject, resolved } from "../project/config-values.js";
import { writePrivate } from "../project/private-file.js";
import { type AgentEntry, agentXOf, canSendTo, configFile } from "../project/project-config.js";
import type { ServiceAgent } from "./agent.js";

// The commands of agentx's own dependencies, where pnpm links them: `agent-browser`, the browser agentx pins.
const pinnedCommands = fileURLToPath(new URL("../../../node_modules/.bin", import.meta.url));

/**
 * The agent.json of `agent`: the coordinator's address `url`, the agent's own `token`, from `entry`, the agent's in agentx.json, its `env` and
 * `promptVars`, with the "$NAME" values in `values`, and its `runner` limits, and the project's `models`.
 */
export function agentConfig(agent: ServiceAgent, url: string, token: string, entry: AgentEntry | undefined, values: Record<string, string>, models: ProjectModels | undefined): AgentConfig {
	// Where and with which token its commands call an outside API through the proxy service, as curl does.
	const env = { ...agentEnv(agent.root, resolved(entry?.env ?? {}, values) as Record<string, string>), AGENTX_PROXY: `${url}/services/proxy/call`, AGENTX_TOKEN: token };
	return { url, token, canSendTo: canSendTo(agent.root), env, promptVars: promptVars(agent, entry, values), runner: runnerLimits(agent, entry), models };
}

/** Writes `config` as the agent.json of `agent`, readable by the coordinator's user alone. */
export function writeAgentConfig(agent: ServiceAgent, config: AgentConfig): void {
	// Written beside and moved over, as the agent reads it while it runs, for its models.
	writePrivate(join(agent.storage, agentConfigFile), config);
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

// The values for the end of the agent's system prompt: its `promptVars` in agentx.json, each a string or a number, as text, or a "$NAME" with
// its value in `values`, and left out when it is empty. A name that is no variable name, or a value of another type, is reported and left out.
function promptVars(agent: ServiceAgent, entry: AgentEntry | undefined, values: Record<string, string>): Record<string, string> {
	const given = entry?.promptVars ?? {};
	const at = `${configFile(agentXOf(agent.root))}: agents.${agent.name}.promptVars`;
	if (!isObject(given)) {
		console.error(`${at} must be an object of names and values; it is left out.`);
		return {};
	}
	const vars: [string, string][] = [];
	for (const [name, value] of Object.entries(given)) {
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !(typeof value === "string" || (typeof value === "number" && Number.isFinite(value)))) {
			console.error(`${at}[${JSON.stringify(name)}] is left out: a name is letters, digits and "_", not starting with a digit, and a value is a string, a number or a "$NAME".`);
			continue;
		}
		// An empty value is none, whether written so or a "$NAME" with no value.
		const text = String(resolved(value, values) ?? "");
		if (text.trim() !== "") vars.push([name, text]);
	}
	// Made from a list, so a name such as `__proto__` is a value like any other.
	return Object.fromEntries(vars);
}
