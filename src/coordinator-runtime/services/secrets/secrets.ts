// The secrets service, an optional one: an agent asks a person for a secret it must never hold, such as an API's key or a webhook's signing secret.
// The agent's request says what the secret is for; the service answers with a link, good once and for a day, which the agent gives the person. Its
// page shows who asks and where the secret will go, and takes the value into the coordinator's store. A secret the project itself lacks, one a
// service declares, such as a bot's token, is asked for the same way, and its service starts again with it. On when agentx.json lists it and has publicUrl.

import { nameRule } from "../../../agent-runtime/events/queue.js";
import { type AgentRequest, type ApiRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { schemeText } from "../../auth.js";
import { deleteSecret, listSecrets, pendingSecret, requestSecret, type SecretRequest, type SecretUse, secretUse, submitSecret } from "../../secret-store.js";
import { Service, type ServiceContext } from "../../service.js";

// The longest secret the page takes.
const maxLength = 10_000;

/** The project's own secrets, those its services declare, as the coordinator knows them. */
export interface ProjectSecrets {
	/** The service that declares the secret `name`, when it has no value yet and the agent `agent` may ask for it. */
	owner(name: string, agent: string): string | undefined;
	/** The secrets the project's services need and lack, each with its service. */
	missing(): { name: string; service: string }[];
	/** Called once `name` is in the store: its services start again with it. */
	submitted(name: string): void;
}

/** secrets: takes the secrets people submit for agents, each for one use. */
export class SecretsService extends Service {
	/** Set by the coordinator before the service starts. */
	project!: ProjectSecrets;
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "request",
			access: "agent",
			summary:
				'Asks a person for a secret you must not hold: { name, description, use?, thread? }. "use" is { "api": "<https base URL>", "auth": { "type": "bearer" } | { "type": "header", "header" } | { "type": "hmac-sha256", "header", "prefix"? } }, which makes it an API you call with the api service under that name, or { "webhook": "<name>" }, for that webhook\'s "verify". Without "use", the name is a secret the project lacks, as "list" shows under "missing" or the refusal of a service names: its service starts again once it is submitted. Answers { url }: give the link to the person; it is good once, for a day. The thread you call from, or "thread", gets an event when they submit it. Never ask a person to send you a secret itself.',
			handle: (request) => this.request(request),
		},
		{
			method: "POST",
			path: "list",
			access: "agent",
			summary: 'Your secrets: each one\'s name, description, use, and whether it is submitted or waits for a person; and "missing", the secrets the project\'s services need and lack. Never a value.',
			handle: ({ agent }) => ({ status: 200, body: { secrets: listSecrets(this.context.storage, agent.name), missing: this.project.missing() } }),
		},
		{ method: "POST", path: "delete", access: "agent", summary: "Deletes a secret of yours, and a request for it: { name }.", handle: (request) => this.delete(request) },
		{ method: "GET", path: "submit/:token", access: "public", summary: "The page a person submits a secret on, by the link an agent was given.", handle: ({ params }) => this.page(params.token) },
		{ method: "POST", path: "submit/:token", access: "public", summary: "Takes the secret a person submits on the page.", handle: (request) => this.submit(request) },
	];
	private context!: ServiceContext;
	private publicUrl!: string;

	override onStart(context: ServiceContext): void {
		if (context.publicUrl === undefined) throw new Error('it needs "publicUrl" in agentx.json, the address a person opens the link at.');
		this.context = context;
		this.publicUrl = context.publicUrl;
	}

	private request({ agent, thread: caller, body }: AgentRequest): ApiResponse {
		const { name, description, use: given, thread = caller } = jsonBody(body) ?? {};
		if (typeof name !== "string") return refused('"name" is missing.');
		const service = given === undefined ? this.project?.owner(name, agent.name) : undefined;
		if (given === undefined && service === undefined) return refused(`without "use", "name" is a secret the project lacks that you may ask for, and "${name}" is none, or is set.`);
		if (service === undefined && !nameRule.test(name)) return refused('"name" has only letters, digits and dashes.');
		if (typeof description !== "string" || description.trim() === "") return refused('"description" says what the secret is and where the person finds it.');
		if (typeof thread !== "string" || thread === "") return refused('"thread" is the thread of yours that hears when it is submitted.');
		let use: SecretUse;
		try {
			use = service === undefined ? secretUse(given) : { service };
		} catch (error) {
			return refused((error as Error).message);
		}
		const token = requestSecret(this.context.storage, agent.name, { name, description: description.trim(), use, thread });
		return { status: 200, body: { url: `${this.publicUrl}/services/secrets/submit/${token}` } };
	}

	private delete({ agent, body }: AgentRequest): ApiResponse {
		const { name } = jsonBody(body) ?? {};
		if (typeof name !== "string" || !deleteSecret(this.context.storage, agent.name, name)) return { status: 404, body: { error: `You have no secret "${String(name)}".` } };
		return { status: 200, body: { deleted: name } };
	}

	// Opening the page changes nothing, so a chat's preview of the link does not use it up.
	private page(token: string): ApiResponse {
		const request = pendingSecret(this.context.storage, token);
		if (request === undefined) return gone;
		return page(200, `A secret for ${request.agent}`, form(request));
	}

	private submit({ params, body }: ApiRequest): ApiResponse {
		const value = new URLSearchParams(body.toString("utf8")).get("value")?.trim() ?? "";
		const waiting = pendingSecret(this.context.storage, params.token);
		if (waiting === undefined) return gone;
		if (value === "" || value.length > maxLength) return page(400, `A secret for ${waiting.agent}`, `<p class="error">Enter the secret, of at most ${maxLength} characters.</p>${form(waiting)}`);
		const request = submitSecret(this.context.storage, params.token, value);
		if (request === undefined) return gone;
		try {
			this.context.deliver(request.agent, {
				threadId: request.thread,
				key: `secret:${request.name}:${request.expires}`,
				content: `A person submitted the secret \`${request.name}\` you asked for (${request.description}). ${submittedFor(request)}`,
				metadata: { source: "secrets", secret: request.name },
			});
		} catch (error) {
			console.error(`secrets: ${request.agent} could not be told that secret ${request.name} was submitted: ${(error as Error).message}`);
		}
		if ("service" in request.use) this.project?.submitted(request.name);
		return page(200, "Saved", `<p>The secret <b>${escaped(request.name)}</b> is saved, and ${escaped(request.agent)} is told. You can close this page.</p>`);
	}
}

// What a submitted secret changes, for the agent that asked.
function submittedFor({ name, use }: SecretRequest): string {
	if ("api" in use) return `It is now an API of yours: call the api service's route \`${name}\` with \`{"path": "<path>", "body": {…}}\`.`;
	if ("webhook" in use) return `Webhook \`${use.webhook}\` checks its requests with it from now on.`;
	return `The project's service \`${use.service}\` starts again with it: your prompt's list of services shows what it gives you once it is on.`;
}

const refused = (why: string): ApiResponse => ({ status: 400, body: { error: `The secret was not asked for: ${why}` } });

// Everything on a page that an agent wrote is text, never markup.
const escaped = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function page(status: number, title: string, content: string): ApiResponse {
	const style = "body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}.where{font-size:1.4rem;font-weight:700;word-break:break-all}.error{color:#b00020}input{width:100%;font:inherit;padding:.5rem;box-sizing:border-box}button{font:inherit;padding:.5rem 1.2rem;margin-top:1rem}";
	return { status, type: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escaped(title)}</title><style>${style}</style></head><body><h1>${escaped(title)}</h1>${content}</body></html>` };
}

const gone = page(404, "This link does not work", "<p>It was used already, or is older than a day. Ask the agent for a new one.</p>");

// What the person agrees to: who asks, for what, and the only place the secret is used.
function form(request: SecretRequest): string {
	const { use } = request;
	const where =
		"api" in use
			? `<p>It will be sent only to addresses that start with</p><p class="where">${escaped(use.api)}</p><p>${escaped(schemeText(use.auth))}. Check that this address is the service's own.</p>`
			: "webhook" in use
				? `<p>It will be used only to check the requests that reach the agent's webhook <b>${escaped(use.webhook)}</b>. It is sent nowhere.</p>`
				: `<p>It is a secret of the project itself. Its service <b>${escaped(use.service)}</b> uses it as the project's developer set it up in agentx.json, and starts again with it.</p>`;
	return `<p>The agent <b>${escaped(request.agent)}</b> asks for the secret <b>${escaped(request.name)}</b>:</p><p>${escaped(request.description)}</p>${where}<p>The agent never sees the secret.</p><form method="post"><label>The secret<br><input type="password" name="value" autocomplete="off" required autofocus></label><button type="submit">Save</button></form>`;
}
