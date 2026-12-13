// Calls a private route of agentx serve, the coordinator, with the API token, from the server only; and reads .api.json, in which agentx serve
// writes, at each start, its address, the token, and the secret with which it calls the web app for an agent (agent-call.ts).
import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { storageDir } from "./storage.ts";

/** A call the coordinator answered with an error, with its status and its reason. */
export class CoordinatorError extends Error {
	readonly status: number;
	/** The coordinator's reason alone, without the route, to pass on to a person. */
	readonly reason: string;

	constructor(message: string, status: number, reason: string) {
		super(message);
		this.status = status;
		this.reason = reason;
	}
}

/** What agentx serve wrote in .api.json: its address, the API token when there is one, its secret, and the bucket's public address. */
type ApiFile = { url: string; token?: string; secret: string; bucketPublicUrl?: string };

/** .api.json, or null before agentx serve first started. Read at each call: agentx serve writes it at each start, with a new secret, and its port may change. */
export function apiFile(): ApiFile | null {
	try {
		return JSON.parse(readFileSync(join(storageDir, ".api.json"), "utf8")) as ApiFile;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		return null;
	}
}

function address(): { url: string; token: string } {
	const file = apiFile();
	if (file?.token) return { url: file.url, token: file.token };
	throw new Error(
		"agentx/storage/web/.api.json has no API token: agentx serve has not started since the project was made, or AGENTX_API_TOKEN is not set in agentx/.env.",
	);
}

/** The address under which the bucket's public files are, such as https://files.example.com/data, when the bucket has one. */
export function bucketPublicUrl(): string | undefined {
	return apiFile()?.bucketPublicUrl;
}

/** POSTs a JSON body to a route of agentx serve, such as "services/bucket/web/list", and answers its JSON. */
export function callCoordinator<T>(route: string, body: object): Promise<T> {
	return postToCoordinator<T>(route, JSON.stringify(body), { "content-type": "application/json" });
}

/** POSTs `body` as it is, with `headers`, such as a page's form, to a route of agentx serve, and answers its JSON. */
export function postToCoordinator<T>(route: string, body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string>): Promise<T> {
	return askCoordinator<T>(route, { method: "POST", headers, body });
}

/** GETs a route of agentx serve, such as "models", and answers its JSON. */
export function getFromCoordinator<T>(route: string): Promise<T> {
	return askCoordinator<T>(route, { method: "GET", headers: {} });
}

async function askCoordinator<T>(route: string, request: { method: string; headers: Record<string, string>; body?: string | Uint8Array<ArrayBuffer> }): Promise<T> {
	const { url, token } = address();
	let response: Response;
	try {
		response = await fetch(`${url}/${route}`, { ...request, headers: { ...request.headers, authorization: `Bearer ${token}` } });
	} catch (error) {
		throw new Error(`agentx serve does not answer at ${url}: is it running?`, { cause: error });
	}
	const answer = (await response.json().catch(() => ({}))) as { error?: string };
	if (!response.ok) {
		const reason = answer.error ?? response.statusText;
		throw new CoordinatorError(`agentx serve answered ${response.status} to ${route}: ${reason}`, response.status, reason);
	}
	return answer as T;
}
