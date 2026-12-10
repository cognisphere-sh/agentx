// The agent's workflows, .pi/knowledge/workflows/workflows.json, which its developer and the agent both edit: read by the agent's workflow runner and
// router, and by the coordinator's webhooks service for how long a webhook that answers with its workflow waits. Read again each time it is needed,
// so an edit applies at once, apart from the runs of a thread the runner holds already.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isThreadId, nameRule } from "./event-and-inbox.js";

/** The most runs of one workflow at once, as the workflow runner runs at most 4 runs in all. */
export const maxParallel = 4;

/** One workflow, checked. */
export interface WorkflowDefinition {
	name: string;
	description: string;
	/** The script's absolute path. */
	script: string;
	timeoutSeconds: number;
	/** The thread of the agent that looks after the workflow: it hears of a failed run and of a send that cannot be delivered, and gets the answers to its sends. */
	babysitterThread: string;
	/** How many of its events run at once, out of order when more than 1. */
	parallel: number;
}

// A problem is said once per process, not for every event.
const said = new Set<string>();
const warn = (text: string) => {
	if (said.has(text)) return;
	said.add(text);
	console.error(text);
};

/** The workflows of the agent in `agentRoot`, by name. Broken entries are left out, and said once on the error output. */
export function loadWorkflows(agentRoot: string): Map<string, WorkflowDefinition> {
	const all = new Map<string, WorkflowDefinition>();
	const file = join(agentRoot, ".pi", "knowledge", "workflows", "workflows.json");
	if (!existsSync(file)) return all;
	let entries: unknown;
	try {
		entries = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		warn(`${file}: ${(error as Error).message}. Its workflows are skipped.`);
		return all;
	}
	for (const [name, entry] of Object.entries(entries ?? {})) {
		const checked = check(file, name, entry);
		if (typeof checked === "string") warn(`${file}: workflow "${name}" is skipped: ${checked}`);
		else all.set(name, checked);
	}
	return all;
}

// The entry as a workflow, or what is wrong with it.
function check(file: string, name: string, entry: unknown): WorkflowDefinition | string {
	if (!nameRule.test(name)) return "a name has only letters, digits and dashes.";
	const { description, script, timeoutSeconds = 600, babysitterThread = "main", parallel = 1 } = (entry ?? {}) as Record<string, unknown>;
	if (typeof description !== "string" || description.trim() === "") return "it needs a description.";
	if (typeof script !== "string" || !script.endsWith(".ts")) return "it needs a script, a .ts file, by its path from the folder of its workflows.json.";
	const path = resolve(dirname(file), script);
	if (!existsSync(path)) return `its script ${path} does not exist.`;
	if (typeof timeoutSeconds !== "number" || !(timeoutSeconds > 0)) return "timeoutSeconds must be a number of seconds above 0.";
	if (!isThreadId(babysitterThread)) return 'babysitterThread must be a thread of this agent, such as "main".';
	if (typeof parallel !== "number" || !Number.isInteger(parallel) || parallel < 1 || parallel > maxParallel) return `parallel must be a whole number from 1 to ${maxParallel}.`;
	return { name, description, script: path, timeoutSeconds, babysitterThread, parallel };
}
