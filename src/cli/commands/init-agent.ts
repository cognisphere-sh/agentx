// `agentx init-agent <name>`: creates an agent in the project's agentx/agents/ directory and lists it in agentx/agentx.json, with its Telegram bot,
// whose token agentx/.env has a place for.

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { nameRule } from "../../agent-runtime/events/queue.js";
import { configFile, type ProjectConfig, projectConfig, saveProjectConfig } from "../../agent-runtime/project-config.js";
import { ensureStorage } from "../../agent-runtime/storage.js";
import { copyTemplate, writeJson } from "../copy-template.js";
import { projectAgentX } from "../agent-root.js";
import { addConfigVariables } from "../template-sync.js";

/** The value of the agent `agent`'s bot token in agentx.json: TELEGRAM_BOT_TOKEN_MY_AGENT for my-agent, as "$NAME". */
export const telegramToken = (agent: string) => `$TELEGRAM_BOT_TOKEN_${agent.toUpperCase().replaceAll("-", "_")}`;

/** Creates `agentx/agents/<name>` from templates/agent and lists it in agentx.json. `cwd` is the project root, its agentx/ or agentx/agents/. */
export function initAgent(name: string, cwd: string): void {
	// The name is a folder name, so it cannot point outside agents/.
	if (!nameRule.test(name)) throw new Error(`"${name}" is not an agent name. Use letters, digits and dashes.`);
	const agentX = projectAgentX(cwd);
	const root = join(agentX, "agents", name);
	copyTemplate("agent", root);
	// The agent's identity in Composio, under which its connected accounts are kept. Written once, so renaming the agent or the project keeps its accounts.
	// Shaped like an email address, which Composio suggests for user ids; no two agents of a Composio project may share one.
	const project = basename(dirname(agentX)).replace(/[^a-zA-Z0-9-]/g, "-");
	const settingsPath = join(root, ".pi", "settings.json");
	const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
	settings.agentx.composio = { userId: `${name}@${project}`, ...settings.agentx.composio };
	writeJson(settingsPath, settings);
	// Its state, in agentx/storage/<name>/, which storage/ links to; neither is checked in.
	ensureStorage(root);
	// Listed with an empty description, which the developer fills in: the agents that may send to it see it. An entry already there is kept.
	const config: ProjectConfig = existsSync(configFile(agentX)) ? projectConfig(agentX) : { agents: {} };
	config.agents[name] ??= { description: "" };
	// Its Telegram bot, by a token of its own that agentx/.env holds: it has none until the token is set and a chat is listed.
	const telegram = ((config.services ??= {}).telegram ??= {}) as { agents?: Record<string, unknown> };
	(telegram.agents ??= {})[name] ??= { botToken: telegramToken(name), chats: [] };
	saveProjectConfig(agentX, config);
	addConfigVariables(join(agentX, ".env"), config);
	console.log(`Created ${root}

Next:
  describe it in ${configFile(agentX)}, for the other agents
  set its values in ${join(agentX, ".env")}, such as its Telegram bot's token, or give them when agentx dev asks
  agentx dev    # runs it with the project's other agents and the web app
  agentx event deliver --agent ${name} "<text>"    # gives it an event`);
}
