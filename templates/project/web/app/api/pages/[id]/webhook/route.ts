// POST /api/pages/<id>/webhook: a page's call to one of its webhooks, which its shell posts for the frame. The page must be on, the
// viewer allowed to see it and the webhook one of the page's; then agentx's webhooks service delivers the data to the page's agent
// as an event that says who had the page open. A page's form comes as multipart, with its files, and goes on as it came.
import { currentUser } from "../../../../../lib/access.ts";
import { CoordinatorError, postToCoordinator } from "../../../../../lib/coordinator.ts";
import { callName } from "../../../../../lib/page-document.ts";
import { pageAccess } from "../../../../../lib/pages.ts";
import { clientAddress, overLimit } from "../../../../../lib/rate-limit.ts";

// A call's body, in JSON: a name and data a page's script would send.
const maxBody = 64 * 1024;
// A page's form, with its files: as much as agentx's webhooks service takes of one, 25 MB of files and 1 MB of the rest.
const maxForm = 26 * 1024 * 1024;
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

// The body, or null when it is over `limit`, read no further than that.
async function readBody(request: Request, limit: number): Promise<Buffer<ArrayBuffer> | null> {
	if (Number(request.headers.get("content-length") ?? 0) > limit) return null;
	if (!request.body) return Buffer.alloc(0);
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (let read = await reader.read(); !read.done; read = await reader.read()) {
		size += read.value.byteLength;
		if (size > limit) {
			await reader.cancel();
			return null;
		}
		chunks.push(read.value);
	}
	return Buffer.concat(chunks);
}

/** Takes { name, data }, or a form with ?name=, and answers { ok: true, event }, with the agent's answer for a webhook that waits for its workflow's, or { error } with its status. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
	const { id } = await params;
	if (!sameOrigin(request)) return answer(403, "Calls come from the app's own pages.");
	if (overLimit(`${id} ${clientAddress(request.headers)}`, callsPerMinute, 60_000)) return answer(429, "Too many calls from this page. Wait a minute, then try again.");
	const type = request.headers.get("content-type") ?? "";
	const isForm = /^multipart\/form-data\b/i.test(type);
	// A form's name is in its URL, so its body is read only once its page and webhook are checked: no one makes the app hold a form
	// for a page that cannot take it.
	let body: unknown = { name: new URL(request.url).searchParams.get("name") };
	if (!isForm) {
		const text = await readBody(request, maxBody);
		if (text === null) return answer(413, `A call is ${maxBody / 1024} KB at most.`);
		try {
			body = JSON.parse(text.toString("utf8"));
		} catch {
			return answer(400, 'The body is JSON: { "name", "data" }.');
		}
	}
	const { name, data } = (body ?? {}) as { name?: unknown; data?: unknown };
	if (typeof name !== "string" || !callName.test(name)) return answer(400, "A webhook's name is letters, digits and dashes.");

	// A page that is not there, or is turned off, as /pages/<id> answers it: the same 404 for both, so neither tells them apart.
	const access = await pageAccess(id);
	if (access.verdict !== "ok") {
		if (access.verdict === "missing") return answer(404, "This page is no longer available.");
		if (access.verdict === "password") return answer(401, "Enter the page's password first.");
		return access.verdict === "sign in" ? answer(401, "Sign in to use this page.") : answer(403, "You may not see this page.");
	}
	// After the viewer, so one who may not see the page learns nothing of its webhooks.
	const { page } = access;
	if (!page.webhooks.includes(name)) return answer(404, `This page has no webhook "${name}".`);

	let form: Buffer<ArrayBuffer> | null = null;
	if (isForm) {
		form = await readBody(request, maxForm);
		if (form === null) return answer(413, `A form is ${maxForm / 1024 / 1024} MB at most.`);
	}
	const user = await currentUser();
	try {
		const viewer = user && { id: user.id, name: user.name, email: user.email };
		const call = { agent: page.agent, name, page: { id: page.id, title: page.title }, user: viewer };
		// The call in a header, as base64url JSON, as a header holds no line breaks and only ASCII; the page's form as it came, or its data as JSON.
		const { event, status, answer } = await postToCoordinator<{ event: string; status?: number; answer?: unknown }>("services/webhooks/page", form ?? JSON.stringify(data ?? null), {
			"content-type": form ? type : "application/json",
			"agentx-call": Buffer.from(JSON.stringify(call)).toString("base64url"),
		});
		// Without status and answer when the webhook does not wait, as JSON leaves out what is undefined.
		return Response.json({ ok: true, event, status, answer });
	} catch (error) {
		// The webhooks service's own words, so the page's script can say why: data it refuses (400), a webhook the agent deleted
		// since the page listed it (404), files too many or too large (413) or of a type the webhook does not take (415); and for a webhook
		// that waits for its workflow's answer, a run that failed or gave none (502), or no answer in time (504).
		if (error instanceof CoordinatorError && [400, 404, 413, 415, 502, 504].includes(error.status)) return answer(error.status, error.reason);
		// The reason is for the developer, in the log; the person learns only that the agent did not get it.
		console.error(`/api/pages/${id}/webhook:`, error);
		return answer(502, "The agent could not take the call. Try again later.");
	}
}
