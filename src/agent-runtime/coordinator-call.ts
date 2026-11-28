// Calls the coordinator from inside an agent: its services' agent routes, such as the relay's send or Telegram's Bot API. The coordinator writes its
// address and a token of the agent's own into the agent's storage at each start, so every process of the agent finds it there, in a sandbox too, and
// holds no credential of an outside service: the service adds it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { storageOf } from "./storage.js";

/** What the coordinator gives the agent at each start: where it is reached, the agent's token for it, the agents it may send events to, the variables of its processes, and the limits of its process. */
export interface AgentConfig {
	url: string;
	token: string;
	canSendTo: { name: string; description: string }[];
	env: Record<string, string>;
	runner: RunnerLimits;
}

/** How much the agent's process does at once and how long it waits. */
export interface RunnerLimits {
	/** Pi threads that run at once. */
	maxThreads: number;
	/** A Pi process that writes nothing this many seconds is stopped. */
	stallSeconds: number;
}

/** The file the coordinator writes it to, in the agent's storage folder `storage`: `storageOf` inside the agent, `centralStorage` in the coordinator. */
export const agentConfigFile = (storage: string) => join(storage, "agent.json");

/** The headers of a call that name the thread it comes from, and the workflow, when one calls. */
export const threadHeader = "agentx-thread";
export const workflowHeader = "agentx-workflow";

/** Who in the agent calls: its thread, and its workflow when one does. */
export interface Caller {
	thread?: string;
	workflow?: string;
}

/** What the coordinator gave the agent in `agentRoot`, from its storage. Throws when agentx serve has written none. */
export const agentConfig = (agentRoot: string) => JSON.parse(readFileSync(agentConfigFile(storageOf(agentRoot)), "utf8")) as AgentConfig;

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
		const config = agentConfig(agentRoot);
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
export const callService = (agentRoot: string, service: string, route: string, body: unknown = {}, caller?: Caller) => callCoordinator(agentRoot, "POST", `services/${service}/${route}`, body, caller);
