// The api service: outside APIs that need a secret, which agents call without holding it; an open API the agent calls itself. Two kinds: those
// agentx.json names under services.api, each with its base URL, how it authenticates and its secret as "$NAME", and with the paths and methods each
// agent may call in the agent's block, agents.<agent>.services.api.<api>; and an agent's own, whose secret a person submits through a link the agent
// asks for, kept with the base URL, paths, methods and authentication the person saw, in agentx/storage/.api-secrets.json. An agent's processes call
// the service's route with a path, a JSON body and files; the service checks the call against the API's scope, adds the authentication, makes the
// request and answers with the API's status and body. One name is the web app's: agentx.json grants agents its API routes, below /api at ports.web,
// and the service adds the web app's secret and who calls.

import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import { nameRule } from "../../../contract/event-and-inbox.js";
import { agentFile } from "../shared/agent-file.js";
import { type AgentRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { type AuthScheme, authHeader, authScheme, fields, schemeText } from "../shared/auth.js";
import { askSecret, escaped, notAsked, secretRoutes } from "../shared/secret-page.js";
import { SecretStore } from "../shared/secret-store.js";
import type { ServiceAgent } from "../../agents/agent.js";
import { Service, type ServiceContext } from "../service.js";

// How long an API may take to answer, in ms.
const timeoutMs = 60_000;

// The methods a call may name.
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];

// The service's own routes, which no API may be named after.
const reserved = ["request", "list", "delete"];
// The web app's API, which agentx.json grants under this name, with its address and credential set by agentx; no API of an agent's own takes it.
const webApi = "web";
const isApiName = (name: unknown): name is string => typeof name === "string" && nameRule.test(name) && !reserved.includes(name) && name !== webApi;
const apiNameRule = `an API's name has only letters, digits and dashes, and is none of ${reserved.join(", ")}; "${webApi}" is the web app's.`;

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

/** api: calls the outside APIs agentx.json names and the agents' own, for the agents each one is for, adding each API's authentication. */
export class ApiService extends Service {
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
				submitted: ({ name }) => `It is now an API of yours: call the api service's route \`${name}\` with \`{"path": "<path>", "body": {…}}\`.`,
			},
		),
		{
			method: "POST",
			path: ":api",
			access: "agent",
			summary:
				'Calls an outside API with its authentication added: { path, method?, body?, files? }. The API is one agentx.json lists for you, or one of your own whose secret a person submitted; "path", below its base URL, with its query, and "method" must be in its scope ("list"). "body" is sent as JSON; with "files", { "<field>": "<path>" } from your directory or storage, the request is a form with each file and each field of "body". The method is POST with a body or files, and GET without, unless "method" says otherwise. Answers { status, body } as the API answered.',
			handle: (request) => this.call(request),
		},
	];
	private readonly listed = new Map<string, ListedApi>();
	private context!: ServiceContext;
	private secrets!: SecretStore<ApiUse>;

	/** Checks each API of agentx.json; any failure leaves the service off. An API whose secret has no value is kept, and says so when called. */
	override onStart(context: ServiceContext): void {
		this.context = context;
		this.secrets = new SecretStore(context.storage, "api");
		const config = context.config;
		if (typeof config !== "object" || config === null || Array.isArray(config)) throw new Error('services.api needs "<api>": { "baseUrl", "auth" } for each API, or none.');
		for (const [name, entry] of Object.entries(config)) {
			const where = `services.api: "${name}"`;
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
				if (!context.agents.some((running) => running.name === agent)) throw new Error(`agents.${agent}.services.api.${name} in agentx.json names an agent agentx serve does not run.`);
				try {
					scopes.set(agent, scopeOf(fields(scope)));
				} catch (error) {
					throw new Error(`agents.${agent}.services.api.${name} in agentx.json: ${(error as Error).message}`);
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
		return askSecret("api", this.secrets, this.context, request, given.name, use);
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

	// 200 with the API's status and body, whatever the status, so the agent reads a refusal as the API gave it; 400 for a call the service does not
	// make; 502 when the API cannot be reached.
	private async call({ params, agent, body, thread, workflow }: AgentRequest): Promise<ApiResponse> {
		const api = this.apiOf(agent.name, params.api);
		const refused = (why: string): ApiResponse => ({ status: 400, body: { error: `API "${params.api}" was not called: ${why}` } });
		// The same answer for an API there is not and one the agent may not call, so an agent learns of no other's.
		if (api === undefined) return { status: 404, body: { error: `You have no API "${params.api}": agentx.json lists none of that name for you, and no secret of that name was submitted for an API of yours.` } };
		if (api.secret === undefined) return refused(`its secret, services.api.${params.api}.auth.secret in agentx.json, has no value: the project's developer sets it in agentx/.env.`);
		const given = jsonBody(body);
		if (given === undefined) return { status: 400, body: { error: 'The body must be JSON: { "path", "method"?, "body"?, "files"? }.' } };
		const { path, files = {} } = given;
		if (typeof path !== "string") return refused('"path" is missing.');
		if (typeof files !== "object" || files === null || Array.isArray(files)) return refused('"files" is { "<field>": "<path>" }.');
		const sends = given.body !== undefined || Object.keys(files).length > 0;
		const method = given.method ?? (sends ? "POST" : "GET");
		if (typeof method !== "string" || !methods.includes(method)) return refused(`"method" is one of ${methods.join(", ")}.`);
		if (api.methods !== "*" && !api.methods.includes(method)) return refused(`this agent may call it only with ${api.methods.join(", ")}.`);
		if (sends && method === "GET") return refused("a GET has no body.");
		if (Object.keys(files).length > 0 && given.body !== undefined && (typeof given.body !== "object" || given.body === null || Array.isArray(given.body))) return refused('with "files", "body" is an object: the form\'s other fields.');
		// The address as it will be requested, so a path cannot lead out of the API, or out of a path it may call, with "..", whatever its spelling.
		const base = new URL(api.baseUrl);
		const below = base.pathname.replace(/\/$/, "");
		const address = `${api.baseUrl}/${path.replace(/^\/+/, "")}`;
		const url = URL.canParse(address) ? new URL(address) : undefined;
		if (url === undefined || url.origin !== base.origin || !url.pathname.startsWith(`${below}/`)) return refused(`"${path}" is not a path below ${api.baseUrl}.`);
		const relative = trimmed(url.pathname.slice(below.length));
		// The web app decodes a segment, so an encoded slash in one, such as "ops/tracker/..%2fbilling", would reach a path the scope does not grant.
		if (api.web && /%2f|%5c/i.test(url.pathname)) return refused(`"${path}" holds an encoded / or \\, which no path of the web app's has.`);
		if (api.paths !== undefined && !api.paths.some((allowed) => pathAllows(allowed, relative))) {
			return refused(`this agent may call only ${api.paths.map((one) => `"${one}"`).join(", ")} below ${api.baseUrl}.`);
		}
		let sent: Payload | undefined;
		try {
			sent = await payload(agent, given.body, files as Record<string, unknown>);
		} catch (error) {
			return refused((error as Error).message);
		}
		let response: Response;
		try {
			response = await fetch(url, {
				method,
				headers: {
					...(sent === undefined ? {} : { "content-type": sent.type }),
					...Object.fromEntries([authHeader(api.auth, api.secret, sent?.bytes ?? "")]),
					// Who calls, for the web app alone: the agent, by its token; its thread and workflow, as its call names them.
					...(api.web ? { "agentx-agent": agent.name, "agentx-thread": thread, ...(workflow === undefined ? {} : { "agentx-workflow": workflow }) } : {}),
				},
				body: sent?.bytes,
				// A redirect could carry the authentication to another address.
				redirect: "error",
				signal: AbortSignal.timeout(timeoutMs),
			});
		} catch (error) {
			if (api.web && ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code === "ECONNREFUSED") {
				return { status: 502, body: { error: `The web app does not answer at ${base.origin}, ports.web in agentx.json: it is not running, so a person starts it.` } };
			}
			return { status: 502, body: { error: `API "${params.api}" could not be reached: ${(error as Error).name === "TimeoutError" ? `it did not answer in ${timeoutMs / 1000} s` : (error as Error).message}.` } };
		}
		const answer = await response.text();
		let parsed: unknown = answer;
		try {
			parsed = JSON.parse(answer);
		} catch {
			// Not JSON: the text as it is.
		}
		// The web app's list of its operations: only those the agent may call.
		if (api.web && method === "GET" && relative === "ops" && response.ok) parsed = { operations: grantedOperations(parsed, api) };
		return { status: 200, body: { status: response.status, body: parsed } };
	}
}

// A request's body as it is sent, and signed, and its content type.
interface Payload {
	bytes: Uint8Array<ArrayBuffer>;
	type: string;
}

// The body of a call: `body` as JSON; with files, a form with each field of `body` and each file, read from the agent's directory or storage.
async function payload(agent: ServiceAgent, body: unknown, files: Record<string, unknown>): Promise<Payload | undefined> {
	if (Object.keys(files).length === 0) return body === undefined ? undefined : { bytes: new TextEncoder().encode(JSON.stringify(body)), type: "application/json" };
	const form = new FormData();
	for (const [name, value] of Object.entries(fields(body))) form.append(name, typeof value === "object" && value !== null ? JSON.stringify(value) : String(value));
	for (const [name, path] of Object.entries(files)) {
		const real = agentFile(agent, String(path));
		form.append(name, await openAsBlob(real), basename(real));
	}
	// Made once, so an HMAC signs the very bytes sent, with the form's boundary.
	const made = new Request("http://localhost/", { method: "POST", body: form });
	return { bytes: new Uint8Array(await made.arrayBuffer()), type: made.headers.get("content-type") ?? "multipart/form-data" };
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

// Of `answer`, the web app's `{ operations: [{ name, ... }] }`, the operations the agent's scope lets it run: those whose path, `ops/<name>`, its
// paths allow, each one without paths; none when its methods leave out POST, which runs one; and none of an answer of another shape.
function grantedOperations(answer: unknown, { paths, methods: allowed }: Scope): unknown[] {
	const { operations } = fields(answer);
	if (!Array.isArray(operations) || (allowed !== "*" && !allowed.includes("POST"))) return [];
	return operations.filter((operation: unknown) => {
		const { name } = fields(operation);
		return typeof name === "string" && (paths === undefined || paths.some((allowed) => pathAllows(allowed, trimmed(`ops/${name}`))));
	});
}

// Whether `allowed`, a path an API's scope lists, takes `path`: the same path, or, for `<path>/*`, any path below it. Both without the slashes around them.
const pathAllows = (allowed: string, path: string) => (allowed.endsWith("/*") ? path.startsWith(`${trimmed(allowed.slice(0, -2))}/`) : allowed === path);

// A path below the base URL, without the slashes around it.
const trimmed = (path: string) => path.replace(/^\/+|\/+$/g, "");
