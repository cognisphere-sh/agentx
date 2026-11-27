// The api service, an optional one: outside APIs that need a secret, which agents call without holding it. `services.api` in agentx.json names each API,
// with its base URL, how it authenticates, and the paths each agent may call, with a secret from agent-x/.env. An agent adds one of its own by asking a
// person for its secret (the secrets service): the base URL and authentication the person saw are the API. An agent's processes call the service's
// route with a path and a body; the service adds the authentication, makes the request and answers with the API's status and body.

import { type AgentRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { type AuthScheme, authHeader, authScheme } from "../../auth.js";
import { apiSecret } from "../../secret-store.js";
import { Service, type ServiceContext } from "../../service.js";

// Every secret of the service starts with this, so the coordinator gives it these and no other service's.
const secretPrefix = "API_SECRET_";
// How long an API may take to answer, in ms.
const timeoutMs = 60_000;

// The methods a call may name.
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];

// An API as the service calls it.
interface Api {
	baseUrl: string;
	auth: AuthScheme;
	// The secret's value.
	secret: string;
}

// An API of agentx.json, with the paths each agent may call, below the base URL. Without its secret's value, it is not called.
interface ListedApi extends Omit<Api, "secret"> {
	secret: string | undefined;
	// The variable that holds its secret.
	variable: string;
	paths: Record<string, string[]>;
}

/** api: calls the outside APIs agentx.json names, for the agents each one lists, adding each API's authentication. */
export class ApiService extends Service {
	// Optional, as which ones there are is the config's to say: an API whose secret is not set is refused when called.
	override readonly secrets = [`${secretPrefix}*?`];
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: ":api",
			access: "agent",
			summary:
				'Calls an outside API with its authentication added: { path, body?, method? }. The API is one agentx.json names under services.api, where "path" is one it lists for you, or one whose secret a person submitted for you (the secrets service), where "path" is any below its base URL, with its query. The request is a POST with a body and a GET without, unless "method" says GET, POST, PUT, PATCH or DELETE. Answers { status, body } as the API answered.',
			handle: (request) => this.call(request),
		},
	];
	private readonly apis = new Map<string, ListedApi>();
	private storage!: string;

	/** Checks each API's config; any failure leaves the service off. An API whose secret is not set is kept, and says so when called. */
	override onStart(context: ServiceContext): void {
		const config = context.config;
		this.storage = context.storage;
		if (typeof config !== "object" || config === null || Array.isArray(config)) throw new Error('services.api needs "<api>": { "baseUrl", "auth", "agents" } for each API.');
		for (const [name, entry] of Object.entries(config)) {
			const { baseUrl, auth, agents } = (entry ?? {}) as { baseUrl?: unknown; auth?: { secret?: unknown }; agents?: unknown };
			const where = `services.api: "${name}"`;
			if (typeof baseUrl !== "string" || !/^https?:\/\//.test(baseUrl)) throw new Error(`${where} needs "baseUrl", an http or https address.`);
			let scheme: AuthScheme;
			try {
				scheme = authScheme(auth);
			} catch (error) {
				throw new Error(`${where}: for "auth", ${(error as Error).message}`);
			}
			if (typeof auth?.secret !== "string" || !auth.secret.startsWith(secretPrefix)) throw new Error(`${where}: auth needs "secret", the name of a variable that starts with ${secretPrefix}.`);
			const secret = context.secrets[auth.secret] || undefined;
			if (secret === undefined) console.error(`api: ${auth.secret}, the secret of API "${name}", is not set, so the API is not called.`);
			if (typeof agents !== "object" || agents === null || Array.isArray(agents)) throw new Error(`${where} needs "agents": { "<agent>": { "paths": ["<path>"] } }.`);
			const paths: Record<string, string[]> = {};
			for (const [agent, allowed] of Object.entries(agents)) {
				if (!context.agents.some((running) => running.name === agent)) throw new Error(`${where} names agent "${agent}", which agentx serve does not run.`);
				const list = (allowed as { paths?: unknown } | null)?.paths;
				if (!Array.isArray(list) || !list.every((path) => typeof path === "string")) throw new Error(`${where}: agent "${agent}" needs "paths", the paths it may call.`);
				paths[agent] = list.map(trimmed);
			}
			this.apis.set(name, { baseUrl: baseUrl.replace(/\/+$/, ""), auth: scheme, secret, variable: auth.secret, paths });
		}
	}

	// 200 with the API's status and body, whatever the status, so the agent reads a refusal as the API gave it; 400 for a call the service does not
	// make; 502 when the API cannot be reached.
	private async call({ params, agent, body }: AgentRequest): Promise<ApiResponse> {
		const listed = this.apis.get(params.api);
		const allowed = listed?.paths[agent.name];
		const refused = (why: string): ApiResponse => ({ status: 400, body: { error: `API "${params.api}" was not called: ${why}` } });
		// An API of agentx.json first, with its secret from agent-x/.env; else the agent's own, with the secret a person submitted for it. Neither takes the other's secret.
		if (listed !== undefined && allowed !== undefined && listed.secret === undefined) {
			return refused(`its secret, ${listed.variable}, is not set. A person sets it in agent-x/.env, or submits it when you ask: call the secrets service's request route with {"name": "${listed.variable}", "description": "<what it is, and where to find it>"}.`);
		}
		const api = allowed === undefined ? apiSecret(this.storage, agent.name, params.api) : (listed as Api);
		// The same answer for an API there is not and one the agent may not call, so an agent learns of no other's.
		if (api === undefined) return { status: 404, body: { error: `You have no API "${params.api}": services.api in agentx.json gives you none of that name, and no secret of that name was submitted for an API.` } };
		const given = jsonBody(body);
		if (given === undefined) return { status: 400, body: { error: 'The body must be JSON: { "path", "body"?, "method"? }.' } };
		if (typeof given.path !== "string") return refused('"path" is missing.');
		if (allowed !== undefined && !allowed.includes(trimmed(given.path))) {
			return refused(`this agent may call only ${allowed.length === 0 ? "no path" : allowed.map((one) => `"${one}"`).join(", ")}, by services.api in agentx.json.`);
		}
		// The address as it will be requested, so a path cannot lead out of the API with "..", whatever its spelling.
		const base = new URL(api.baseUrl);
		const path = allowed === undefined ? given.path.replace(/^\/+/, "") : trimmed(given.path);
		const url = URL.canParse(`${api.baseUrl}/${path}`) ? new URL(`${api.baseUrl}/${path}`) : undefined;
		if (url === undefined || url.origin !== base.origin || !url.pathname.startsWith(`${base.pathname.replace(/\/$/, "")}/`)) return refused(`"${given.path}" is not a path below ${api.baseUrl}.`);
		const text = given.body === undefined ? undefined : JSON.stringify(given.body);
		const method = given.method ?? (text === undefined ? "GET" : "POST");
		if (typeof method !== "string" || !methods.includes(method)) return refused(`"method" is one of ${methods.join(", ")}.`);
		if (text !== undefined && method === "GET") return refused("a GET has no body.");
		let response: Response;
		try {
			response = await fetch(url, {
				method,
				headers: { ...(text === undefined ? {} : { "content-type": "application/json" }), ...Object.fromEntries([authHeader(api.auth, api.secret, text ?? "")]) },
				body: text,
				// A redirect could carry the authentication to another address.
				redirect: "error",
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (error) {
			return { status: 502, body: { error: `API "${params.api}" could not be reached: ${(error as Error).name === "TimeoutError" ? `it did not answer in ${timeoutMs / 1000} s` : (error as Error).message}.` } };
		}
		const answer = await response.text();
		let parsed: unknown = answer;
		try {
			parsed = JSON.parse(answer);
		} catch {
			// Not JSON: the text as it is.
		}
		return { status: 200, body: { status: response.status, body: parsed } };
	}
}

// A path below the base URL, without the slashes around it.
const trimmed = (path: string) => path.replace(/^\/+|\/+$/g, "");
