// The agents' Composio triggers: each makes Composio send an event when something happens in a service, such as a new email, to the project's
// webhook. The project's key reaches every user id of the Composio project, so each call names the calling agent's own user id, and an agent gives
// only a trigger's type and config: never a user id, an account, or where the events go.

import { composioCall, refusal } from "./composio-api.js";

// How long a call to Composio may take.
const timeoutMs = 30_000;

// What goes into a call's path: a dot could lead it to another of Composio's routes.
const word = /^[\w-]+$/;

// The parts of Composio's answers used here.
interface Page<T> {
	items: T[];
	next_cursor: string | null;
}
interface TriggerType {
	slug: string;
	name: string;
	description: string;
	config: unknown;
}
interface Instance {
	id: string;
	user_id: string;
	trigger_name: string;
	trigger_config: unknown;
	connected_account_id: string;
	disabled_at: string | null;
}

/** The trigger types of the toolkit `toolkit`, each with its config's JSON schema, asked with the project's key `key`. */
export async function triggerTypes(key: string, toolkit: unknown) {
	const types = await all<TriggerType>(key, "/api/v3.1/triggers_types", { toolkit_slugs: checked(toolkit, '"toolkit" must be a toolkit\'s slug, such as "gmail".') });
	// Composio also gives each one's instructions and payload: long, and about the toolkit's own setup. The config is what a trigger needs.
	return types.map(({ slug, name, description, config }) => ({ slug, name, description, config }));
}

/** Makes the trigger `slug` with `config` for `userId` on its account for the toolkit; the one it already has with that config, turned on. */
export async function createTrigger(key: string, userId: string, slug: unknown, config: unknown = {}) {
	if (typeof config !== "object" || config === null || Array.isArray(config)) throw new Error('"config" must be an object, as the trigger type\'s config schema says.');
	const path = `/api/v3.1/trigger_instances/${checked(slug, '"slug" must be a trigger type\'s slug, such as "GMAIL_NEW_GMAIL_MESSAGE".')}/upsert`;
	const made = await call<{ trigger_id: string; type: string; fallback_reason: string | null }>(key, "POST", path, { user_id: userId, trigger_config: config });
	return { id: made.trigger_id, type: made.type, ...(made.fallback_reason ? { fallbackReason: made.fallback_reason } : {}) };
}

/** The triggers of `userId`, with whether each is on, as Composio turns one off when its account's login expires; only the trigger `id` when given. */
export async function listTriggers(key: string, userId: string, id?: unknown) {
	const query = { user_ids: userId, show_disabled: "true", ...(id === undefined ? {} : { trigger_ids: checked(id, '"id" must be a trigger\'s id, as triggers/list gives it.') }) };
	const instances = await all<Instance>(key, "/api/v3.1/trigger_instances/active", query);
	// Each trigger's own user id decides, whatever the filter did.
	return instances
		.filter((instance) => instance.user_id === userId)
		.map((instance) => ({ id: instance.id, slug: instance.trigger_name, config: instance.trigger_config, account: instance.connected_account_id, on: instance.disabled_at === null }));
}

/** Deletes the trigger `id` when it is one of `userId`'s. */
export async function deleteTrigger(key: string, userId: string, id: unknown) {
	const [trigger] = await listTriggers(key, userId, id);
	if (trigger === undefined) throw new Error(`You have no Composio trigger ${JSON.stringify(id)}: triggers/list gives your triggers.`);
	await call(key, "DELETE", `/api/v3.1/trigger_instances/manage/${trigger.id}`);
	return { deleted: trigger.id };
}

// Every item of a listing, page by page.
async function all<T>(key: string, path: string, query: Record<string, string>): Promise<T[]> {
	const items: T[] = [];
	let cursor: string | null | undefined;
	do {
		const page = await call<Page<T>>(key, "GET", `${path}?${new URLSearchParams(cursor ? { ...query, cursor } : query)}`);
		items.push(...(page.items ?? []));
		cursor = page.next_cursor;
	} while (cursor);
	return items;
}

async function call<T>(key: string, method: string, path: string, body?: unknown): Promise<Partial<T>> {
	const answered = await composioCall<T>(key, method, path, body, AbortSignal.timeout(timeoutMs));
	if (!answered.ok) throw new Error(refusal(answered));
	return answered.answer;
}

// `value` when it can go into a call's path; otherwise throws `must`, what it must be.
function checked(value: unknown, must: string): string {
	if (typeof value === "string" && word.test(value)) return value;
	throw new Error(must);
}
