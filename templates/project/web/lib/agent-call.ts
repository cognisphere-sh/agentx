// Who calls the web app for an agent. agentx's proxy service passes an agent's call to an API route of the web app with the secret agentx serve
// made at its start as a bearer token, and names the agent, its thread and its workflow in headers. Anyone who reaches the app can send those
// headers, so they count only with the secret.
import { timingSafeEqual } from "node:crypto";
import { apiFile } from "./coordinator.ts";

/** An agent calling through agentx's proxy service: its name, which agentx proved; the thread and the workflow its call names, which are its word. */
export type Caller = { agent: string; thread: string; workflow?: string };

/** The agent that calls, or null for any other request, such as a person's. A route an agent may call checks it, as a page checks its user. */
export function agentCaller(request: Request): Caller | null {
	const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
	const agent = request.headers.get("agentx-agent");
	if (given === undefined || !agent) return null;
	const secret = apiFile()?.secret;
	if (typeof secret !== "string" || secret === "" || !same(given, secret)) return null;
	return { agent, thread: request.headers.get("agentx-thread") ?? "main", workflow: request.headers.get("agentx-workflow") ?? undefined };
}

// In constant time, so how long the check takes tells nothing of the secret.
function same(given: string, secret: string): boolean {
	const [a, b] = [Buffer.from(given), Buffer.from(secret)];
	return a.length === b.length && timingSafeEqual(a, b);
}
