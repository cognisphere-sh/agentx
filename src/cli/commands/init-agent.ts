// `agentx init-agent <name>`: creates an agent in the project's agentx/agents/ directory and lists it in agentx/agentx.json, with its Composio user id
// and its Telegram bot, whose token agentx/.env has a place for.

import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { nameRule } from "../../contract/event-and-inbox.js";
import { configFile, isWebName, type ProjectConfig, projectConfig, saveProjectConfig, webStorage } from "../../coordinator-runtime/project/project-config.js";
import { ensureStorage } from "../../coordinator-runtime/agents/central-storage.js";
import { projectAgentX } from "../project.js";
import { addConfigVariables, copyTemplate, envFiles } from "../templates.js";

// The toolkits a new agent may use in Composio, which its developer edits in its entry; "*" enables every toolkit.
const toolkits = ["gmail", "googlecalendar", "googledrive", "googlesheets", "googledocs", "supabase", "hubspot"];

// The value of the agent `agent`'s bot token in agentx.json: TELEGRAM_BOT_TOKEN_MY_AGENT for my-agent, as "$NAME".
const telegramToken = (agent: string) => `$TELEGRAM_BOT_TOKEN_${agent.toUpperCase().replaceAll("-", "_")}`;

/** Runs `agentx init-agent <name>`: creates `agentx/agents/<name>` from templates/agent and lists it in agentx.json. `cwd` is the project root, its agentx/ or agentx/agents/. */
export function initAgent(cwd: string, [name = ""]: string[]): void {
	// The name is a folder name, so it cannot point outside agents/.
	if (!nameRule.test(name)) throw new Error(`"${name}" is not an agent name. Use letters, digits and dashes.`);
	if (isWebName(name)) throw new Error(`"${name}" is not an agent name: agentx/storage/${webStorage}/ is the web app's storage, with its database. Choose another name.`);
	const agentX = projectAgentX(cwd);
	const root = join(agentX, "agents", name);
	copyTemplate("agent", root);
	// Its state, in agentx/storage/<name>/, which storage/ links to; neither is checked in.
	ensureStorage(root);
	// Listed with an empty description, which the developer fills in: the agents that may send to it see it. An entry already there is kept.
	const config: ProjectConfig = existsSync(configFile(agentX)) ? projectConfig(agentX) : { agents: {} };
	config.agents[name] ??= { description: "", env: {}, runner: { maxThreads: 4, stallSeconds: 600 } };
	const services = (config.services ??= {}) as Record<string, { agents?: Record<string, unknown> }>;
	// Its identity in Composio, under which its connected accounts are kept. Written once, so renaming the agent or the project keeps its accounts.
	// Shaped like an email address, which Composio suggests for user ids; no two agents of a Composio project may share one.
	const project = basename(dirname(agentX)).replace(/[^a-zA-Z0-9-]/g, "-");
	((services.composio ??= {}).agents ??= {})[name] ??= { userId: `${name}@${project}`, triggers: true, session: { toolkits: { enable: toolkits } } };
	// Its Telegram bot, by a token of its own that agentx/.env holds: it has none until the token is set and a chat is listed.
	((services.telegram ??= {}).agents ??= {})[name] ??= { botToken: telegramToken(name), chats: [] };
	saveProjectConfig(agentX, config);
	for (const file of envFiles(agentX)) addConfigVariables(file, config);
	console.log(`Created ${root}

Next:
  describe it in ${configFile(agentX)}, for the other agents
  set its values in ${join(agentX, ".env")}, such as its Telegram bot's token
  agentx dev    # runs it with the project's other agents and the web app`);
}
