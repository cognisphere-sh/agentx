// The coordinator's API server: one HTTP server for the coordinator's own routes and every service's, each declared as a Route. A private route needs
// the API token, which only the project's own systems hold, such as the web app's server. A public route is open: one that must know its caller, such
// as a webhook, checks the caller's signature or token itself. An agent route is for the project's agents: each calls with the token the coordinator
// made for it, which names it. People are never authenticated here: the web app does that, and calls with the API token.

import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isThreadId, nameRule } from "../contract/event-and-inbox.js";
import type { ServiceAgent } from "./agents/agent.js";

// What every route has.
interface RouteBase {
	/** Its method; `*` for any. */
	method: "GET" | "POST" | "*";
	/**
	 * Its path, such as `submit/:token`; a segment that starts with `:` is a parameter, and a last segment `*` takes the rest of the path, none or
	 * more segments, as the parameter `*`, as it was sent. A service's routes are below `services/<name>/`.
	 */
	path: string;
	/**
	 * Who may call it. `private`, the default: the project's own systems, with the API token. `public`: anyone; a webhook checks its caller itself.
	 * `agent`: an agent of the project, with its own token; the request names it in `agent`.
	 */
	access?: "private" | "public" | "agent";
	/** What it does, in a line, for `GET /routes`. */
	summary: string;
	/** The largest body of a request, in bytes, decided before the body is read, such as by a token in the path; `maxBody` without it. */
	maxBody?(request: Omit<ApiRequest, "body">): number;
}

/**
 * A route of the API, the coordinator's or a service's. An `agent` route's request names the agent that calls. A `stream` route, an agent's, gets the
 * request and the response as they are, its body unread, and answers on the response itself, or with an ApiResponse before it has.
 */
export type Route = RouteBase &
	(
		| { access?: "private" | "public"; stream?: undefined; handle(request: ApiRequest): ApiResponse | Promise<ApiResponse> }
		| { access: "agent"; stream?: undefined; handle(request: AgentRequest): ApiResponse | Promise<ApiResponse> }
		| { access: "agent"; stream: true; handle(request: AgentStream): Promise<ApiResponse | undefined> }
	);

/** A request, with the parameters its route's path names. */
export interface ApiRequest {
	params: Record<string, string>;
	/** The parameters after the path's `?`. */
	query: URLSearchParams;
	headers: IncomingHttpHeaders;
	body: Buffer<ArrayBuffer>;
}

/** A request to an `agent` route. The thread and the workflow are the agent's word, as its body is. */
export interface AgentRequest extends ApiRequest {
	/** The agent that calls, by its token. */
	agent: ServiceAgent;
	/** The agent's thread the call comes from; `main` when the call names none. */
	thread: string;
	/** The agent's workflow that calls, when one does. */
	workflow?: string;
}

/** A request to a `stream` route: the agent's request as it came, and the response to answer it on. */
export interface AgentStream extends Omit<AgentRequest, "body"> {
	incoming: IncomingMessage;
	outgoing: ServerResponse;
}

/** An answer, sent as JSON, or with `type` as the text it is. */
export interface ApiResponse {
	status: number;
	body?: unknown;
	/** The content type of a body that is text sent as it is, such as a page; without it the body is sent as JSON. */
	type?: string;
}

/** The answer for a route that is not there; a route gives it too to a caller that must not learn it is there. */
export const notFound: ApiResponse = { status: 404, body: { error: "Not found." } };

/** The answer to a call a route refuses: 400, with why. */
export const refused = (error: string): ApiResponse => ({ status: 400, body: { error } });

/** A megabyte, the unit of a body's limits. */
export const MB = 1024 * 1024;

/** The largest request body a route is given, unless it sets its own. */
export const maxBody = MB;

/** The API server, for the routes it is given. */
export class ApiServer {
	private readonly server: Server = createServer((request, response) => void this.handle(request, response));
	private routes: Route[] = [];
	private token: string | undefined;
	private agents: { agent: ServiceAgent; token: string }[] = [];

	/**
	 * Serves `routes` on 127.0.0.1 at `port`, with `token` as the API token and `agents` with each agent's own; resolves to the address. Without a token,
	 * private routes answer 503.
	 */
	async listen(port: number, routes: Route[], token: string | undefined, agents: { agent: ServiceAgent; token: string }[]): Promise<string> {
		this.routes = routes;
		this.token = token;
		this.agents = agents;
		await new Promise<void>((resolve, reject) => {
			this.server.once("error", reject);
			this.server.listen(port, "127.0.0.1", resolve);
		});
		const address = this.server.address();
		return typeof address === "object" && address !== null ? `http://127.0.0.1:${address.port}` : String(address);
	}

	/** Serves `routes` from now on, in place of those it had. */
	serve(routes: Route[]): void {
		this.routes = routes;
	}

	/** Stops taking requests; resolves when the open ones have ended. */
	close(): Promise<void> {
		return new Promise((resolve) => this.server.close(() => resolve()));
	}

	// Whatever goes wrong answers 500, never ends the coordinator. A log names a route by its pattern, never by its URL, which may hold a webhook's token.
	private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
		try {
			const answer = await this.answer(request, response);
			if (answer === undefined) {
				// A stream route answered on the response itself; any other route that answers nothing has failed.
				if (response.headersSent) return;
				throw new Error("The route answered nothing.");
			}
			const { status, body, type } = answer;
			if (type !== undefined) response.writeHead(status, { "content-type": type, "cache-control": "no-store" }).end(String(body ?? ""));
			else response.writeHead(status, { "content-type": "application/json" }).end(body === undefined ? "" : JSON.stringify(body));
		} catch (error) {
			console.error(`${request.method} request: ${(error as Error).message}`);
			if (!response.headersSent) response.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "The request failed." }));
		}
	}

	private async answer(request: IncomingMessage, response: ServerResponse): Promise<ApiResponse | undefined> {
		const url = new URL(request.url ?? "/", "http://coordinator");
		const segments = url.pathname.split("/").filter(Boolean);
		const matches = this.routes.flatMap((route) => {
			const params = match(route.path, segments, url.pathname);
			return params === undefined ? [] : [{ route, params }];
		});
		if (matches.length === 0) return notFound;
		const found = matches.find(({ route }) => route.method === request.method || route.method === "*");
		if (found === undefined) return { status: 405, body: { error: `Only ${matches.map(({ route }) => route.method).join(", ")}.` } };
		if ((found.route.access ?? "private") === "private") {
			if (this.token === undefined) return { status: 503, body: { error: "No API token is set: set AGENTX_API_TOKEN in agentx/.env." } };
			if (!sameText(request.headers.authorization ?? "", `Bearer ${this.token}`)) return { status: 401, body: { error: "This route needs the API token." } };
		}
		const agent = found.route.access === "agent" ? this.agents.find((one) => sameText(request.headers.authorization ?? "", `Bearer ${one.token}`))?.agent : undefined;
		if (found.route.access === "agent" && agent === undefined) return { status: 401, body: { error: "This route needs an agent's token, which agentx serve gives each agent it runs." } };
		try {
			const head = { params: found.params, query: url.searchParams, headers: request.headers };
			// Who calls an agent route: the agent, which the check above found.
			const who = { agent: agent as ServiceAgent, ...caller(request) };
			if (found.route.stream) {
				const answer = await found.route.handle({ ...head, ...who, incoming: request, outgoing: response });
				// A body the route did not read is read to its end, so its answer reaches the client.
				if (answer !== undefined) request.resume();
				return answer;
			}
			const limit = found.route.maxBody?.(head) ?? maxBody;
			const body = await readBody(request, limit);
			if (body === undefined) return { status: 413, body: { error: `The body is larger than ${limit / MB} MB.` } };
			const asked = { ...head, body };
			return await (found.route.access === "agent" ? found.route.handle({ ...asked, ...who }) : found.route.handle(asked));
		} catch (error) {
			console.error(`${request.method} /${found.route.path}: ${(error as Error).message}`);
			if (!response.headersSent) return { status: 500, body: { error: "The request failed." } };
			response.destroy();
			return undefined;
		}
	}
}

// The thread and the workflow an agent's call names in its headers, each when it is well formed; without a thread, `main`.
function caller(request: IncomingMessage): { thread: string; workflow?: string } {
	const thread = request.headers["agentx-thread"];
	const workflow = request.headers["agentx-workflow"];
	return { thread: isThreadId(thread) ? thread : "main", workflow: typeof workflow === "string" && nameRule.test(workflow) ? workflow : undefined };
}

// The parameters of `pathname`, whose segments are `segments`, by the route path `pattern`, or undefined when it does not match.
function match(pattern: string, segments: string[], pathname: string): Record<string, string> | undefined {
	const parts = pattern.split("/").filter(Boolean);
	const rest = parts.at(-1) === "*";
	if (rest ? segments.length < parts.length - 1 : parts.length !== segments.length) return undefined;
	const params: Record<string, string> = {};
	for (const [i, part] of (rest ? parts.slice(0, -1) : parts).entries()) {
		if (part.startsWith(":")) params[part.slice(1)] = segments[i];
		else if (part !== segments[i]) return undefined;
	}
	// The rest as it was sent, its empty segments too, after the segments the pattern names.
	if (rest) params["*"] = pathname.replace(new RegExp(`^/*(?:[^/]+(?:/+|$)){${parts.length - 1}}`), "");
	return params;
}

/** Whether `a` and `b` are the same text, compared in constant time, so the answer's timing tells nothing of a token. */
export function sameText(a: string, b: string): boolean {
	const digest = (text: string) => createHash("sha256").update(text).digest();
	return timingSafeEqual(digest(a), digest(b));
}

/** The request's body, or undefined when it is larger than `limit`. It is read to its end either way, so the answer reaches the client. */
export async function readBody(request: IncomingMessage, limit: number): Promise<Buffer<ArrayBuffer> | undefined> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size <= limit) chunks.push(chunk);
	}
	return size > limit ? undefined : Buffer.concat(chunks);
}

/** The JSON object a request's body holds, or undefined when it is not one. */
export function jsonBody(body: Buffer): Record<string, unknown> | undefined {
	try {
		const value = JSON.parse(body.toString("utf8")) as unknown;
		return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
	} catch {
		return undefined;
	}
}
