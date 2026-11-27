// The Composio service, a core service: the agents' way to Composio, and Composio's webhook. An agent holds no Composio key: the service makes each
// thread's session with the project's key, for the agent's own Composio user id and policy, runs a workflow's tools in it, and passes the model's
// MCP requests on to it. Composio sends every trigger event of the Composio project to one URL, signed with the project's secret; the service checks
// the signature and delivers each event to the agent whose Composio user id the trigger was made for. Each part works when its own secret is set.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { agentTimeZone, dayDateTime } from "../../../agent-runtime/time-zone.js";
import { type AgentRequest, type ApiRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { Service, type ServiceAgent, type ServiceContext } from "../../service.js";
import { ComposioSessions } from "./composio-sessions.js";
import { composioUserId } from "./composio-user-id.js";

// How far a request's timestamp may be from now, as Composio's SDK allows, so a request recorded and sent again later is refused.
const toleranceSeconds = 300;

// The parts of Composio's V3 event the service reads.
interface ComposioEvent {
	type?: unknown;
	timestamp?: unknown;
	metadata?: { trigger_slug?: unknown; trigger_id?: unknown; connected_account_id?: unknown; user_id?: unknown };
	data?: unknown;
}

/** Composio's webhook: each trigger event, signed with COMPOSIO_WEBHOOK_SECRET, goes into the inbox of the agent whose `agentx.composio.userId` it names. */
export class ComposioService extends Service {
	// The key is asked for at setup; the webhook's secret is optional: without it, Composio's events are not taken, and nothing else is off.
	override readonly secrets = ["COMPOSIO_API_KEY", "COMPOSIO_WEBHOOK_SECRET?"];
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
			path: "webhook",
			access: "public",
			summary: "Composio's trigger events, signed with COMPOSIO_WEBHOOK_SECRET; each goes to the agent whose Composio user id it names.",
			handle: (request) => this.receive(request),
		},
	];
	private context!: ServiceContext;
	private secret: string | undefined;
	private sessions: ComposioSessions | undefined;

	override onStart(context: ServiceContext): void {
		this.context = context;
		this.secret = context.secrets.COMPOSIO_WEBHOOK_SECRET || undefined;
		if (this.secret === undefined) console.error("composio: COMPOSIO_WEBHOOK_SECRET is not set, in the environment or agent-x/.env, so Composio's events are not taken.");
		const key = context.secrets.COMPOSIO_API_KEY;
		if (key) this.sessions = new ComposioSessions(key, context.storage);
		else console.error("composio: COMPOSIO_API_KEY is not set, in the environment or agent-x/.env, so the agents have no Composio tools.");
	}

	// Runs `work` for the agent that calls, from its thread, with its JSON body; what it throws is the agent's to read, as a 400.
	private async asked(
		{ agent, thread, body }: AgentRequest,
		work: (sessions: ComposioSessions, agent: ServiceAgent, thread: string, given: Record<string, unknown>) => Promise<unknown>,
	): Promise<ApiResponse> {
		if (this.sessions === undefined) return { status: 503, body: { error: "Composio is not available: COMPOSIO_API_KEY is not set in agent-x/.env, where the project's developer sets it." } };
		try {
			return { status: 200, body: await work(this.sessions, agent, thread, jsonBody(body) ?? {}) };
		} catch (error) {
			const why = (error as Error).message;
			// A tool that ran and failed says so itself; anything else is Composio not being there for the agent.
			return { status: 400, body: { error: why.startsWith("Composio tool ") ? why : `Composio is not available: ${why}` } };
		}
	}

	// An MCP request of the model's, passed on to the session at Composio when the session is the calling agent's own, and Composio's answer as it gave it.
	private async mcp({ agent, params, headers, body }: AgentRequest): Promise<ApiResponse> {
		const session = this.sessions?.owned(agent, params.session);
		if (this.sessions === undefined || session === undefined) return { status: 404, body: { error: "This agent has no such Composio session." } };
		const passed = Object.fromEntries(["content-type", "accept", "mcp-protocol-version"].flatMap((name) => (typeof headers[name] === "string" ? [[name, headers[name]]] : [])));
		const { status, type, text } = await this.sessions.mcp(session, passed, body);
		return type === undefined ? { status } : { status, type, body: text };
	}

	// 200 for an event delivered and for one to ignore, which Composio would only send again; 503 when it cannot be written, so Composio sends it again.
	private receive({ headers, body }: ApiRequest): ApiResponse {
		if (this.secret === undefined) return { status: 404, body: { error: "Not found." } };
		const id = signedId(this.secret, headers, body);
		if (id === undefined) return { status: 401, body: { error: "The request is not signed with COMPOSIO_WEBHOOK_SECRET, or is too old." } };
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
		const agent = typeof userId === "string" ? this.context.agents.find((candidate) => composioUserId(candidate.root) === userId) : undefined;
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
