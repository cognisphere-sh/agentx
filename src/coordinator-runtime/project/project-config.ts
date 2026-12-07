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
	/** The limits of its process, which depend on its tools: Pi threads at once (4), and the seconds a Pi process may write nothing before it is stopped (600). */
	runner?: Partial<RunnerLimits>;
}

/** The project's agentx config. */
export interface ProjectConfig {
	agents: Record<string, AgentEntry>;
	/** Each coordinator service's config, by its name: agentx's services are always on, and one of the project's own is on when it is listed. */
	services?: Record<string, unknown>;
	/** Where the coordinator's API server is reached from outside, such as https://agents.example.com, for services that register webhooks; "$AGENTX_PUBLIC_URL" in a new project. */
	publicUrl?: string;
	/** The project's time zone, such as "Asia/Kolkata", which the coordinator and every agent run in; null or left out for the machine's. */
	timezone?: string | null;
	/** The token of the coordinator's private routes, "$AGENTX_API_TOKEN" in a new project. */
	apiToken?: string;
	/** Backups of agentx/storage/ on a server, which `agentx server` makes and the coordinator does not read: the bucket, its keys, how often and how many. */
	backup?: unknown;
	/** The ports of the agents and the web app on 127.0.0.1, which the CLI reads and the coordinator does not: `agentx serve` tells the coordinator its port. */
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

/** The variable that gives the project's public address for one run, over `publicUrl` in agentx.json: `agentx dev` sets it to its tunnel's address, or to nothing. */
export const publicUrlVariable = "AGENTX_PUBLIC_URL";

/** Writes `config` to the project's agentx.json. */
export const saveProjectConfig = (agentX: string, config: ProjectConfig) => writeFileSync(configFile(agentX), `${JSON.stringify(config, null, "\t")}\n`);

/** Whether `dir` is an agent's folder: it holds the agent's checked-in settings. */
const isAgentFolder = (dir: string) => existsSync(join(dir, ".pi", "settings.json"));

/** The names of the agent folders in agents/ of the project whose `agentx/` directory is `agentX`, listed in agentx.json or not, sorted. */
export function agentFolders(agentX: string): string[] {
	const dir = join(agentX, "agents");
	return existsSync(dir) ? readdirSync(dir).filter((name) => isAgentFolder(join(dir, name))).sort() : [];
}

/** The directory of the agent `name` of the project in `agentX`; undefined when the config does not list it or its folder is missing. Throws when the config cannot be read. */
export function agentIn(agentX: string, name: string): string | undefined {
	const dir = join(agentX, "agents", name);
	return nameRule.test(name) && Object.hasOwn(projectConfig(agentX).agents, name) && isAgentFolder(dir) ? dir : undefined;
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
