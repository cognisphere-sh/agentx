// Calls the coordinator from inside an agent: its services' agent routes, such as the relay's send or Telegram's Bot API, and an outside API through
// the proxy service, at the address and with the token of the agent's agent.json. The agent holds no credential of an outside service: the service adds it.

import { readAgentConfig } from "./utils/agent-config.js";

/** Who in the agent calls: its thread, and its workflow when one does. */
export interface Caller {
	thread?: string;
	workflow?: string;
}

// A call may run a tool that takes long, such as an upload; the caller's own time limit bounds it too.
const timeoutMs = 120_000;

const notRunning = "agentx serve is not running for this project, so its services cannot be called: a person starts it with agentx serve or agentx dev.";

// The coordinator's answer to `path`, called as the agent in `agentRoot` from `caller`: its token, and its thread and workflow, so a route can answer
// that thread. Throws when the coordinator is not running; an abort or a time limit of `init`'s, as it is.
async function coordinatorFetch(agentRoot: string, path: string, init: RequestInit, { thread, workflow }: Caller): Promise<Response> {
	const headers = new Headers(init.headers);
	try {
		const config = readAgentConfig(agentRoot);
		headers.set("authorization", `Bearer ${config.token}`);
		if (thread !== undefined) headers.set("agentx-thread", thread);
		if (workflow !== undefined) headers.set("agentx-workflow", workflow);
		return await fetch(`${config.url}/${path}`, { ...init, headers });
	} catch (error) {
		if ((error as Error).name === "AbortError" || (error as Error).name === "TimeoutError") throw error;
		// No config file, or nothing listens where it says.
		throw new Error(notRunning);
	}
}

/**
 * Calls the coordinator's route `path` as the agent in `agentRoot`, with `body` as JSON, and resolves to its answer. The call names the thread it
 * comes from, `caller`'s, so a route can answer that thread. Throws the route's error when it refuses, and when the coordinator
 * is not running.
 */
export async function callCoordinator(agentRoot: string, method: "GET" | "POST", path: string, body?: unknown, caller: Caller = {}): Promise<unknown> {
	const response = await coordinatorFetch(agentRoot, path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }, caller).catch((error: Error) => {
		throw error.name === "TimeoutError" ? new Error(`The coordinator did not answer /${path} in ${timeoutMs / 1000} s.`) : error;
	});
	const answer = (await response.json().catch(() => undefined)) as { error?: unknown } | undefined;
	if (!response.ok) throw new Error(typeof answer?.error === "string" ? answer.error : `The coordinator answered ${response.status} to /${path}.`);
	return answer;
}

/** Calls the route `route` of the service `service`, as `GET /agent/routes` lists it, with `body`, and resolves to its answer. */
export const callService = (agentRoot: string, service: string, route: string, body: unknown = {}, caller?: Caller) => callCoordinator(agentRoot, "POST", `services/${service}/${route}`, body, caller);

/**
 * Calls the outside API `api` through the proxy service as the agent in `agentRoot`: `path` below the API's base URL, with its query, and `init` as
 * fetch takes it, such as a method and a FormData body. Resolves to the API's answer as fetch gives it, whatever its status, or to the proxy's
 * refusal, a 400, 404 or 502 with `{ error }`. Throws when the coordinator is not running.
 */
export const callProxy = (agentRoot: string, api: string, path: string, init: RequestInit = {}, caller: Caller = {}) =>
	coordinatorFetch(agentRoot, `services/proxy/call/${api}/${path.replace(/^\/+/, "")}`, init, caller);
