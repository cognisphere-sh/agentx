// The proxy service: outside APIs that need a secret, which agents call without holding it; an open API the agent calls itself. Two kinds: those
// agentx.json names under services.proxy, each with its base URL, how it authenticates and its secret as "$NAME", and with the paths and methods each
// agent may call in the agent's block, agents.<agent>.services.proxy.<api>; and an agent's own, whose secret a person submits through a link the agent
// asks for, kept with the base URL, paths, methods and authentication the person saw, in agentx/storage/.proxy-secrets.json. An agent calls an API by
// plain HTTP below the service's route call/<api>/, with any method, headers and body; the service checks the path and the method against the API's scope,
// puts the API's authentication in place of the agent's token, and streams the request and the answer through as they are. One name is the web
// app's: agentx.json grants agents its API routes, below /api at ports.web, and the service adds the web app's secret and who calls.

import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { pipeline } from "node:stream/promises";
import { nameRule } from "../../../contract/event-and-inbox.js";
import { type AgentRequest, type AgentStream, type ApiResponse, jsonBody, MB, readBody, type Route } from "../../api-server.js";
import { type AuthScheme, authHeader, authScheme, fields, schemeText } from "../shared/auth.js";
import { askSecret, escaped, notAsked, secretRoutes } from "../shared/secret-page.js";
import { SecretStore } from "../shared/secret-store.js";
import type { ServiceAgent } from "../../agents/agent.js";
import { Service, type ServiceContext } from "../service.js";

// How long a call may be silent, in ms: no byte either way. An answer that takes long, such as an image's, keeps its call open while it comes.
const silentMs = 300_000;

// The largest body of a call to an API that signs it with an HMAC, which is read whole to be signed.
const maxSignedBody = 32 * MB;

// The methods a call may use.
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];

// The headers of one connection alone, which are passed on neither way.
const hopByHop = "connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade";
// The headers of a call that are not passed on: those, the agent's token, and who calls, which the service sets for the web app alone. The API's
// own authentication is set after, over any the agent sent.
const notPassed = new RegExp(`^(${hopByHop}|authorization|host|expect|agentx-.*)$`);
const notAnswered = new RegExp(`^(${hopByHop})$`);

// The web app's API, which agentx.json grants under this name, with its address and credential set by agentx; no API of an agent's own takes it.
const webApi = "web";
const isApiName = (name: unknown): name is string => typeof name === "string" && nameRule.test(name) && name !== webApi;
const apiNameRule = `an API's name has only letters, digits and dashes; "${webApi}" is the web app's.`;

/** What an API lets a call do: the paths below its base URL, each exact or `<path>/*` for any path below it, every path without them; and its methods. */
interface Scope {
	paths?: string[];
	methods: string[] | "*";
}

/** An agent's own API as the person who submitted its secret saw it. */
export interface ApiUse extends Scope {
	baseUrl: string;
	auth: AuthScheme;
}

// An API as the service calls it for one agent. Without its secret's value, it is not called. `web` for the web app's.
type Api = ApiUse & { secret: string | undefined; web?: boolean };

// An API of agentx.json, with the scope of each agent it lists, in a Map, so an agent named after a key every object has, such as constructor, finds
// no scope but its own; `web` for the web app's.
interface ListedApi {
	baseUrl: string;
	auth: AuthScheme;
	secret: string | undefined;
	agents: Map<string, Scope>;
	web: boolean;
}

/** proxy: passes the agents' calls to the outside APIs agentx.json names and to their own, for the agents each one is for, with each API's authentication. */
export class ProxyService extends Service {
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "request",
			access: "agent",
			summary:
				'Asks a person for the secret of an API of yours: { name, description, baseUrl, paths?, methods?, auth, thread? }. "baseUrl" is its https base URL; "paths", the paths below it you may call, each exact or "<path>/*" for any below it, every path without it; "methods", a list of GET, POST, PUT, PATCH, DELETE, or "*", the default; "auth" is { "type": "bearer" } | { "type": "header", "header" } | { "type": "hmac-sha256", "header", "prefix"? }. Answers { url }: give the link to the person, who sees all of it; it is good once, for a day. The thread you call from, or "thread", gets an event when they submit it. A wider scope needs a new request. Never ask a person to send you a secret itself.',
			handle: (request) => this.request(request),
		},
		{ method: "POST", path: "list", access: "agent", summary: "Your APIs: agentx.json's, with your scope, and your own, with theirs and whether a person submitted the secret. Never a secret.", handle: ({ agent }) => this.list(agent) },
		{ method: "POST", path: "delete", access: "agent", summary: "Deletes an API of your own, with its secret, and a request for it: { name }.", handle: (request) => this.delete(request) },
		...secretRoutes(
			() => this.secrets,
			() => this.context,
			{
				where: ({ use }) =>
					`<p>It will be sent only to addresses that start with</p><p class="where">${escaped(use.baseUrl)}</p><p>${escaped(`For ${use.paths === undefined ? "every path below it" : `the paths ${use.paths.join(", ")} below it`}, with ${use.methods === "*" ? "every method" : use.methods.join(", ")}, ${schemeText(use.auth)}.`)} Check that this address is the service's own.</p>`,
				submitted: ({ name }) => `It is now an API of yours: call it at $AGENTX_PROXY/${name}/<path>, as the proxy skill says.`,
			},
		),
		{
			method: "*",
			path: "call/:api/*",
			access: "agent",
			stream: true,
			summary:
				"Not for the service tool: call an API with curl or fetch at $AGENTX_PROXY/<api>/<path>, with the header Authorization: Bearer $AGENTX_TOKEN, as the proxy skill says. Any method in the API's scope, headers and body go to the API with its authentication, and its answer comes back as it is.",
			handle: (request) => this.forward(request),
		},
	];
	private readonly listed = new Map<string, ListedApi>();
	private context!: ServiceContext;
	private secrets!: SecretStore<ApiUse>;

	/** Checks each API of agentx.json; any failure leaves the service off. An API whose secret has no value is kept, and says so when called. */
	override onStart(context: ServiceContext): void {
		this.context = context;
		this.secrets = new SecretStore(context.storage, "proxy");
		const config = context.config;
		if (typeof config !== "object" || config === null || Array.isArray(config)) throw new Error('services.proxy needs "<api>": { "baseUrl", "auth" } for each API, or none.');
		for (const [name, entry] of Object.entries(config)) {
			const where = `services.proxy: "${name}"`;
			const web = name === webApi;
			if (web && Object.keys(fields(entry)).some((key) => key !== "agents")) throw new Error(`${where} is the web app's API, whose address and credential agentx sets: it is {}.`);
			// The web app's: its API routes, with the secret it takes as a bearer token.
			const { baseUrl, auth, agents } = web ? { baseUrl: `${context.webUrl}/api`, auth: { type: "bearer", secret: context.webSecret }, agents: fields(entry).agents } : fields(entry);
			if (!web && !isApiName(name)) throw new Error(`${where}: ${apiNameRule}`);
			if (typeof baseUrl !== "string" || !/^https?:\/\//.test(baseUrl)) throw new Error(`${where} needs "baseUrl", an http or https address.`);
			let scheme: AuthScheme;
			try {
				scheme = authScheme(auth);
			} catch (error) {
				throw new Error(`${where}: for "auth", ${(error as Error).message}`);
			}
			const secret = fields(auth).secret;
			const scopes = new Map<string, Scope>();
			for (const [agent, scope] of Object.entries(fields(agents))) {
				if (!context.agents.some((running) => running.name === agent)) throw new Error(`agents.${agent}.services.proxy.${name} in agentx.json names an agent agentx serve does not run.`);
				try {
					scopes.set(agent, scopeOf(fields(scope)));
				} catch (error) {
					throw new Error(`agents.${agent}.services.proxy.${name} in agentx.json: ${(error as Error).message}`);
				}
			}
			this.listed.set(name, { baseUrl: baseUrl.replace(/\/+$/, ""), auth: scheme, secret: typeof secret === "string" ? secret : undefined, agents: scopes, web });
		}
	}

	// The API `name` as the agent `agent` calls it: one agentx.json lists for the agent first, with the secret its config names; else the agent's own,
	// with the secret a person submitted for it. Neither takes the other's secret.
	private apiOf(agent: string, name: string): Api | undefined {
		const listed = this.listed.get(name);
		const scope = listed?.agents.get(agent);
		if (listed !== undefined && scope !== undefined) return { baseUrl: listed.baseUrl, auth: listed.auth, secret: listed.secret, web: listed.web, ...scope };
		const own = this.secrets.get(agent, name);
		return own === undefined ? undefined : { ...own.use, secret: own.value };
	}

	private request(request: AgentRequest): ApiResponse {
		const given = jsonBody(request.body) ?? {};
		if (!isApiName(given.name)) return notAsked(`"name": ${apiNameRule}`);
		let use: ApiUse;
		try {
			use = apiUse(given);
		} catch (error) {
			return notAsked((error as Error).message);
		}
		return askSecret(this.secrets, this.context, request, given.name, use);
	}

	private list(agent: ServiceAgent): ApiResponse {
		const listed = [...this.listed].flatMap(([name, api]) => {
			const scope = api.agents.get(agent.name);
			return scope === undefined ? [] : [{ name, baseUrl: api.baseUrl, ...scope }];
		});
		return { status: 200, body: { listed, own: this.secrets.list(agent.name) } };
	}

	private delete({ agent, body }: AgentRequest): ApiResponse {
		const { name } = jsonBody(body) ?? {};
		if (typeof name !== "string" || !this.secrets.delete(agent.name, name)) return { status: 404, body: { error: `You have no API of your own "${String(name)}".` } };
		return { status: 200, body: { deleted: name } };
	}

	// The agent's call, passed to the API with its authentication, and the API's answer passed back as it is, whatever its status: a redirect too,
	// which is not followed, as it could carry the authentication to another address. 400 for a call the service does not make; 502 when the API
	// cannot be reached; undefined once the answer is on its way.
	private async forward({ params, agent, thread, workflow, incoming, outgoing }: AgentStream): Promise<ApiResponse | undefined> {
		const api = this.apiOf(agent.name, params.api);
		const refused = (why: string): ApiResponse => ({ status: 400, body: { error: `API "${params.api}" was not called: ${why}` } });
		// The same answer for an API there is not and one the agent may not call, so an agent learns of no other's.
		if (api === undefined) return { status: 404, body: { error: `You have no API "${params.api}": agentx.json lists none of that name for you, and no secret of that name was submitted for an API of yours.` } };
		if (api.secret === undefined) return refused(`its secret, services.proxy.${params.api}.auth.secret in agentx.json, has no value: the project's developer sets it in agentx/.env.`);
		const method = incoming.method ?? "GET";
		if (!methods.includes(method)) return refused(`the method is one of ${methods.join(", ")}.`);
		if (api.methods !== "*" && !api.methods.includes(method)) return refused(`this agent may call it only with ${api.methods.join(", ")}.`);
		// The address as it will be requested, so a path cannot lead out of the API, or out of a path it may call, with "..", whatever its spelling.
		const base = new URL(api.baseUrl);
		const below = base.pathname.replace(/\/$/, "");
		const path = params["*"];
		// The query as it was sent.
		const search = /\?.*/.exec(incoming.url ?? "")?.[0] ?? "";
		const url = URL.parse(`${api.baseUrl}/${path}${search}`);
		if (url === null || url.origin !== base.origin || !url.pathname.startsWith(`${below}/`)) return refused(`"${path}" is not a path below ${api.baseUrl}.`);
		// The web app decodes a segment, so an encoded slash in one, such as "ops/tracker/..%2fbilling", would reach a path the scope does not grant.
		if (api.web && /%2f|%5c/i.test(url.pathname)) return refused(`"${path}" holds an encoded / or \\, which no path of the web app's has.`);
		const relative = trimmed(url.pathname.slice(below.length));
		if (api.paths !== undefined && !api.paths.some((allowed) => pathAllows(allowed, relative))) {
			return refused(`this agent may call only ${api.paths.map((one) => `"${one}"`).join(", ")} below ${api.baseUrl}.`);
		}
		const headers: OutgoingHttpHeaders = Object.fromEntries(Object.entries(incoming.headers).filter(([name]) => !notPassed.test(name)));
		// An HMAC signs the body, so it is read whole and sent as it was signed; any other streams through.
		let signed: Buffer | undefined;
		if (api.auth.type === "hmac-sha256") {
			signed = await readBody(incoming, maxSignedBody);
			if (signed === undefined) return refused(`its body is signed, so it is at most ${maxSignedBody / MB} MB.`);
			headers["content-length"] = String(signed.length);
		}
		const [name, value] = authHeader(api.auth, api.secret, signed ?? "");
		headers[name] = value;
		// Who calls, for the web app alone: the agent, by its token; its thread and workflow, as its call names them.
		if (api.web) Object.assign(headers, { "agentx-agent": agent.name, "agentx-thread": thread, ...(workflow === undefined ? {} : { "agentx-workflow": workflow }) });
		const answer = await new Promise<IncomingMessage | Error>((resolve) => {
			const call = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { method, headers }, resolve);
			call.on("error", resolve);
			call.setTimeout(silentMs, () => call.destroy(new Error(`it was silent for ${silentMs / 1000} s`)));
			// The agent gave up: so does the call.
			outgoing.on("close", () => call.destroy());
			if (signed !== undefined) call.end(signed);
			else pipeline(incoming, call).catch(() => call.destroy());
		});
		if (answer instanceof Error) {
			if (api.web && (answer as NodeJS.ErrnoException).code === "ECONNREFUSED") {
				return { status: 502, body: { error: `The web app does not answer at ${base.origin}, ports.web in agentx.json: it is not running, so a person starts it.` } };
			}
			return { status: 502, body: { error: `API "${params.api}" could not be reached: ${answer.message}.` } };
		}
		outgoing.writeHead(answer.statusCode ?? 502, answer.statusMessage, Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !notAnswered.test(name))));
		await pipeline(answer, outgoing).catch(() => outgoing.destroy());
		return undefined;
	}
}

// The scope and authentication of an agent's own API that `value`, its request, gives. Throws what is wrong with them.
function apiUse(value: Record<string, unknown>): ApiUse {
	const { baseUrl: base, auth } = value;
	if (typeof base !== "string") throw new Error('"baseUrl" is the API\'s https base URL.');
	let scheme: AuthScheme;
	try {
		scheme = authScheme(auth);
	} catch (error) {
		throw new Error(`for "auth", ${(error as Error).message}`);
	}
	return { baseUrl: baseUrl(base), ...scopeOf(value), auth: scheme };
}

// The paths and methods `value` lets a call use: every path without "paths", and every method without "methods". Throws what is wrong with them.
function scopeOf({ paths, methods: given = "*" }: Record<string, unknown>): Scope {
	const pathRule = (path: unknown) => typeof path === "string" && trimmed(path) !== "" && !path.split("/").includes("..");
	if (paths !== undefined && !(Array.isArray(paths) && paths.length > 0 && paths.every(pathRule))) throw new Error('"paths" is a list of paths below the base URL, each exact or "<path>/*"; leave it out for every path.');
	if (given !== "*" && !(Array.isArray(given) && given.length > 0 && given.every((method) => methods.includes(method)))) throw new Error(`"methods" is "*" or a list of ${methods.join(", ")}.`);
	return { ...(paths === undefined ? {} : { paths: (paths as string[]).map(trimmed) }), methods: given as string[] | "*" };
}

// The base URL `text` as an API's calls start with it, without a slash at its end. Throws unless it is https, or http on this machine, with no
// user, query or fragment: what a person reads is then where the secret goes.
function baseUrl(text: string): string {
	const url = URL.canParse(text) ? new URL(text) : undefined;
	const local = url?.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
	if (url === undefined || (url.protocol !== "https:" && !local)) throw new Error(`"${text}" is not an https address.`);
	if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") throw new Error(`"${text}" must have no user, query or fragment.`);
	return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

// Whether `allowed`, a path an API's scope lists, takes `path`: the same path, or, for `<path>/*`, any path below it. Both without the slashes around them.
const pathAllows = (allowed: string, path: string) => (allowed.endsWith("/*") ? path.startsWith(`${trimmed(allowed.slice(0, -2))}/`) : allowed === path);

// A path below the base URL, without the slashes around it.
const trimmed = (path: string) => path.replace(/^\/+|\/+$/g, "");
