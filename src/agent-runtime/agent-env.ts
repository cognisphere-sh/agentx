// The environment of an agent's processes. Pi, the router and the workflows all run with it, so they see the same keys, the same `agentx` and the same
// time zone.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { storageOf } from "./storage.js";
import { agentTimeZone } from "./time-zone.js";

// The commands of agentx's own dependencies, where pnpm links them: `agent-browser`, the browser agentx pins.
const pinnedCommands = fileURLToPath(new URL("../../node_modules/.bin", import.meta.url));

/**
 * The environment of the agent's processes: Pi, its router and its workflows. Its agent directory is the project's agentx/.pi (agentx/agents/<name> -> agentx/.pi):
 * one login and one Pi state for all agents of the project. The agent's own gitignored .env adds its variables, none of them a secret; the project's
 * agentx/.env is the coordinator's, which no agent reads. A variable already in the environment wins, as a deployment sets it. The project's
 * commands and agentx's come first on the PATH, so `agentx` and `agent-browser` are the ones it pins.
 * `AGENTX_AGENT` names the agent, so that the commands for people refuse inside one. `TZ` is the agent's time
 * zone, when its settings name one, so that what its processes and the commands they run say of the time is in it.
 * The `AGENT_BROWSER_` variables make `agent-browser` the agent's own browser: one Chrome profile, in its storage, so a sign-in lasts.
 */
export function agentEnv(agentRoot: string): NodeJS.ProcessEnv {
	const agentX = join(agentRoot, "..", "..");
	const env = withEnvFile(agentEnvFile(agentRoot));
	const timeZone = agentTimeZone(agentRoot);
	const browser = join(storageOf(agentRoot), "workspace", "browser");
	return {
		...env,
		PATH: [join(agentX, "node_modules", ".bin"), pinnedCommands, env.PATH].filter(Boolean).join(delimiter),
		PI_CODING_AGENT_DIR: join(agentX, ".pi"),
		AGENTX_AGENT: basename(agentRoot),
		// agent-browser keeps its sockets in ~/.agent-browser/namespaces/<namespace>/, as a socket path in storage/ would be too long: one per agent,
		// so two agents, also of two projects, never share a browser.
		AGENT_BROWSER_NAMESPACE: `agentx-${createHash("sha256").update(realpathSync(agentRoot)).digest("hex").slice(0, 12)}`,
		AGENT_BROWSER_SESSION: "default",
		AGENT_BROWSER_PROFILE: join(browser, "profile"),
		AGENT_BROWSER_DOWNLOAD_PATH: join(browser, "downloads"),
		AGENT_BROWSER_SCREENSHOT_DIR: join(browser, "screenshots"),
		...(timeZone ? { TZ: timeZone } : {}),
	};
}

/** The agent's own env file, its keys: the only env file its processes read. */
export const agentEnvFile = (agentRoot: string) => join(agentRoot, ".env");

/** The variables the env file `file` sets, empty ones too; none when it is missing. */
export const readEnvFile = (file: string): NodeJS.Dict<string> => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {});

/** This process's environment, with the variables of the env file `file` that it does not set: a variable already in the environment wins, as a deployment sets it. */
export function withEnvFile(file: string): NodeJS.ProcessEnv {
	return { ...readEnvFile(file), ...process.env };
}
