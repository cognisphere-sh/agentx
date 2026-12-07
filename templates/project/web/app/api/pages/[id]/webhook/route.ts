// POST /api/pages/<id>/webhook: a page's call to one of its webhooks, which its shell posts for the frame. The page must be on, the
// viewer allowed to see it and the webhook one of the page's; then agentx's webhooks service delivers the data to the page's agent
// as an event that says who had the page open.
import { currentUser } from "../../../../../lib/access.ts";
import { CoordinatorError, callCoordinator } from "../../../../../lib/coordinator.ts";
import { callName } from "../../../../../lib/page-document.ts";
import { pageAccess } from "../../../../../lib/pages.ts";
import { overLimit } from "../../../../../lib/rate-limit.ts";

// A call's body: a name and data a page's form would send, not files.
const maxBody = 64 * 1024;
// Per page and per client address: enough for a person, too few to flood the agent with events.
const callsPerMinute = 10;

function answer(status: number, error: string): Response {
	return Response.json({ error }, { status });
}

// Only the app's own pages post here: the shell, on the app's origin. A sandboxed frame's Origin is "null", another site's is
// its own. Behind Caddy, the host the person used is X-Forwarded-Host, which only Caddy can set (the app listens on 127.0.0.1).
function sameOrigin(request: Request): boolean {
	const origin = request.headers.get("origin");
	const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
	if (!origin || origin === "null" || !host) return false;
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}

// The client's address: Caddy's X-Forwarded-For, whose first entry is the client, else the one Next sets.
function clientAddress(request: Request): string {
	return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

// The body, or null when it is over the limit, read no further than that.
async function readBody(request: Request): Promise<string | null> {
	if (Number(request.headers.get("content-length") ?? 0) > maxBody) return null;
	if (!request.body) return "";
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (let read = await reader.read(); !read.done; read = await reader.read()) {
		size += read.value.byteLength;
		if (size > maxBody) {
			await reader.cancel();
			return null;
		}
		chunks.push(read.value);
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** Takes { name, data } and answers { ok: true, event }, or { error } with its status. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await params;
	if (!sameOrigin(request)) return answer(403, "Calls come from the app's own pages.");
	if (overLimit(`${id} ${clientAddress(request)}`, callsPerMinute, 60_000)) return answer(429, "Too many calls from this page. Wait a minute, then try again.");
	const text = await readBody(request);
	if (text === null) return answer(413, `A call is ${maxBody / 1024} KB at most.`);
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return answer(400, 'The body is JSON: { "name", "data" }.');
	}
	const { name, data } = (body ?? {}) as { name?: unknown; data?: unknown };
	if (typeof name !== "string" || !callName.test(name)) return answer(400, "A webhook's name is letters, digits and dashes.");

	// A page that is not there, or is turned off, as /pages/<id> answers it: the same 404 for both, so neither tells them apart.
	const access = await pageAccess(id);
	if (access.verdict !== "ok") {
		if (access.verdict === "missing") return answer(404, "This page is no longer available.");
		return access.verdict === "sign in" ? answer(401, "Sign in to use this page.") : answer(403, "You may not see this page.");
	}
	// After the viewer, so one who may not see the page learns nothing of its webhooks.
	const { page } = access;
	if (!page.webhooks.includes(name)) return answer(404, `This page has no webhook "${name}".`);

	const user = await currentUser();
	try {
		const viewer = user && { id: user.id, name: user.name, email: user.email };
		const { event } = await callCoordinator<{ event: string }>("services/webhooks/page", {
			agent: page.agent,
			name,
			page: { id: page.id, title: page.title },
			data: data ?? null,
			user: viewer,
		});
		return Response.json({ ok: true, event });
	} catch (error) {
		// The webhooks service's own words, so the page's script can say why: data it refuses (400), or a webhook the agent deleted
		// since the page listed it (404).
		if (error instanceof CoordinatorError && (error.status === 400 || error.status === 404)) return answer(error.status, error.reason);
		// The reason is for the developer, in the log; the person learns only that the agent did not get it.
		console.error(`/api/pages/${id}/webhook:`, error);
		return answer(502, "The agent could not take the call. Try again later.");
	}
}
