// The webhooks service, an optional service: each agent's webhooks, URLs that outside services call when something happens, such as a call that
// ended. The agent makes and keeps them through the service's own routes. A request whose URL holds the hook's token goes to the workflow the hook
// names, with its body and headers as files. A hook may also check each request with a secret a person submitted for it, and say what to answer.
// On when agentx.json lists it and has publicUrl.

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { nameRule, newId, withoutBlockTag, workflowPrefix } from "../../../agent-runtime/events/queue.js";
import { agentTimeZone, dayDateTime } from "../../../agent-runtime/time-zone.js";
import { loadWorkflows } from "../../../agent-runtime/workflows/workflows.js";
import { type AgentRequest, type ApiRequest, type ApiResponse, jsonBody, type Route, sameText } from "../../api-server.js";
import { authentic } from "../../auth.js";
import { webhookSecret } from "../../secret-store.js";
import { Service, type ServiceAgent, type ServiceContext } from "../../service.js";
import { deleteHook, type Hook, type HookSettings, type Hooks, hookLog, lastLogLine, loadHooks, type Respond, respondOf, rotateHook, setHook, usableHook, type Verify, verifyOf } from "./hooks.js";

// One answer for no such agent, no such hook and a wrong token, so a caller learns nothing from it.
const notFound: ApiResponse = { status: 404, body: { error: "Not found." } };
// A 503, so the caller sends the request again.
const notDelivered: ApiResponse = { status: 503, body: { error: "The request could not be delivered." } };

/** Each agent's webhooks: the agent keeps them, and a request with a hook's token runs the workflow it names. */
export class WebhooksService extends Service {
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "create",
			access: "agent",
			summary:
				'Makes a webhook of yours, or changes the one of that name and keeps its URL: { name, workflow, description, verify?, respond? }. Answers { url }, to set at the service that calls it. "verify" checks each request: { "type": "bearer" } | { "type": "header", "header" } | { "type": "hmac-sha256", "header", "prefix"?, "signed"? }, with "secret", the name of a secret a person submits for { "webhook": "<name>" } (the secrets service). "respond" is { "status"?, "body"? }, or { "echo": "body.<field>" | "query.<name>" } for a handshake. Read the webhooks skill.',
			handle: (request) => this.kept(request, (agent, given) => this.create(agent, given)),
		},
		{ method: "POST", path: "list", access: "agent", summary: "Your webhooks: each one's URL, workflow, description, verify, respond and last request.", handle: (request) => this.kept(request, (agent) => this.list(agent)) },
		{
			method: "POST",
			path: "rotate",
			access: "agent",
			summary: "Gives a webhook of yours a new URL: { name }. The old one answers 404 from now on.",
			handle: (request) => this.kept(request, (agent, { name }) => ({ url: this.url(agent, String(name), rotateHook(agent.root, String(name)).token) })),
		},
		{
			method: "POST",
			path: "delete",
			access: "agent",
			summary: "Deletes a webhook of yours: { name }. Its URL answers 404 from now on; take it off at the service that calls it first.",
			handle: (request) => this.kept(request, (agent, { name }) => ({ deleted: name, description: deleteHook(agent.root, String(name)).description })),
		},
		{
			method: "POST",
			path: ":agent/:name/:token",
			access: "public",
			summary: "An agent's webhook: a request with the hook's token goes to the workflow the hook names, with its body and headers as files.",
			handle: (request: ApiRequest) => this.receive(request),
		},
		{ method: "GET", path: ":agent/:name/:token", access: "public", summary: "An agent's webhook, for a handshake that asks for a value of its query back.", handle: (request: ApiRequest) => this.handshake(request) },
	];
	private context!: ServiceContext;
	private publicUrl!: string;

	override onStart(context: ServiceContext): void {
		if (context.publicUrl === undefined) throw new Error('it needs "publicUrl" in agentx.json, the address outside services call.');
		this.context = context;
		this.publicUrl = context.publicUrl;
	}

	// Runs `work` for the agent that calls, with its JSON body; what `work` throws is the agent's to read, as a 400.
	private kept({ agent, body }: AgentRequest, work: (agent: ServiceAgent, given: Record<string, unknown>) => unknown): ApiResponse {
		try {
			return { status: 200, body: work(agent, jsonBody(body) ?? {}) };
		} catch (error) {
			return { status: 400, body: { error: (error as Error).message } };
		}
	}

	private url(agent: ServiceAgent, name: string, token: string): string {
		return `${this.publicUrl}/services/webhooks/${agent.name}/${name}/${token}`;
	}

	private create(agent: ServiceAgent, { name, workflow, description, verify, respond }: Record<string, unknown>): unknown {
		if (typeof name !== "string" || !nameRule.test(name)) throw new Error('The webhook was not made: "name" has only letters, digits and dashes.');
		if (typeof workflow !== "string" || !loadWorkflows(agent.root).has(workflow)) throw new Error(`The webhook was not made: you have no workflow "${String(workflow)}". Write it first, in .pi/knowledge/workflows/workflows.json.`);
		if (typeof description !== "string" || description.trim() === "") throw new Error('The webhook was not made: "description" says who calls it and where its URL is set.');
		const settings: HookSettings = { workflow, description: description.trim() };
		try {
			if (verify !== undefined) settings.verify = verifyOf(verify);
		} catch (error) {
			throw new Error(`The webhook was not made: for "verify", ${(error as Error).message}`);
		}
		try {
			if (respond !== undefined) settings.respond = respondOf(respond);
		} catch (error) {
			throw new Error(`The webhook was not made: for "respond", ${(error as Error).message}`);
		}
		const { token, kept } = setHook(agent.root, name, settings);
		const secret = settings.verify?.secret;
		const waits = secret !== undefined && webhookSecret(this.context.storage, agent.name, secret, name) === undefined;
		return {
			url: this.url(agent, name, token),
			note: [
				kept ? "Its URL is the same." : "Set this URL where the service that calls it is set up.",
				...(waits ? [`Until a person submits the secret "${secret}" for { "webhook": "${name}" }, its requests get 503: ask for it with the secrets service's request.`] : []),
			].join(" "),
		};
	}

	private list(agent: ServiceAgent): unknown {
		const webhooks = Object.entries(loadHooks(agent.root)).map(([name, { token, ...settings }]) => ({
			name,
			url: this.url(agent, name, String(token)),
			...settings,
			lastRequest: lastLogLine(agent.storage, name) ?? "none",
		}));
		return { webhooks };
	}

	// The agent and its hook that a request's URL names with the hook's token, or the answer when there is none.
	private hookOf(params: Record<string, string>): { agent: ServiceAgent; hook: Hook } | ApiResponse {
		const agent = this.context.agents.find((candidate) => candidate.name === params.agent);
		if (agent === undefined) return notFound;
		let hooks: Hooks;
		try {
			hooks = loadHooks(agent.root);
		} catch (error) {
			console.error(`webhooks: ${agent.name}: ${(error as Error).message}`);
			return notDelivered;
		}
		const hook = usableHook(hooks, params.name);
		if (hook === undefined || !sameText(hook.token, params.token)) return notFound;
		return { agent, hook };
	}

	// A GET is only a handshake: the value of the query the hook echoes, as text. No event.
	private handshake({ params, query }: ApiRequest): ApiResponse {
		const found = this.hookOf(params);
		if ("status" in found) return found;
		const echo = found.hook.respond !== undefined && "echo" in found.hook.respond ? found.hook.respond.echo : "";
		const value = echo.startsWith("query.") ? query.get(echo.slice("query.".length)) : null;
		if (value === null) return notFound;
		return echoed(found.agent, params.name, value);
	}

	// 200 once the event is in the inbox; 503 when it cannot be, so the caller sends it again; 401 when the hook's check fails.
	private receive({ params, headers, body }: ApiRequest): ApiResponse {
		const found = this.hookOf(params);
		if ("status" in found) return found;
		const { agent, hook } = found;
		if (hook.verify !== undefined) {
			let verify: Verify;
			try {
				verify = verifyOf(hook.verify);
			} catch (error) {
				this.refused(agent, params.name, `its "verify" is wrong: ${(error as Error).message}`);
				return notDelivered;
			}
			const secret = webhookSecret(this.context.storage, agent.name, verify.secret, params.name);
			if (secret === undefined) {
				this.refused(agent, params.name, `no person has submitted the secret "${verify.secret}" for { "webhook": "${params.name}" }, which its "verify" needs.`);
				return notDelivered;
			}
			if (!authentic(verify, secret, headers, signedText(verify.signed, headers, body))) {
				logRequest(agent, params.name, 401, 'not authenticated by its "verify"');
				return { status: 401, body: { error: "Not authenticated." } };
			}
		}
		let respond: Respond = {};
		try {
			if (hook.respond !== undefined) respond = respondOf(hook.respond);
		} catch (error) {
			this.refused(agent, params.name, `its "respond" is wrong: ${(error as Error).message}`);
			return notDelivered;
		}
		if ("echo" in respond) {
			const value = respond.echo.startsWith("body.") ? jsonBody(body)?.[respond.echo.slice("body.".length)] : undefined;
			if (typeof value === "string" || typeof value === "number") return echoed(agent, params.name, String(value));
		}
		try {
			const id = this.context.deliver(
				agent.name,
				{
					threadId: `${workflowPrefix}${hook.workflow}`,
					// Each request is an event of its own: a provider that sends one again sends the same id, which the workflow keys its work by.
					key: `webhook:${newId()}`,
					content: `Webhook ${params.name} was called. The request's body is in the file body, and its headers are in headers.json.`,
					metadata: { source: "webhook", webhook: params.name, "content-type": headers["content-type"] },
				},
				[
					{ name: "body", content: body },
					{ name: "headers.json", content: JSON.stringify(headers, null, "\t") },
				],
			);
			const answer = "echo" in respond ? { status: 200, body: { event: id } } : { status: respond.status ?? 200, body: respond.body ?? { event: id } };
			logRequest(agent, params.name, answer.status, `event ${id}`);
			return answer;
		} catch (error) {
			this.refused(agent, params.name, (error as Error).message);
			return notDelivered;
		}
	}

	// A request the agent refuses, such as one for a workflow it no longer has, is logged and told to its main thread, once for each reason, as the scheduler tells of a fire.
	private refused(agent: ServiceAgent, name: string, why: string): void {
		logRequest(agent, name, 503, `not delivered: ${why}`);
		try {
			this.context.deliver(agent.name, {
				threadId: "main",
				key: `webhook:${name}:${why}`.slice(0, 200),
				content: [
					`Webhook \`${name}\` was called, but the request could not be delivered, so it got 503 and its caller may send it again: ${withoutBlockTag(why)}`,
					`Its log: \`${hookLog("storage", name)}\`. Change it with the webhooks service's route \`create\`, or delete it with its route \`delete\` and \`{"name": "${name}"}\` (the \`webhooks\` skill).`,
				].join("\n"),
				metadata: { source: "webhook", webhook: name },
			});
		} catch (error) {
			console.error(`webhooks: ${agent.name}: a request to webhook ${name} that could not be delivered could not be reported: ${(error as Error).message}`);
		}
	}
}

// A handshake's answer: the value it asked back, as text.
function echoed(agent: ServiceAgent, name: string, value: string): ApiResponse {
	logRequest(agent, name, 200, "handshake");
	return { status: 200, type: "text/plain; charset=utf-8", body: value };
}

// Adds a line for a request to the hook's log, with the time in the agent's time zone. A log that cannot be written loses the line, not the request.
function logRequest(agent: ServiceAgent, name: string, status: number, what: string): void {
	try {
		const file = hookLog(agent.storage, name);
		mkdirSync(dirname(file), { recursive: true });
		appendFileSync(file, `${dayDateTime(Date.now(), agentTimeZone(agent.root))} ${status} ${what}\n`);
	} catch (error) {
		console.error(`webhooks: ${agent.name}: the log of webhook ${name} cannot be written: ${(error as Error).message}`);
	}
}

// What the request's HMAC signs: its body, or the hook's `signed` text with the body and the headers it names put in.
function signedText(template: string | undefined, headers: ApiRequest["headers"], body: Buffer): Buffer {
	if (template === undefined) return body;
	const parts = template.split("{body}").map((part) => Buffer.from(part.replace(/\{header\.([\w-]+)\}/g, (_, name: string) => String(headers[name.toLowerCase()] ?? ""))));
	return Buffer.concat(parts.flatMap((part, i) => (i === 0 ? [part] : [body, part])));
}
