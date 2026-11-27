// The contracts of the code an agent and its developer write for agentx, all .ts files that Node runs by stripping their types: event routers
// and workflows. The code gets them with `import type { Router, Workflow } from "@cognisphere-sh/agentx"` (src/index.ts).

/** An event as the router and workflows get it. */
export interface Event {
	id: string;
	/** Markdown. When files came with it, its last line names them, and each is in its folder of the agent's inbox, `storage/workspace/inbox/<id>/`. */
	content: string;
	/** Facts about the event, such as `source`. */
	metadata: Record<string, unknown>;
	/** When it was sent, in milliseconds since 1970. */
	createdAt: number;
}

/** What the router knows besides the event: the agent's workflows. */
export interface RouterContext {
	workflows: { name: string; description: string }[];
}

/** The router's answer: a thread of the agent, such as `main`, `workflow.<name>` to run a workflow, or `pass` to drop the event. A router that returns nothing leaves the event to `main`. */
export interface RouteResult {
	thread: string;
}

/** The default export of the agent's event router, `.pi/knowledge/router/event_router.ts`, which agentx asks about every event without a thread. */
export type Router = (event: Event, ctx: RouterContext) => RouteResult | void | Promise<RouteResult | void>;

/** What a workflow knows besides its event. */
export interface WorkflowContext {
	/** The workflow's name. */
	workflow: string;
	/**
	 * Calls a route of one of the coordinator's services that agents may call, as this agent: the service adds its own credentials. It is a workflow's
	 * one way to everything outside it: `service("relay", "send", { event: { content, threadId } })` sends an event, to this agent or with `to` another,
	 * and an answer comes to the workflow's babysitter thread; `service("composio", "execute", { tool, arguments })` runs a Composio tool with the
	 * agent's connected accounts; `service("telegram", "bot/sendMessage", { chat_id, text })` calls Telegram. The model's prompt lists every route.
	 * Resolves to the route's answer; throws its error, and when agentx serve is not running.
	 */
	service(service: string, route: string, body?: unknown): Promise<unknown>;
}

/** The default export of a workflow's script. Returning means success, throwing means failure. The event's content and metadata are its parameters. */
export type Workflow = (event: Event, ctx: WorkflowContext) => void | Promise<void>;
