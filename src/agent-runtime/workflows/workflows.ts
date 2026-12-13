// The contract of a workflow's script: what it is called with. The list of workflows is in contract/workflows.ts.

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
	/**
	 * Calls the outside API `api` through the proxy service, which adds its authentication: `path` below its base URL, with its query, and `init` as
	 * fetch takes it, such as `{ method: "POST", body: form }` with a FormData. Resolves to the API's answer as fetch gives it, whatever its status,
	 * or the proxy's refusal, a 400, 404 or 502 with `{ error }`: check `ok`, and read the body or cancel it, as the call stays open until then.
	 * Throws when agentx serve is not running.
	 */
	proxy(api: string, path: string, init?: RequestInit): Promise<Response>;
	/**
	 * Answers the caller of the webhook whose request is this event, when the webhook says `"respond": "workflow"`: `status`, 200 to 499, 200 by
	 * default, and `body`, any JSON value, at most 1 MB. Once a run. Resolves to whether a caller got it: false when none waits any more, as after its
	 * wait ran out. The run may go on after it. Throws for an answer that is not one, a second answer, and an event whose webhook does not wait.
	 */
	respond(answer: { status?: number; body?: unknown }): Promise<boolean>;
}

/** The default export of a workflow's script, a .ts file. Returning means success, throwing means failure. The event's content and metadata are its parameters. */
export type Workflow = (event: Event, ctx: WorkflowContext) => void | Promise<void>;
