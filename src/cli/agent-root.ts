// Recognizes a project's agentx/, so that a command does not act on some other folder.

import { basename, dirname, join } from "node:path";
import { pinsAgentx } from "./pinned-cli.js";

/** The `agentx/` directory of the project whose root, `agentx/` or `agentx/agents/` is `cwd`. Throws otherwise. */
export function projectAgentX(cwd: string): string {
	const agentX = [join(cwd, "agentx"), cwd, ...(basename(cwd) === "agents" ? [dirname(cwd)] : [])].find(pinsAgentx);
	// A project made before the folder had this name.
	const old = pinsAgentx(join(cwd, "agent-x")) ? " This project's agent-x/ is named agentx/ from this version of agentx on: rename it, with git mv agent-x agentx, and the paths that name it." : "";
	if (!agentX) throw new Error(`${cwd} is not a project's root, its agentx/ or its agentx/agents/ directory. Run this in one of them.${old}`);
	return agentX;
}
