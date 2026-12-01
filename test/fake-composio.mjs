// A stand-in for Composio on 127.0.0.1: its session routes and each session's execute route; its trigger routes and the project's webhook
// subscription; and the auth config and connected account routes the coordinator calls, which take only the coordinator's key. Any path that ends
// in /mcp is an MCP server with two tools, for a developer's own extension that registers one: it answers JSON-RPC over HTTP POST as Composio's
// does, one message as an event stream for a request, 202 with no body for a notification, and 405 for GET.

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const key = "test-composio-key";
const coordinatorKey = "test-coordinator-key";
const tools = ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_MANAGE_CONNECTIONS"].map((name) => ({ name, description: `The fake ${name}.`, inputSchema: { type: "object", properties: {} } }));
const results = {
	initialize: (params) => ({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake-composio", version: "1.0.0" } }),
	"tools/list": () => ({ tools }),
	"tools/call": (params) => ({ content: [{ type: "text", text: `ran ${params.name}` }] }),
};

/**
 * Starts the fake on a free port. `env` is what the coordinator needs to use it. `created` collects the body of each session it creates,
 * `sessions` holds the ids of those it still has. `executed` collects each tool a session's execute route ran, as `{ sessionId, tool, arguments }`:
 * it answers the tool's slug and arguments as its data, and `FAILING_TOOL` fails. `searchAnswer`, when set, is the data COMPOSIO_SEARCH_TOOLS
 * answers. `refuse` makes the routes answer 401.
 * `authConfigs` and `accounts` hold the auth configs and connected accounts the coordinator's key made, an account with the bot token it was given as
 * `token`. `triggers` holds the trigger instances, as Composio lists them, and `triggerCalls` each call to a trigger route, as `{ method, path, body }`;
 * a listing gives one item a page, so a caller must follow `next_cursor`. `subscriptions` holds the project's webhook subscription, at most one, as
 * Composio gives it, and `subscriptionCalls` the method of each call to its routes. `reset()` forgets all of that.
 */
export async function startFakeComposio() {
	const fake = {
		reset() {
			Object.assign(fake, { created: [], sessions: new Set(), executed: [], searchAnswer: undefined, refuse: false, authConfigs: [], accounts: [], triggers: [], triggerCalls: [], subscriptions: [], subscriptionCalls: [] });
		},
	};
	fake.reset();
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => (body += chunk));
		request.on("end", async () => {
			const send = (status, value) => {
				response.writeHead(status, { "content-type": "application/json" });
				response.end(JSON.stringify(value));
			};
			const session = (id) => ({ session_id: id });
			const path = request.url ?? "";
			if (path.endsWith("/mcp")) {
				if (request.method !== "POST") return send(405, { error: "GET is not supported" });
				const rpc = JSON.parse(body);
				if (rpc.id === undefined) return response.writeHead(202).end();
				response.writeHead(200, { "content-type": "text/event-stream" });
				return response.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: results[rpc.method]?.(rpc.params, fake) ?? {} })}\n\n`);
			}
			if (/^\/api\/v3\.1\/(auth_configs|connected_accounts)/.test(path)) {
				if (fake.refuse || request.headers["x-api-key"] !== coordinatorKey) return send(401, { error: { message: "Invalid API key" } });
				return send(...accountRoute(fake, request.method, new URL(path, fake.url), body));
			}
			if (fake.refuse || request.headers["x-api-key"] !== key) return send(401, { error: { message: "Invalid API key" } });
			if (path.startsWith("/api/v3.1/webhook_subscriptions")) {
				fake.subscriptionCalls.push(request.method);
				return send(...subscriptionRoute(fake, request.method, path, body ? JSON.parse(body) : {}));
			}
			if (/^\/api\/v3\.1\/trigger/.test(path)) {
				const given = body ? JSON.parse(body) : undefined;
				fake.triggerCalls.push({ method: request.method, path, body: given });
				return send(...triggerRoute(fake, request.method, new URL(path, fake.url), given ?? {}));
			}
			if (request.method === "POST" && path === "/api/v3.1/tool_router/session") {
				const id = `trs_${randomBytes(6).toString("hex")}`;
				fake.created.push(JSON.parse(body));
				fake.sessions.add(id);
				return send(201, session(id));
			}
			const id = /\/api\/v3\.1\/tool_router\/session\/([\w-]+)$/.exec(path)?.[1];
			if (request.method === "GET" && id && fake.sessions.has(id)) return send(200, session(id));
			const executeIn = /\/api\/v3\.1\/tool_router\/session\/([\w-]+)\/execute$/.exec(path)?.[1];
			if (request.method === "POST" && executeIn && fake.sessions.has(executeIn)) {
				const { tool_slug, arguments: args } = JSON.parse(body);
				fake.executed.push({ sessionId: executeIn, tool: tool_slug, arguments: args });
				if (tool_slug === "FAILING_TOOL") return send(200, { result_type: "failed", data: {}, error: "the fake tool failed", log_id: "log_fake" });
				// As Composio answers a slug it does not know, and a tool of a service with no connected account.
				if (tool_slug === "NO_SUCH_TOOL") return send(404, { error: { message: "Tool NO_SUCH_TOOL not found" } });
				if (tool_slug === "UNCONNECTED_TOOL") return send(400, { error: { message: "No active connection found for toolkit(s) 'unconnected' in this session." } });
				const data = (tool_slug === "COMPOSIO_SEARCH_TOOLS" && fake.searchAnswer) || { ran: tool_slug, arguments: args };
				return send(200, { result_type: "completed", data, error: null, log_id: "log_fake" });
			}
			send(404, { error: { message: "Not found" } });
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	fake.url = `http://127.0.0.1:${server.address().port}`;
	fake.env = { COMPOSIO_API_KEY: key, COMPOSIO_BASE_URL: fake.url };
	fake.coordinatorKey = coordinatorKey;
	fake.close = () => new Promise((resolve) => server.close(resolve));
	return fake;
}

// Answers a call to the auth config and connected account routes, as [status, body]. An alias is unique per user id and toolkit, as in Composio.
function accountRoute(fake, method, url, body) {
	const given = body ? JSON.parse(body) : {};
	const toolkit = (config) => config.toolkit.slug;
	if (method === "GET" && url.pathname === "/api/v3.1/auth_configs") return [200, { items: fake.authConfigs.filter((config) => toolkit(config) === url.searchParams.get("toolkit_slug")) }];
	if (method === "POST" && url.pathname === "/api/v3.1/auth_configs") {
		const config = { id: `ac_${fake.authConfigs.length + 1}`, toolkit: given.toolkit, status: "ENABLED", auth_scheme: given.auth_config.authScheme, is_enabled_for_tool_router: given.auth_config.is_enabled_for_tool_router ?? false };
		fake.authConfigs.push(config);
		return [201, { toolkit: given.toolkit, auth_config: { id: config.id, auth_scheme: config.auth_scheme } }];
	}
	if (method === "GET" && url.pathname === "/api/v3.1/connected_accounts") {
		const users = url.searchParams.get("user_ids")?.split(",");
		return [200, { items: fake.accounts.filter((account) => (!users || users.includes(account.user_id)) && toolkit(account) === url.searchParams.get("toolkit_slugs")) }];
	}
	if (method === "POST" && url.pathname === "/api/v3.1/connected_accounts") {
		const config = fake.authConfigs.find((found) => found.id === given.auth_config.id);
		if (config === undefined) return [404, { error: { message: "Auth config not found" } }];
		const { user_id, alias, state } = given.connection;
		if (alias && fake.accounts.some((account) => account.user_id === user_id && toolkit(account) === toolkit(config) && account.alias === alias)) return [400, { error: { message: `Alias "${alias}" is already in use` } }];
		const account = { id: `ca_${fake.accounts.length + 1}_${randomBytes(3).toString("hex")}`, user_id, alias, status: state.val.status, toolkit: config.toolkit, auth_config: { id: config.id }, token: state.val.generic_api_key };
		fake.accounts.push(account);
		return [201, { id: account.id, status: account.status }];
	}
	const id = /^\/api\/v3\.1\/connected_accounts\/([\w-]+)$/.exec(url.pathname)?.[1];
	if (method === "DELETE" && fake.accounts.some((account) => account.id === id)) {
		fake.accounts = fake.accounts.filter((account) => account.id !== id);
		return [200, { success: true }];
	}
	return [404, { error: { message: "Not found" } }];
}

// Answers a call to the webhook subscription routes with the JSON body `given`, as [status, body]: a project has one, whose secret a change keeps.
function subscriptionRoute(fake, method, path, given) {
	if (method === "GET" && path === "/api/v3.1/webhook_subscriptions") return [200, { items: fake.subscriptions, next_cursor: null }];
	if (method === "POST" && path === "/api/v3.1/webhook_subscriptions") {
		if (fake.subscriptions.length > 0) return [409, { error: { message: "Subscription already exists" } }];
		fake.subscriptions.push({ id: `whs_${randomBytes(4).toString("hex")}`, ...given, secret: randomBytes(16).toString("hex") });
		return [201, fake.subscriptions[0]];
	}
	const found = fake.subscriptions.find((subscription) => path === `/api/v3.1/webhook_subscriptions/${subscription.id}`);
	if (method === "PATCH" && found) return [200, Object.assign(found, given)];
	return [404, { error: { message: "Not found" } }];
}

// The one trigger type the fake has, as Composio describes it, with the long fields the service leaves out.
const triggerType = {
	slug: "GMAIL_NEW_GMAIL_MESSAGE",
	name: "New Gmail Message",
	description: "Triggers when a new message arrives.",
	instructions: "How to set up Gmail's push notifications.",
	config: { type: "object", properties: { labelIds: { type: "string", default: "INBOX" } } },
	payload: { type: "object" },
};

// Answers a call to the trigger routes with the JSON body `given`, as [status, body]. A trigger is one per user id, slug and config, as Composio's upsert finds it.
function triggerRoute(fake, method, url, given) {
	const page = (items) => {
		const at = Number(url.searchParams.get("cursor") ?? 0);
		return [200, { items: items.slice(at, at + 1), next_cursor: at + 1 < items.length ? String(at + 1) : null }];
	};
	if (method === "GET" && url.pathname === "/api/v3.1/triggers_types") return page(url.searchParams.get("toolkit_slugs") === "gmail" ? [triggerType] : []);
	const slug = /^\/api\/v3\.1\/trigger_instances\/([\w-]+)\/upsert$/.exec(url.pathname)?.[1];
	if (method === "POST" && slug !== undefined) {
		if (slug !== triggerType.slug) return [404, { error: { message: `Trigger type "${slug}" not found` } }];
		const config = JSON.stringify(given.trigger_config);
		const found = fake.triggers.find((trigger) => trigger.user_id === given.user_id && trigger.trigger_name === slug && JSON.stringify(trigger.trigger_config) === config);
		if (found) {
			found.disabled_at = null;
			return [200, { trigger_id: found.id, type: "poll", fallback_reason: null }];
		}
		const trigger = { id: `ti_${randomBytes(4).toString("hex")}`, user_id: given.user_id, trigger_name: slug, trigger_config: given.trigger_config, connected_account_id: "ca_1", disabled_at: null };
		fake.triggers.push(trigger);
		return [201, { trigger_id: trigger.id, type: "poll", fallback_reason: null }];
	}
	if (method === "GET" && url.pathname === "/api/v3.1/trigger_instances/active") {
		const [users, ids] = ["user_ids", "trigger_ids"].map((name) => url.searchParams.get(name)?.split(","));
		const shown = url.searchParams.get("show_disabled") === "true";
		return page(fake.triggers.filter((trigger) => (!users || users.includes(trigger.user_id)) && (!ids || ids.includes(trigger.id)) && (shown || trigger.disabled_at === null)));
	}
	const id = /^\/api\/v3\.1\/trigger_instances\/manage\/([\w-]+)$/.exec(url.pathname)?.[1];
	if (method === "DELETE" && fake.triggers.some((trigger) => trigger.id === id)) {
		fake.triggers = fake.triggers.filter((trigger) => trigger.id !== id);
		return [200, { trigger_id: id }];
	}
	return [404, { error: { message: "Not found" } }];
}
