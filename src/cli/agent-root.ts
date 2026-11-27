// Recognizes a project's agent-x/, so that a command does not act on some other folder.

import { basename, dirname, join } from "node:path";
import { pinsAgentx } from "./pinned-cli.js";

/** The `agent-x/` directory of the project whose root, `agent-x/` or `agent-x/agents/` is `cwd`. Throws otherwise. */
export function projectAgentX(cwd: string): string {
	const agentX = [join(cwd, "agent-x"), cwd, ...(basename(cwd) === "agents" ? [dirname(cwd)] : [])].find(pinsAgentx);
	if (!agentX) throw new Error(`${cwd} is not a project's root, its agent-x/ or its agent-x/agents/ directory. Run this in one of them.`);
	return agentX;
}
