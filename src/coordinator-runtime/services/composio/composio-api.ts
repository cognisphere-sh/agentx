// Calls to Composio's REST API with the project's key, which only the coordinator holds: for the agents' sessions and triggers, and the project's webhook.

/** Composio's API. COMPOSIO_BASE_URL points elsewhere, such as at a fake in tests. */
export const composioBase = () => process.env.COMPOSIO_BASE_URL ?? "https://backend.composio.dev";

/** Composio's answer: its status, and its JSON body, `{}` when it has none. Composio gives an error as text or as an object with its message. */
export interface Answered<T> {
	ok: boolean;
	status: number;
	answer: Partial<T> & { error?: string | { message?: string } | null };
}

/** Calls `path` of Composio's API with `method`, the key `key` and the JSON `body`. Throws only when Composio cannot be reached. */
export async function composioCall<T>(key: string, method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Answered<T>> {
	const response = await fetch(new URL(path, composioBase()), {
		method,
		headers: { "x-api-key": key, "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal,
	}).catch((error: unknown) => {
		throw new Error(`Composio could not be reached: ${error instanceof Error ? error.message : String(error)}.`);
	});
	return { ok: response.ok, status: response.status, answer: (await response.json().catch(() => ({}))) as Answered<T>["answer"] };
}

// How long a call that `composioAnswer` makes may take.
const timeoutMs = 30_000;

/** Calls `path` of Composio's API as `composioCall` does, and resolves to Composio's answer. Throws why Composio refused. */
export async function composioAnswer<T>(key: string, method: string, path: string, body?: unknown): Promise<Partial<T>> {
	const answered = await composioCall<T>(key, method, path, body, AbortSignal.timeout(timeoutMs));
	if (!answered.ok) throw new Error(refusal(answered));
	return answered.answer;
}

/** Why Composio refused a call: its status, with its message when it gave one. */
export function refusal({ status, answer }: Answered<unknown>): string {
	const message = typeof answer.error === "object" && answer.error !== null ? answer.error.message : undefined;
	return `Composio answered ${status}${message ? `: ${message}` : ""}.`;
}
