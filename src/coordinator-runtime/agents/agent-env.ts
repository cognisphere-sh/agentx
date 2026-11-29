// The environment of an agent's processes, which the coordinator decides: a short list of its own variables, which the agent's process starts with,
// and the rest in the agent's storage/agent.json, which the agent's process sets on itself, so Pi, the router, the workflows and every command inherit it.

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { storageOf } from "../../contract/agent-config.js";

// The commands of agentx's own dependencies, where pnpm links them: `agent-browser`, the browser agentx pins.
const pinnedCommands = fileURLToPath(new URL("../../../node_modules/.bin", import.meta.url));

// The variables of the coordinator's environment an agent's process starts with: what a process needs to run, and nothing of the project's.
const base = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TZ|LANG|LC_\w+|(HTTPS?|ALL|NO)_PROXY)$/i;

/** The environment the coordinator starts an agent's process with: the few variables of its own that a process needs. */
export const baseEnv = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([name]) => base.test(name)));

/**
 * The variables of agent.json for the agent in `agentRoot`: `own`, the agent's `env` in agentx.json, then agentx's, which win. The project's commands and
 * agentx's come first on the PATH, so `agentx` and `agent-browser` are the pinned ones. Pi's agent directory is the project's agentx/.pi: one login
 * and one Pi state for all its agents. `AGENTX_AGENT` names the agent, so that the commands for people refuse inside one. The `AGENT_BROWSER_`
 * variables make `agent-browser` the agent's own browser: one Chrome profile, in its storage, so a sign-in lasts.
 */
export function agentEnv(agentRoot: string, own: Record<string, string> = {}): Record<string, string> {
	const agentX = join(agentRoot, "..", "..");
	const browser = join(storageOf(agentRoot), "workspace", "browser");
	return {
		...own,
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
