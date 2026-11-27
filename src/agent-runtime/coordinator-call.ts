// Calls the coordinator from inside an agent: its services' agent routes, such as the relay's send or Telegram's Bot API. The coordinator writes its
// address and a token of the agent's own into the agent's storage at each start, so every process of the agent finds it there, in a sandbox too, and
// holds no credential of an outside service: the service adds it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { storageOf } from "./storage.js";

/** Where the coordinator is reached, and the agent's token for it. */
export interface Connection {
	url: string;
	token: string;
}

/** The file of the agent's connection to the coordinator, in its storage folder `storage`: `storageOf` inside the agent, `centralStorage` in the coordinator. */
export const connectionFile = (storage: string) => join(storage, "coordinator.json");

/** The headers of a call that name the thread it comes from, and the workflow, when one calls. */
export const threadHeader = "agentx-thread";
export const workflowHeader = "agentx-workflow";

/** Who in the agent calls: its thread, and its workflow when one does. */
export interface Caller {
	thread?: string;
	workflow?: string;
}

/** The agent's connection to the coordinator, from its storage. Throws when agentx serve has written none. */
export const connectionOf = (agentRoot: string) => JSON.parse(readFileSync(connectionFile(storageOf(agentRoot)), "utf8")) as Connection;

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
		const connection = connectionOf(agentRoot);
		response = await fetch(`${connection.url}/${path}`, {
			method,
			headers: { authorization: `Bearer ${connection.token}`, "content-type": "application/json", ...(thread === undefined ? {} : { [threadHeader]: thread }), ...(workflow === undefined ? {} : { [workflowHeader]: workflow }) },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (error) {
		// No connection file, or nothing listens where it says.
		throw new Error((error as Error).name === "TimeoutError" ? `The coordinator did not answer /${path} in ${timeoutMs / 1000} s.` : notRunning);
	}
	const answer = (await response.json().catch(() => undefined)) as { error?: unknown } | undefined;
	if (!response.ok) throw new Error(typeof answer?.error === "string" ? answer.error : `The coordinator answered ${response.status} to /${path}.`);
	return answer;
}

/** Calls the route `route` of the service `service`, as `GET /agent/routes` lists it, with `body`, and resolves to its answer. */
export const callService = (agentRoot: string, service: string, route: string, body: unknown = {}, caller?: Caller) => callCoordinator(agentRoot, "POST", `services/${service}/${route}`, body, caller);
