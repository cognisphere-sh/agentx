// The project's agentx config, `agentx/agentx.json`: its agents, each with what it does and the agents it may send events to.
// An agent is an agent of the project when it is listed there and has its folder in agents/. Read again each time, so an edit applies at once.
// The coordinator's and the CLI's: no agent reads it.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { nameRule } from "../../contract/event-and-inbox.js";
import { type RunnerLimits } from "../../contract/agent-config.js";

/** The project's `agentx/` directory, from the agent in `agentRoot`, which is agentx/agents/<name>. The coordinator's and the CLI's: an agent reaches nothing above its own directory. */
export const agentXOf = (agentRoot: string) => dirname(dirname(agentRoot));

/** An agent as the project's config lists it. */
export interface AgentEntry {
	/** What the agent does, in a line, for the agents that may send to it. */
	description?: string;
	/** The agents it may send events to; every other agent of the project when left out. */
	canSendTo?: string[];
	/** The variables of its processes, each a value or a "$NAME"; no secret, since the agent can read them. */
	env?: Record<string, string>;
	/** Values for its system prompt, after its notes, which may name them: each a string, a number or a "$NAME"; no secret, since the agent reads them. */
	promptVars?: Record<string, string | number>;
	/** The limits of its process, which depend on its tools: Pi threads at once (4), and the seconds a Pi process may write nothing before it is stopped (600). */
	runner?: Partial<RunnerLimits>;
	/** Its block for each service, by the service's name, which that service gets in the "agents" of its config; the proxy service's is by API. */
	services?: Record<string, unknown>;
}

/** The project's agentx config. */
export interface ProjectConfig {
	agents: Record<string, AgentEntry>;
	/** Each coordinator service's config, by its name, what is the project's: agentx's services are always on, and one of the project's own is on when it is listed. */
	services?: Record<string, unknown>;
	/** The web app's database, a postgres:// URL, which the db and pages services share; "$AGENTX_DATABASE_URL" in a new project, and none for the SQLite file. */
	database?: string;
	/** The project's address from outside, such as https://example.com: the web app, and agentx serve below `agentxPath`, for services that register webhooks; "$AGENTX_PUBLIC_URL" in a new project. */
	publicUrl?: string;
	/** The project's time zone, such as "Asia/Kolkata", which the coordinator and every agent run in; null or left out for the machine's. */
	timezone?: string | null;
	/** The models the project enables and the default an agent falls back to, which Settings › Models changes (models/project-models.ts); none for no limit. */
	models?: unknown;
	/** The token of the coordinator's private routes, "$AGENTX_API_TOKEN" in a new project. */
	apiToken?: string;
	/** Backups of agentx/storage/ on a server, which `agentx server` makes and the coordinator does not read: the bucket, its keys, how often and how many. */
	backup?: unknown;
	/** The ports of the agents and the web app on 127.0.0.1: `agentx serve` tells the coordinator its own, and the coordinator reads the web app's (ports.ts). */
	ports?: unknown;
}

/** The config file of the project whose `agentx/` directory is `agentX`. */
export const configFile = (agentX: string) => join(agentX, "agentx.json");

/** The config of the project whose `agentx/` directory is `agentX`. Throws when it cannot be read. */
export function projectConfig(agentX: string): ProjectConfig {
	const file = configFile(agentX);
	const config = JSON.parse(readFileSync(file, "utf8")) as Partial<ProjectConfig> | null;
	const agents = config?.agents;
	if (typeof agents !== "object" || agents === null || Array.isArray(agents)) throw new Error(`${file} has no "agents" object.`);
	return { ...config, agents };
}

/** Where agentx serve is below publicUrl, the web app having the rest: Caddy on a server and agentx dev's proxy send `/agentx/*` to it without this. */
export const agentxPath = "/agentx";

/** The variable that gives the project's public address for one run, over `publicUrl` in agentx.json: `agentx dev` sets it to its tunnel's address, or to nothing. */
export const publicUrlVariable = "AGENTX_PUBLIC_URL";

/** The variable the web app reads its database's URL from, which `agentx dev` and `agentx server` set to `database` in agentx.json. */
export const webDatabaseVariable = "AGENTX_DATABASE_URL";

/** Writes `config` to the project's agentx.json. */
export const saveProjectConfig = (agentX: string, config: ProjectConfig) => writeFileSync(configFile(agentX), `${JSON.stringify(config, null, "\t")}\n`);

/** The Postgres schema of the web app's tables, which its web/lib/db.ts makes: the db and pages services find them there. */
export const webSchema = "agentx";

/** The folder of agentx/storage/ that is the web app's, with its database: no agent may have its name, as its storage would be the same folder. */
export const webStorage = "web";

/** The web app's files, from agentx/storage/ in `storage`: its storage folder, its database, the files the bucket takes from it, the coordinator's address for it, and the project's web/page-templates/. */
export function webApp(storage: string): { dir: string; db: string; files: string; api: string; templates: string } {
	const dir = join(storage, webStorage);
	return { dir, db: join(dir, ".app.db"), files: join(dir, "files"), api: join(dir, ".api.json"), templates: join(storage, "..", "..", "web", "page-templates") };
}

/** Whether `name` is `web` in any case: a Mac's file system takes `Web` for `web`, so its storage would be the web app's too. */
export const isWebName = (name: string) => name.toLowerCase() === webStorage;

/** Whether `dir` is an agent's folder: it holds the agent's checked-in settings. */
const isAgentFolder = (dir: string) => existsSync(join(dir, ".pi", "settings.json"));

/** The names of the agent folders in agents/ of the project whose `agentx/` directory is `agentX`, listed in agentx.json or not, sorted. */
export function agentFolders(agentX: string): string[] {
	const dir = join(agentX, "agents");
	return existsSync(dir) ? readdirSync(dir).filter((name) => isAgentFolder(join(dir, name))).sort() : [];
}

/** The directory of the agent `name` of the project in `agentX`; undefined when the config does not list it, its folder is missing, or it is named `web` in any case. Throws when the config cannot be read. */
export function agentIn(agentX: string, name: string): string | undefined {
	const dir = join(agentX, "agents", name);
	return nameRule.test(name) && !isWebName(name) && Object.hasOwn(projectConfig(agentX).agents, name) && isAgentFolder(dir) ? dir : undefined;
}

/**
 * The agents of the project that the agent in `agentRoot` may send events to, by name and description.
 * Throws when the config cannot be read.
 */
export function canSendTo(agentRoot: string): { name: string; description: string }[] {
	const { agents } = projectConfig(agentXOf(agentRoot));
	const self = basename(agentRoot);
	const listed = agents[self]?.canSendTo;
	const names = Array.isArray(listed) ? listed.map(String) : Object.keys(agents);
	return [...new Set(names)]
		.filter((name) => name !== self && nameRule.test(name) && Object.hasOwn(agents, name))
		.sort()
		.map((name) => ({ name, description: typeof agents[name]?.description === "string" ? agents[name].description.trim() : "" }));
}
