// How an agent gets a secret it must never hold from a person: the service that keeps it asks for it with `askSecret`, which answers a link, good
// once and for a day, and serves the page at the link with `secretRoutes`. The page shows who asks, for what, and the only place the secret goes;
// opening it changes nothing, so a chat's preview does not use the link up. Once a person submits, the agent's thread hears of it.

import { type AgentRequest, type ApiRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { agentxPath } from "../../project/project-config.js";
import type { SecretRequest, SecretStore } from "./secret-store.js";
import type { ServiceContext } from "../service.js";

// The longest secret the page takes.
const maxLength = 10_000;

/** What a service's page says of a secret's use. */
export interface SecretUse<Use> {
	/** Where the secret goes, for the person, as HTML made of escaped text. */
	where(request: SecretRequest<Use>): string;
	/** What the submitted secret changes, for the agent. */
	submitted(request: SecretRequest<Use>): string;
}

/** Everything on a page that an agent wrote is text, never markup. */
export const escaped = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/** A request for a secret that is refused, and why. */
export const notAsked = (why: string): ApiResponse => ({ status: 400, body: { error: `The secret was not asked for: ${why}` } });

/**
 * Asks a person for the secret `name` of the calling agent, for `use`, kept in `store` of the service `service`: `{ description, thread? }` in the
 * call's body says what it is and where the person finds it, and which thread hears when it is submitted. Answers the link for the person, or why not.
 */
export function askSecret<Use>(service: string, store: SecretStore<Use>, context: ServiceContext, { agent, thread: caller, body }: AgentRequest, name: string, use: Use): ApiResponse {
	const { description, thread = caller } = jsonBody(body) ?? {};
	if (typeof description !== "string" || description.trim() === "") return notAsked('"description" says what the secret is and where the person finds it.');
	if (typeof thread !== "string" || thread === "") return notAsked('"thread" is the thread of yours that hears when it is submitted.');
	if (context.publicUrl === undefined) return notAsked("the project has no public address, so a person could not open the link: only your developer can give it one.");
	const token = store.request(agent.name, { name, description: description.trim(), use, thread });
	return { status: 200, body: { url: `${context.publicUrl}${agentxPath}/services/${service}/submit/${token}` } };
}

/** The routes of the page, for the service whose `store` and `context` they read once it has started. */
export function secretRoutes<Use>(store: () => SecretStore<Use>, context: () => ServiceContext, use: SecretUse<Use>): Route[] {
	const form = (request: SecretRequest<Use>) =>
		`<p>The agent <b>${escaped(request.agent)}</b> asks for the secret <b>${escaped(request.name)}</b>:</p><p>${escaped(request.description)}</p>${use.where(request)}<p>The agent never sees the secret.</p><form method="post"><label>The secret<br><input type="password" name="value" autocomplete="off" required autofocus></label><button type="submit">Save</button></form>`;
	const show = (token: string): ApiResponse => {
		const request = store().pending(token);
		return request === undefined ? gone : page(200, `A secret for ${request.agent}`, form(request));
	};
	const submit = ({ params, body }: ApiRequest): ApiResponse => {
		const value = new URLSearchParams(body.toString("utf8")).get("value")?.trim() ?? "";
		const waiting = store().pending(params.token);
		if (waiting === undefined) return gone;
		if (value === "" || value.length > maxLength) return page(400, `A secret for ${waiting.agent}`, `<p class="error">Enter the secret, of at most ${maxLength} characters.</p>${form(waiting)}`);
		const request = store().submit(params.token, value);
		if (request === undefined) return gone;
		try {
			context().deliver(request.agent, {
				threadId: request.thread,
				key: `secret:${request.name}:${request.expires}`,
				content: `A person submitted the secret \`${request.name}\` you asked for (${request.description}). ${use.submitted(request)}`,
				metadata: { source: "secret", secret: request.name },
			});
		} catch (error) {
			console.error(`${request.agent} could not be told that secret ${request.name} was submitted: ${(error as Error).message}`);
		}
		return page(200, "Saved", `<p>The secret <b>${escaped(request.name)}</b> is saved, and ${escaped(request.agent)} is told. You can close this page.</p>`);
	};
	return [
		{ method: "GET", path: "submit/:token", access: "public", summary: "The page a person submits a secret on, by the link an agent was given.", handle: ({ params }) => show(params.token) },
		{ method: "POST", path: "submit/:token", access: "public", summary: "Takes the secret a person submits on the page.", handle: submit },
	];
}

function page(status: number, title: string, content: string): ApiResponse {
	const style = "body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}.where{font-size:1.4rem;font-weight:700;word-break:break-all}.error{color:#b00020}input{width:100%;font:inherit;padding:.5rem;box-sizing:border-box}button{font:inherit;padding:.5rem 1.2rem;margin-top:1rem}";
	return { status, type: "text/html; charset=utf-8", body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escaped(title)}</title><style>${style}</style></head><body><h1>${escaped(title)}</h1>${content}</body></html>` };
}

const gone = page(404, "This link does not work", "<p>It was used already, or is older than a day. Ask the agent for a new one.</p>");
