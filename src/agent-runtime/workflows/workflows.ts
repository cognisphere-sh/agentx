// The agent's workflows: the contract of a workflow's script, and the list, .pi/knowledge/workflows/workflows.json, which its developer and the agent
// both edit. The list is read again each time it is needed, so an edit applies at once.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isThreadId, nameRule } from "../../contract/event-and-inbox.js";
import type { Event } from "../events/event-router.js";

/** What a workflow's script gets besides its event. */
export interface WorkflowContext {
	/**
	 * Calls a route of one of the coordinator's services that agents may call, as this agent: the service adds its own credentials. It is a workflow's
	 * one way to everything outside it: `service("relay", "send", { event: { content, threadId } })` sends an event, to this agent or with `to` another,
	 * and an answer comes to the workflow's babysitter thread; `service("composio", "execute", { tool, arguments })` runs a Composio tool with the
	 * agent's connected accounts; `service("telegram", "bot/sendMessage", { chat_id, text })` calls Telegram. The model's prompt lists every route.
	 * Resolves to the route's answer; throws its error, and when agentx serve is not running.
	 */
	service(service: string, route: string, body?: unknown): Promise<unknown>;
}

/** The default export of a workflow's script, a .ts file. Returning means success, throwing means failure. The event's content and metadata are its parameters. */
export type Workflow = (event: Event, ctx: WorkflowContext) => void | Promise<void>;

/** One workflow, checked. */
export interface WorkflowDefinition {
	name: string;
	description: string;
	/** The script's absolute path. */
	script: string;
	timeoutSeconds: number;
	/** The thread of the agent that looks after the workflow: it hears of a failed run and of a send that cannot be delivered, and gets the answers to its sends. */
	babysitterThread: string;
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
	const { description, script, timeoutSeconds = 600, babysitterThread = "main" } = (entry ?? {}) as Record<string, unknown>;
	if (typeof description !== "string" || description.trim() === "") return "it needs a description.";
	if (typeof script !== "string" || !script.endsWith(".ts")) return "it needs a script, a .ts file, by its path from the folder of its workflows.json.";
	const path = resolve(dirname(file), script);
	if (!existsSync(path)) return `its script ${path} does not exist.`;
	if (typeof timeoutSeconds !== "number" || !(timeoutSeconds > 0)) return "timeoutSeconds must be a number of seconds above 0.";
	if (!isThreadId(babysitterThread)) return 'babysitterThread must be a thread of this agent, such as "main".';
	return { name, description, script: path, timeoutSeconds, babysitterThread };
}
