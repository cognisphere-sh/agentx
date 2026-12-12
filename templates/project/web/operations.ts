// The operations agents call: changes with the app's own rules, each at /api/ops/<group>/<name>, such as /api/ops/tracker/complete_task, which
// app/api/ops/ runs. Their code is the app's, in lib/, so the people's pages and the agents run the same rules. agentx.json grants an agent
// some of them as paths of the web API, such as "ops/tracker/*", and agentx's proxy service checks that before it passes a call on.
import type { Caller } from "./lib/agent-call.ts";

/** An operation's input as JSON Schema, in the part the route checks: type, properties, required, enum and items. A description tells the agent. */
export type Schema = {
	type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
	description?: string;
	properties?: Record<string, Schema>;
	required?: string[];
	enum?: unknown[];
	items?: Schema;
};

/** An operation: what it does and its input, which GET /api/ops shows the agents, and its code, whose value the route answers as JSON. */
export type Operation = {
	description: string;
	input: Schema;
	/** Runs for `caller` with `input` checked against its schema. Its writes are one db.transaction(), with no await in it; it throws OperationError to refuse. */
	run(input: unknown, caller: Caller): Promise<unknown>;
};

/** An operation's refusal, such as "This task is done already", which the route answers with a 422, as it does a failed check of db.transaction(). */
export class OperationError extends Error {}

/** The operations, by their names, such as "tracker/complete_task". */
export const operations: Record<string, Operation> = {};
