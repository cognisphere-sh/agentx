// `agentx init-agent <name>`: creates an agent in the project's agentx/agents/ directory and lists it in agentx/agentx.json, with its Composio user id
// and its Telegram bot, which hears the developer's chat; agentx/.env has a place for the bot's token and the chat's id.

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

// The developer's Telegram chat, one for the whole project, which the agent's system prompt names.
const developerChat = "$TELEGRAM_DEVELOPER_CHAT_ID";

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
	// By its own key: a name such as constructor is a key of every object.
	if (!Object.hasOwn(config.agents, name)) config.agents[name] = { description: "", env: {}, promptVars: { webAppUrl: "$AGENTX_PUBLIC_URL", developerChat }, runner: { maxThreads: 4, stallSeconds: 600 } };
	const entry = config.agents[name];
	const blocks = (entry.services ??= {});
	// Its identity in Composio, under which its connected accounts are kept. Written once, so renaming the agent or the project keeps its accounts.
	// Shaped like an email address, which Composio suggests for user ids; no two agents of a Composio project may share one.
	const project = basename(dirname(agentX)).replace(/[^a-zA-Z0-9-]/g, "-");
	blocks.composio ??= { userId: `${name}@${project}`, triggers: true, session: { toolkits: { enable: toolkits } } };
	// Its Telegram bot, by a token of its own that agentx/.env holds, which hears the developer's chat: it has none until the token is set.
	blocks.telegram ??= { botToken: telegramToken(name), chats: [developerChat] };
	// Listed under "services", so that the services get the agent's blocks.
	const services = (config.services ??= {});
	services.composio ??= {};
	services.telegram ??= {};
	saveProjectConfig(agentX, config);
	for (const file of envFiles(agentX)) addConfigVariables(file, config);
	console.log(`Created ${root}

Next:
  describe it in ${configFile(agentX)}, for the other agents
  set its values in ${join(agentX, ".env")}, such as its Telegram bot's token and the developer's chat
  agentx dev    # runs it with the project's other agents and the web app`);
}
