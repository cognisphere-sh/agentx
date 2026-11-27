// The Composio service: the agents' way to Composio, and Composio's webhook. An agent holds no Composio key: the service makes each
// thread's session with the project's key, for the Composio user id and policy of the agent's entry in its config (`agents.<agent>`), runs a
// workflow's tools in it, and passes the model's MCP requests on to it; and makes, lists and deletes the triggers of each agent whose entry turns
// them on. Composio sends every trigger event of the Composio project to one URL, its webhook subscription, signed with the subscription's secret;
// the service points the subscription at its webhook route at each start, with the project's public address, takes the secret from Composio, checks
// each event's signature with it, and delivers the event to the agent whose Composio user id the trigger was made for. All of it needs the project's
// key, `apiKey` in its config, which names its variable, such as "$COMPOSIO_API_KEY".

import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { agentTimeZone, dayDateTime } from "../../../agent-runtime/time-zone.js";
import { type AgentRequest, type ApiRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { fields } from "../../auth.js";
import { Service, type ServiceContext } from "../../service.js";
import { type ComposioAgent, composioAgents } from "./composio-agents.js";
import { ComposioSessions } from "./composio-sessions.js";
import { subscribe } from "./composio-subscription.js";
import { createTrigger, deleteTrigger, listTriggers, triggerTypes } from "./composio-triggers.js";

// How far a request's timestamp may be from now, as Composio's SDK allows, so a request recorded and sent again later is refused.
const toleranceSeconds = 300;
// How often the service tries again to set the project's webhook when it could not, as when Composio was out of reach at start.
const subscribeRetryMs = 5 * 60_000;

// The parts of Composio's V3 event the service reads.
interface ComposioEvent {
	type?: unknown;
	timestamp?: unknown;
	metadata?: { trigger_slug?: unknown; trigger_id?: unknown; connected_account_id?: unknown; user_id?: unknown };
	data?: unknown;
}

// Why an agent has no Composio tools.
const noKey = "the project has no Composio API key: its developer sets the variable that services.composio.apiKey in agentx.json names.";

/** The agents' way to Composio, and its webhook: each trigger event, signed with the webhook's secret, goes into the inbox of the agent whose Composio user id it names. */
export class ComposioService extends Service {
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "session",
			access: "agent",
			summary: "The Composio session of the thread you call from. Answers { sessionId }; its MCP address is this service's mcp/<sessionId>. The harness calls it when a thread starts.",
			handle: (request) => this.asked(request, async (sessions, agent, thread) => ({ sessionId: (await sessions.of(agent, thread)).sessionId })),
		},
		{
			method: "POST",
			path: "execute",
			access: "agent",
			summary: 'Runs one Composio tool as you, with your connected accounts and policy: { tool, arguments? }, such as { "tool": "GMAIL_SEND_EMAIL", "arguments": { … } }. Answers { data }; refuses with why when the tool fails or needs a person, such as an account to connect. For a workflow: ctx.service("composio", "execute", { tool, arguments }).',
			handle: (request) =>
				this.asked(request, async (sessions, agent, thread, { tool, arguments: args = {} }) => {
					if (typeof tool !== "string" || typeof args !== "object" || args === null) throw new Error('the call needs { "tool", "arguments"? }.');
					return { data: await sessions.execute(agent, thread, tool, args as Record<string, unknown>) };
				}),
		},
		{ method: "POST", path: "mcp/:session", access: "agent", summary: "The MCP address of a Composio session of yours, which the harness gives Pi.", handle: (request) => this.mcp(request) },
		{
			method: "POST",
			path: "triggers/types",
			access: "agent",
			summary: 'The Composio trigger types of a toolkit: { toolkit }, such as "gmail". Answers { types }, each with its slug, what it watches and its config\'s JSON schema.',
			handle: (request) => this.triggered(request, async (key, _userId, { toolkit }) => ({ types: await triggerTypes(key, toolkit) })),
		},
		{
			method: "POST",
			path: "triggers/create",
			access: "agent",
			summary:
				'Makes a Composio trigger of yours, when your developer has turned triggers on for you: { slug, config? }, from triggers/types. It watches your connected account for its toolkit, so connect one first, and sends you an event each time it fires, such as for a new email: to your router, with source "composio", the slug in "trigger", the id in "trigger-id" and the data in data.json. The same slug and config again is the same trigger, turned back on. Answers { id, type, fallbackReason? }; "poll" checks on an interval.',
			handle: (request) =>
				this.triggered(request, async (key, userId, { slug, config }) => ({
					...(await createTrigger(key, userId, slug, config)),
					...(this.secret === undefined ? { warning: "No event reaches you yet: the service has not set the Composio project's webhook, which needs publicUrl in agentx.json. agentx serve's log says why." } : {}),
				})),
		},
		{
			method: "POST",
			path: "triggers/list",
			access: "agent",
			summary: "Your Composio triggers: each one's id, slug, config, account and whether it is on. Composio turns one off when its account's login expires; create it again once the account is connected.",
			handle: (request) => this.triggered(request, async (key, userId) => ({ triggers: await listTriggers(key, userId) })),
		},
		{
			method: "POST",
			path: "triggers/delete",
			access: "agent",
			summary: "Deletes a Composio trigger of yours: { id }.",
			handle: (request) => this.triggered(request, (key, userId, { id }) => deleteTrigger(key, userId, id)),
		},
		{
			method: "POST",
			path: "webhook",
			access: "public",
			summary: "Composio's trigger events, signed with the secret of the Composio project's webhook, which the service points here at its start; each goes to the agent whose Composio user id it names.",
			handle: (request) => this.receive(request),
		},
	];
	private context!: ServiceContext;
	private secret: string | undefined;
	private key: string | undefined;
	private sessions: ComposioSessions | undefined;
	private agents!: Map<string, ComposioAgent>;

	override async onStart(context: ServiceContext): Promise<void> {
		this.context = context;
		const { apiKey, agents = {} } = fields(context.config);
		this.agents = composioAgents(agents, context.agents);
		if (typeof apiKey !== "string") return;
		const key = (this.key = apiKey);
		this.sessions = new ComposioSessions(key, context.storage, this.agents);
		const { publicUrl } = context;
		if (publicUrl === undefined) {
			console.error("composio: the project has no publicUrl in agentx.json, so Composio's trigger events do not reach its agents.");
			return;
		}
		// A failure leaves the webhook off, not the sessions, and is tried again.
		const listen = () => this.listen(key, `${publicUrl}/services/composio/webhook`);
		await listen().catch((error: unknown) => console.error(`composio: ${(error as Error).message}`));
		context.every(subscribeRetryMs, () => (this.secret === undefined ? listen() : undefined));
	}

	// Points the Composio project's webhook at `url`, and takes its secret: until then, the webhook answers 404.
	private async listen(key: string, url: string): Promise<void> {
		const { secret, moved } = await subscribe(key, url).catch((error: unknown) => {
			throw new Error(`the Composio project's webhook is not set, so its trigger events do not reach the agents; tried again every ${subscribeRetryMs / 60_000} minutes: ${(error as Error).message}`);
		});
		if (moved !== undefined) console.error(`composio: the Composio project's webhook pointed at ${moved}; it points here now, so agents elsewhere that use this Composio project get none of its events.`);
		this.secret = secret;
	}

	// Answers a call with what `work` resolves to, and what it throws, as `refused` words it, as a 400; 503 without `have`, which only the project's key gives.
	private async answer<T>(have: T | undefined, work: (have: T) => Promise<unknown>, refused = (why: string) => why): Promise<ApiResponse> {
		if (have === undefined) return { status: 503, body: { error: `Composio is not available: ${noKey}` } };
		try {
			return { status: 200, body: await work(have) };
		} catch (error) {
			return { status: 400, body: { error: refused((error as Error).message) } };
		}
	}

	// Runs `work` in the sessions for the agent that calls, from its thread, with its JSON body. A tool that ran and failed says so itself; anything
	// else is Composio not being there for the agent.
	private asked({ agent, thread, body }: AgentRequest, work: (sessions: ComposioSessions, agent: string, thread: string, given: Record<string, unknown>) => Promise<unknown>) {
		return this.answer(this.sessions, (sessions) => work(sessions, agent.name, thread, jsonBody(body) ?? {}), (why) => (why.startsWith("Composio tool ") ? why : `Composio is not available: ${why}`));
	}

	// Runs `work` with the calling agent's Composio user id and its JSON body, when its developer turned triggers on for it.
	private triggered({ agent, body }: AgentRequest, work: (key: string, userId: string, given: Record<string, unknown>) => Promise<unknown>) {
		const entry = this.agents.get(agent.name);
		if (!entry?.triggers) return { status: 403, body: { error: `Composio triggers are off for you: the project's developer turns them on with "triggers": true in services.composio.agents.${agent.name} in agentx.json.` } };
		return this.answer(this.key, (key) => work(key, entry.userId, jsonBody(body) ?? {}));
	}

	// An MCP request of the model's, passed on to the session at Composio when the session is the calling agent's own, and Composio's answer as it gave it.
	private async mcp({ agent, params, headers, body }: AgentRequest): Promise<ApiResponse> {
		const session = this.sessions?.owned(agent.name, params.session);
		if (this.sessions === undefined || session === undefined) return { status: 404, body: { error: "This agent has no such Composio session." } };
		const passed = Object.fromEntries(["content-type", "accept", "mcp-protocol-version"].flatMap((name) => (typeof headers[name] === "string" ? [[name, headers[name]]] : [])));
		const { status, type, text } = await this.sessions.mcp(session, passed, body);
		return type === undefined ? { status } : { status, type, body: text };
	}

	// 200 for an event delivered and for one to ignore, which Composio would only send again; 503 when it cannot be written, so Composio sends it again.
	private receive({ headers, body }: ApiRequest): ApiResponse {
		if (this.secret === undefined) return { status: 404, body: { error: "Not found." } };
		const id = signedId(this.secret, headers, body);
		if (id === undefined) return { status: 401, body: { error: "The request is not signed with the webhook's secret, or is too old." } };
		const ignore = (why: string): ApiResponse => {
			console.error(`composio: event ${id} is ignored: ${why}`);
			return { status: 200, body: { ignored: why } };
		};
		let event: ComposioEvent;
		try {
			event = JSON.parse(body.toString("utf8")) as ComposioEvent;
		} catch {
			return ignore("its body is not JSON.");
		}
		if (event?.type !== "composio.trigger.message") return ignore(`its type is ${JSON.stringify(event?.type)}.`);
		const { trigger_slug: trigger, trigger_id: triggerId, connected_account_id: account, user_id: userId } = event.metadata ?? {};
		const agent = [...this.agents.values()].find((entry) => entry.userId === userId)?.agent;
		if (agent === undefined) return ignore(`no agent has Composio user id ${JSON.stringify(userId)}.`);
		// Composio gives the event's time in UTC; the agent reads every time in its own time zone. One that does not parse goes in as it is.
		const sentAt = Date.parse(String(event.timestamp));
		const eventTime = Number.isNaN(sentAt) ? event.timestamp : dayDateTime(sentAt, agentTimeZone(agent.root));
		try {
			const delivered = this.context.deliver(
				agent.name,
				{
					key: `composio:${id}`,
					content: `Composio trigger ${String(trigger)} fired. Its event's data is in data.json.`,
					metadata: { source: "composio", trigger, "trigger-id": triggerId, account, "event-time": eventTime },
				},
				// Composio's data can be large, as a raw email, so it goes in as a file the agent reads when it needs to.
				[{ name: "data.json", content: JSON.stringify(event.data ?? null, null, "\t") }],
			);
			return { status: 200, body: { event: delivered } };
		} catch (error) {
			console.error(`composio: event ${id} for agent ${agent.name} was not delivered, and Composio sends it again: ${(error as Error).message}`);
			return { status: 503, body: { error: "The event could not be delivered." } };
		}
	}
}

// The request's webhook-id when it is signed with `secret` within the tolerance: any `v1,<base64>` value of webhook-signature, which may hold several
// separated by spaces, is the base64 HMAC-SHA256 of `<id>.<timestamp>.<body>`, keyed with the secret's text as it is.
function signedId(secret: string, headers: IncomingHttpHeaders, body: Buffer): string | undefined {
	const [id, timestamp, signatures] = ["webhook-id", "webhook-timestamp", "webhook-signature"].map((name) => headers[name]);
	if (typeof id !== "string" || typeof timestamp !== "string" || typeof signatures !== "string") return undefined;
	if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= toleranceSeconds)) return undefined;
	const expected = createHmac("sha256", secret).update(`${id}.${timestamp}.`).update(body).digest();
	const matches = signatures.split(" ").some((signature) => {
		const [version, value = ""] = signature.split(",");
		const given = Buffer.from(value, "base64");
		return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
	});
	return matches ? id : undefined;
}
