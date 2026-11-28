// The environment of an agent's processes. Pi, the router and the workflows all run with it, so they see the same keys, the same `agentx` and the same
// time zone.

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { storageOf } from "./storage.js";

// The commands of agentx's own dependencies, where pnpm links them: `agent-browser`, the browser agentx pins.
const pinnedCommands = fileURLToPath(new URL("../../node_modules/.bin", import.meta.url));

/**
 * The environment of the agent's processes: Pi, its router and its workflows. Its agent directory is the project's agentx/.pi (agentx/agents/<name> -> agentx/.pi):
 * one login and one Pi state for all agents of the project. It starts from this process's own environment, which the coordinator gave the agent;
 * no agent reads an env file. The project's commands and agentx's come first on the PATH, so `agentx` and `agent-browser` are the ones it pins.
 * `AGENTX_AGENT` names the agent, so that the commands for people refuse inside one. `TZ` comes with the
 * process's own environment: the coordinator sets it to the project's time zone.
 * The `AGENT_BROWSER_` variables make `agent-browser` the agent's own browser: one Chrome profile, in its storage, so a sign-in lasts.
 */
export function agentEnv(agentRoot: string): NodeJS.ProcessEnv {
	const agentX = join(agentRoot, "..", "..");
	const browser = join(storageOf(agentRoot), "workspace", "browser");
	return {
		...process.env,
		PATH: [join(agentX, "node_modules", ".bin"), pinnedCommands, process.env.PATH].filter(Boolean).join(delimiter),
		PI_CODING_AGENT_DIR: join(agentX, ".pi"),
		AGENTX_AGENT: basename(agentRoot),
		// agent-browser keeps its sockets in ~/.agent-browser/namespaces/<namespace>/, as a socket path in storage/ would be too long: one per agent,
		// so two agents, also of two projects, never share a browser.
		AGENT_BROWSER_NAMESPACE: `agentx-${createHash("sha256").update(realpathSync(agentRoot)).digest("hex").slice(0, 12)}`,
		AGENT_BROWSER_SESSION: "default",
		AGENT_BROWSER_PROFILE: join(browser, "profile"),
		AGENT_BROWSER_DOWNLOAD_PATH: join(browser, "downloads"),
		AGENT_BROWSER_SCREENSHOT_DIR: join(browser, "screenshots"),
	};
}
