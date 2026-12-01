// The Composio project's webhook subscription: the one address where Composio sends every trigger event of the project, signed with the
// subscription's secret. The Composio service points it at its own webhook route at each start and takes the secret from Composio, so no person
// copies it.

import { composioAnswer as call } from "./composio-api.js";

// The events the service takes, and the version of their body it reads.
const events = ["composio.trigger.message"];
const version = "V3";

interface Subscription {
	id: string;
	webhook_url: string;
	version: string;
	enabled_events: string[];
	secret: string;
}

/**
 * Points the Composio project's webhook subscription at `url`, with the service's events, making it when there is none. Resolves to its signing
 * secret, and the address it pointed at before when that was another. Throws why it could not.
 */
export async function subscribe(key: string, url: string): Promise<{ secret?: string; moved?: string }> {
	const wanted = { webhook_url: url, enabled_events: events, version };
	const [current] = (await call<{ items: Subscription[] }>(key, "GET", "/api/v3.1/webhook_subscriptions")).items ?? [];
	if (current === undefined) return { secret: (await call<Subscription>(key, "POST", "/api/v3.1/webhook_subscriptions", wanted)).secret };
	const same = current.webhook_url === url && current.version === version && current.enabled_events.join() === events.join();
	const kept = same ? current : await call<Subscription>(key, "PATCH", `/api/v3.1/webhook_subscriptions/${encodeURIComponent(current.id)}`, wanted);
	return { secret: kept.secret, ...(current.webhook_url === url ? {} : { moved: current.webhook_url }) };
}
