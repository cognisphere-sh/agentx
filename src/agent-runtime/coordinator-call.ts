// Calls the coordinator from inside an agent: its services' agent routes, such as the relay's send or Telegram's Bot API, at the address and with
// the token of the agent's agent.json. The agent holds no credential of an outside service: the service adds it.

import { readAgentConfig } from "../contract/agent-config.js";
import { servicePath, threadHeader, workflowHeader } from "../contract/service-call.js";

/** Who in the agent calls: its thread, and its workflow when one does. */
export interface Caller {
	thread?: string;
	workflow?: string;
}

// A call may run a tool that takes long, such as an upload; the caller's own time limit bounds it too.
const timeoutMs = 120_000;

const notRunning = "agentx serve is not running for this project, so its services cannot be called: a person starts it with agentx serve or agentx dev.";

/**
 * Calls the coordinator's route `path` as the agent in `agentRoot`, with `body` as JSON, and resolves to its answer. The call names the thread it
 * comes from, `caller`'s, so a route can answer that thread. Throws the route's error when it refuses, and when the coordinator
 * is not running.
 */
export async function callCoordinator(agentRoot: string, method: "GET" | "POST", path: string, body?: unknown, caller: Caller = {}): Promise<unknown> {
	let response: Response;
	const { thread, workflow } = caller;
	try {
		const config = readAgentConfig(agentRoot);
		response = await fetch(`${config.url}/${path}`, {
			method,
			headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json", ...(thread === undefined ? {} : { [threadHeader]: thread }), ...(workflow === undefined ? {} : { [workflowHeader]: workflow }) },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (error) {
		// No config file, or nothing listens where it says.
		throw new Error((error as Error).name === "TimeoutError" ? `The coordinator did not answer /${path} in ${timeoutMs / 1000} s.` : notRunning);
	}
	const answer = (await response.json().catch(() => undefined)) as { error?: unknown } | undefined;
	if (!response.ok) throw new Error(typeof answer?.error === "string" ? answer.error : `The coordinator answered ${response.status} to /${path}.`);
	return answer;
}

/** Calls the route `route` of the service `service`, as `GET /agent/routes` lists it, with `body`, and resolves to its answer. */
export const callService = (agentRoot: string, service: string, route: string, body: unknown = {}, caller?: Caller) => callCoordinator(agentRoot, "POST", servicePath(service, route), body, caller);
