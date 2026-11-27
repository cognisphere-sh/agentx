// End-to-end tests of Composio: the extension in real Pi sessions, and workflows' Composio tools under the agent's process, in a scratch project, through the
// coordinator's Composio service, against a fake Composio and the fake model; and the trim of a search's answer on its own.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Queue } from "../dist/agent-runtime/events/queue.js";
import { trimSearch } from "../dist/agent-runtime/pi/pi-package/extensions/composio/trim.js";
import { startFakeComposio } from "./fake-composio.mjs";
import { startFakeModel } from "./fake-model.mjs";
import { connectionFile } from "../dist/agent-runtime/coordinator-call.js";
import { addAgent, createAgent, editSettings, events, onlySession, runner, serviceCall, servicesFor, sessions, until, work } from "./project.mjs";

// agentx's default policy, and the toolkits a new agent's settings enable: copies, so a test pins exactly what goes to Composio.
const defaults = {
	manage_connections: { enable: true, enable_connection_removal: false },
	workbench: { enable: false },
};
const templateToolkits = { enable: ["gmail", "googlecalendar", "googledrive", "googlesheets", "googledocs", "supabase", "hubspot"] };

let model;
let composio;
before(async () => {
	model = await startFakeModel();
	composio = await startFakeComposio();
});
after(async () => {
	await model.close();
	await composio.close();
});

/**
 * A fresh project whose agent reaches the fake Composio through the Composio service, served for the test `t` as agentx serve serves it; with
 * `withKey` false, the service has no key. Without `t`, nothing serves it, as when agentx serve is not running.
 */
async function setup(t, withKey = true) {
	composio.reset();
	const project = createAgent(model.port);
	if (t) project.address = await servicesFor(t, [project.agent], withKey ? composio : undefined);
	return project;
}

/** Sets the agent's Composio session policy, `agentx.composio.session`. */
const setSession = (project, session) => editSettings(project.agent, (settings) => ({ ...settings, agentx: { ...settings.agentx, composio: { ...settings.agentx.composio, session } } }));

// The Composio session the coordinator keeps for the agent's thread.
const kept = (project, thread = "main") => JSON.parse(readFileSync(join(project.agent, "..", "..", "storage", ".composio-sessions.json"), "utf8")).main?.[thread]?.sessionId;

// What the system prompt of the model's request number `index` says about Composio being unavailable, if anything.
const unavailable = (index) => /<composio>\n([^]*?)\n<\/composio>/.exec(model.systemPrompts[index])?.[1];

const composioTools = (index) => model.tools[index].filter((tool) => tool.startsWith("mcp__composio__"));

test("a new agent gets a Composio user id, and its first queued event already sees the Composio tools", async (t) => {
	const project = await setup(t);
	assert.equal(JSON.parse(readFileSync(join(project.agent, ".pi", "settings.json"), "utf8")).agentx.composio.userId, "main@project");
	// Composio answers slower than the event queue extension's first look at the queue; the session still waits for it.
	composio.delayMs = 2000;
	const queue = new Queue(project.agent);
	t.after(() => queue.close());
	const id = queue.enqueue({ threadId: "main", content: "hello" });
	const server = runner(project);
	t.after(() => server.stop());
	const before = model.tools.length;
	await until(() => events(project.agent).find((event) => event.id === id).status === "done");

	assert.ok(model.tools[before].includes("mcp__composio__COMPOSIO_SEARCH_TOOLS"), String(model.tools[before]));
	assert.equal(unavailable(before), undefined);
	assert.deepEqual(composio.created, [{ ...defaults, toolkits: templateToolkits, user_id: "main@project" }]);
	// Pi's requests reached Composio through the coordinator, which added the key: the agent's processes have none.
	assert.ok(composio.mcpKeys.length > 0);
	assert.ok(composio.mcpKeys.every((key) => key === composio.env.COMPOSIO_API_KEY));
	assert.equal(project.env.COMPOSIO_API_KEY, undefined);
});

test("a thread keeps its Composio session, and gets a new one when the settings change or Composio no longer has it", async (t) => {
	const project = await setup(t);
	const run = async () => assert.equal((await work(project, "hello")).status, "done");
	await run();
	const first = kept(project);
	assert.ok(composio.sessions.has(first));
	await run();
	assert.equal(composio.created.length, 1);
	assert.equal(kept(project), first);
	// Another thread has a session of its own.
	assert.equal((await work(project, "hello", "other")).status, "done");
	assert.equal(composio.created.length, 2);
	assert.notEqual(kept(project, "other"), first);
	composio.created.pop();

	// The agent's own policy goes to Composio, over agentx's defaults.
	// A key it gives replaces agentx's, also inside an object. With "*" among the enabled toolkits, no `toolkits` is sent, so Composio allows every toolkit.
	setSession(project, { manage_connections: { enable: false }, tags: { enabled: ["readOnlyHint"] }, toolkits: { enable: ["gmail", "*"] } });
	await run();
	assert.equal(composio.created.length, 2);
	assert.deepEqual(composio.created[1], {
		manage_connections: { enable: false, enable_connection_removal: false },
		workbench: { enable: false },
		tags: { enabled: ["readOnlyHint"] },
		user_id: "main@project",
	});

	const second = kept(project);
	assert.notEqual(second, first);
	composio.sessions.clear();
	await run();
	assert.equal(composio.created.length, 3);
	assert.ok(composio.sessions.has(kept(project)) && kept(project) !== second);
	// The thread's conversation holds nothing of its Composio session: the coordinator keeps it.
	assert.ok(!JSON.stringify(sessions(project).map((session) => session.entries)).includes("trs_"));
});

test("when Composio refuses the key, the event still runs, without Composio tools, and the system prompt says why", async (t) => {
	const project = await setup(t);
	composio.refuse = true;
	const queue = new Queue(project.agent);
	t.after(() => queue.close());
	const id = queue.enqueue({ threadId: "main", content: "hello" });
	const server = runner(project);
	t.after(() => server.stop());
	const before = model.requests.length;
	await until(() => events(project.agent).find((event) => event.id === id).status === "done");

	assert.deepEqual(composioTools(before), []);
	assert.equal(unavailable(before), "Composio tools are unavailable in this session: Composio answered 401: Invalid API key.");
	assert.ok(!JSON.stringify(onlySession(project).entries).includes(composio.env.COMPOSIO_API_KEY));
	assert.ok(!existsSync(join(project.agent, "..", "..", "storage", ".composio-sessions.json")));
});

test("without a Composio API key in the coordinator an agent has no Composio tools, the system prompt says why, and the conversation stays clean however often it starts; nor without agentx serve", async (t) => {
	const project = await setup(t, false);
	for (const prompt of ["hello", "again", "once more"]) {
		const before = model.requests.length;
		assert.equal((await work(project, prompt)).status, "done");
		assert.deepEqual(composioTools(before), []);
		assert.equal(unavailable(before), "Composio tools are unavailable in this session: the project has no Composio API key: its developer sets the variable that services.composio.apiKey in agentx.json names.");
	}
	// The conversation holds the events, and nothing about Composio.
	assert.deepEqual(onlySession(project).contents, ["hello", "again", "once more"]);
	assert.ok(!/composio/i.test(JSON.stringify(onlySession(project).entries.filter((entry) => entry.type !== "message" || entry.message.role !== "system"))));
	assert.equal(composio.created.length, 0);

	// Without agentx serve, nothing makes a session: a key in the agent's own environment is of no use.
	const alone = await setup();
	Object.assign(alone.env, composio.env);
	const before = model.requests.length;
	assert.equal((await work(alone, "hello")).status, "done");
	assert.deepEqual(composioTools(before), []);
	assert.match(unavailable(before), /^Composio tools are unavailable in this session: agentx serve is not running for this project, so its services cannot be called/);
	assert.equal(composio.created.length, 0);
});

test("when Composio cannot be reached, the session starts without Composio tools and the system prompt says why", async (t) => {
	const project = await setup(t);
	// Where the coordinator, here this process, looks for Composio.
	process.env.COMPOSIO_BASE_URL = "http://127.0.0.1:1";
	t.after(() => (process.env.COMPOSIO_BASE_URL = composio.url));
	const before = model.requests.length;
	assert.equal((await work(project, "hello")).status, "done");

	assert.deepEqual(composioTools(before), []);
	assert.equal(unavailable(before), "Composio tools are unavailable in this session: Composio could not be reached: fetch failed.");
});

test("the agent's own .env gives its processes its variables, the project's agentx/.env does not, and a variable already in the environment wins; a Composio key there makes no session", async (t) => {
	const project = await setup(t, false);
	// The coordinator's file: no agent's process reads it.
	writeFileSync(join(project.agent, "..", "..", ".env"), `COORDINATOR_ONLY=yes\nCOMPOSIO_API_KEY=${composio.env.COMPOSIO_API_KEY}\n`);
	writeFileSync(join(project.agent, ".env"), `OF_THE_AGENT=from-file\nSET_ALREADY=from-file\nCOMPOSIO_API_KEY=${composio.env.COMPOSIO_API_KEY}\nCOMPOSIO_BASE_URL=${composio.url}\n`);
	project.env.SET_ALREADY = "from-the-environment";
	const [run] = await runWorkflows(t, project, {
		env: `const { OF_THE_AGENT, SET_ALREADY, COORDINATOR_ONLY } = process.env;
(await import("node:fs")).writeFileSync("storage/workspace/env.json", JSON.stringify({ OF_THE_AGENT, SET_ALREADY, COORDINATOR_ONLY }));`,
	});
	assert.equal(run.status, "done", run.error);
	assert.deepEqual(JSON.parse(readFileSync(join(project.agent, "storage", "workspace", "env.json"), "utf8")), { OF_THE_AGENT: "from-file", SET_ALREADY: "from-the-environment" });

	// A key of the agent's own is not used: only the coordinator's service reaches Composio, and it has none here.
	const before = model.requests.length;
	assert.equal((await work(project, "hello")).status, "done");
	assert.equal(unavailable(before), "Composio tools are unavailable in this session: the project has no Composio API key: its developer sets the variable that services.composio.apiKey in agentx.json names.");
	assert.equal(composio.created.length, 0);
});

// A search's answer in Composio's shape, for a service with an account or without: a full schema, a stub of a primary tool and one of a related tool.
const searchAnswer = (connected) => ({
	successful: true,
	data: {
		results: [
			{
				index: 1,
				use_case: "send a chat message",
				execution_guidance: "IMPORTANT: Follow the recommended plan below.",
				recommended_plan_steps: ["[Required] [Step]: Send it with CHAT_SEND."],
				known_pitfalls: ["[CHAT_SEND] Long texts fail."],
				primary_tool_slugs: ["CHAT_SEND", "CHAT_SEND_FILE"],
				related_tool_slugs: ["CHAT_GET"],
				toolkits: ["chat"],
				plan_id: "plan_1",
				cached_plan_usecase: "send a chat message",
				field_composio_adds: "kept",
			},
		],
		toolkit_connection_statuses: [
			connected
				? { toolkit: "chat", has_active_connection: true, description: "A chat service.", connection_details: { connected_account_id: "ca_1", status: "ACTIVE" }, status_message: "Connection is active and ready to use" }
				: { toolkit: "chat", has_active_connection: false, description: "A chat service.", status_message: "No Active connection for toolkit=chat. You MUST call COMPOSIO_MANAGE_CONNECTIONS." },
		],
		tool_schemas: {
			CHAT_SEND: { toolkit: "chat", tool_slug: "CHAT_SEND", description: "Sends a message.", input_schema: { type: "object" }, hasFullSchema: true },
			CHAT_SEND_FILE: { toolkit: "chat", tool_slug: "CHAT_SEND_FILE", description: "Sends a file.", hasFullSchema: false, schemaRef: "COMPOSIO_GET_TOOL_SCHEMAS" },
			CHAT_GET: { toolkit: "chat", tool_slug: "CHAT_GET", description: "Gets a chat.", hasFullSchema: false, schemaRef: "COMPOSIO_GET_TOOL_SCHEMAS" },
		},
		time_info: { current_time_utc: "2026-11-22T08:43:45.083Z", current_time_utc_epoch_seconds: 1795337025, message: "This is time in UTC timezone." },
		session: { id: "fall", generate_id: true, instructions: 'REQUIRED: Pass session_id "fall" in ALL subsequent meta tool calls for this workflow.' },
		next_steps_guidance: [connected ? "1) Connections active, proceed to next step" : "1) CALL COMPOSIO_MANAGE_CONNECTIONS"],
		success: true,
		error: null,
	},
	error: null,
	log_id: "log_1",
});

// What the trim keeps of either answer, whatever the connections.
const trimmedResults = [
	{
		index: 1,
		use_case: "send a chat message",
		recommended_plan_steps: ["[Required] [Step]: Send it with CHAT_SEND."],
		known_pitfalls: ["[CHAT_SEND] Long texts fail."],
		primary_tool_slugs: ["CHAT_SEND", "CHAT_SEND_FILE"],
		related_tool_slugs: ["CHAT_GET"],
		toolkits: ["chat"],
		field_composio_adds: "kept",
	},
];

test("a search's answer reaches the model trimmed, with its time in the agent's time zone, and the thread's Pi session keeps it so", async (t) => {
	const project = await setup(t);
	editSettings(project.agent, (settings) => ({ ...settings, agentx: { ...settings.agentx, timezone: "Asia/Tokyo" } }));
	const answer = searchAnswer(true);
	composio.searchAnswer = JSON.stringify(answer);
	assert.equal((await work(project, "[tool mcp__composio__COMPOSIO_SEARCH_TOOLS {}]")).status, "done");
	const result = onlySession(project).entries.find((entry) => entry.type === "message" && entry.message.role === "toolResult");
	assert.deepEqual(JSON.parse(result.message.content[0].text), {
		successful: true,
		data: {
			results: trimmedResults,
			toolkit_connection_statuses: [{ toolkit: "chat", has_active_connection: true }],
			tool_schemas: { CHAT_SEND: answer.data.tool_schemas.CHAT_SEND, CHAT_SEND_FILE: answer.data.tool_schemas.CHAT_SEND_FILE },
			time_info: { current_time: "Sunday 2026-11-22 17:43:45 GMT+9" },
			session: { id: "fall" },
			success: true,
			error: null,
		},
		error: null,
		log_id: "log_1",
	});
});

test("a search for a service with no account keeps its connections and next steps whole, and an answer that failed or is not JSON stays as it is", () => {
	const answer = searchAnswer(false);
	const trimmed = JSON.parse(trimSearch(JSON.stringify(answer)));
	assert.deepEqual(trimmed.data.toolkit_connection_statuses, answer.data.toolkit_connection_statuses);
	assert.deepEqual(trimmed.data.next_steps_guidance, answer.data.next_steps_guidance);
	assert.deepEqual(trimmed.data.results, trimmedResults);
	assert.equal(trimSearch(JSON.stringify({ ...answer, successful: false })), undefined);
	assert.equal(trimSearch(`{"successful":true,"data":{"results":[ … 3 KB cut … ]}}`), undefined);
});

/**
 * Gives the agent the workflows `scripts`, by name, each the body of its default export and with a babysitter thread of its own, `watch-<name>`,
 * and runs each once under the agent's process. Resolves to their events once all are settled.
 */
async function runWorkflows(t, project, scripts) {
	const listed = Object.fromEntries(Object.keys(scripts).map((name) => [name, { description: `The test's ${name}.`, script: `${name}.ts`, babysitterThread: `watch-${name}` }]));
	writeFileSync(join(project.agent, ".pi", "knowledge", "workflows", "workflows.json"), JSON.stringify(listed));
	for (const [name, body] of Object.entries(scripts)) writeFileSync(join(project.agent, ".pi", "knowledge", "workflows", `${name}.ts`), `export default async function (event, ctx) {\n${body}\n}\n`);
	const queue = new Queue(project.agent);
	t.after(() => queue.close());
	const ids = Object.keys(scripts).map((name) => queue.enqueue({ threadId: `workflow.${name}`, content: "" }));
	const server = runner(project);
	t.after(() => server.stop());
	const settled = () => ids.map((id) => events(project.agent).find((event) => event.id === id));
	await until(() => settled().every((event) => event.status === "done" || event.status === "failed"));
	return settled();
}

test("a workflow runs Composio tools through the Composio service, in the session of its thread, made with the agent's user id and policy, and a tool that fails fails the run", async (t) => {
	const project = await setup(t);
	setSession(project, { toolkits: { enable: ["gmail"] } });
	const [mail, failing] = await runWorkflows(t, project, {
		mail: `const tool = (tool, args) => ctx.service("composio", "execute", { tool, arguments: args });
const first = await tool("GMAIL_SEND_EMAIL", { recipient_email: "a@example.com" });
// Two calls at once, in the session the first made.
const results = [first, ...(await Promise.all([tool("COMPOSIO_SEARCH_TOOLS"), tool("GMAIL_FETCH_EMAILS", {})]))];
(await import("node:fs")).writeFileSync("storage/workspace/results.json", JSON.stringify(results));`,
		failing: `await ctx.service("composio", "execute", { tool: "FAILING_TOOL" });`,
	});

	assert.equal(mail.status, "done", mail.error);
	assert.deepEqual(JSON.parse(readFileSync(join(project.agent, "storage", "workspace", "results.json"), "utf8")), [
		{ data: { ran: "GMAIL_SEND_EMAIL", arguments: { recipient_email: "a@example.com" } } },
		{ data: { ran: "COMPOSIO_SEARCH_TOOLS", arguments: {} } },
		{ data: { ran: "GMAIL_FETCH_EMAILS", arguments: {} } },
	]);
	assert.deepEqual([failing.status, failing.error], ["failed", "Composio tool FAILING_TOOL failed: the fake tool failed (log log_fake)"]);
	// A session per thread that calls, here each workflow's babysitter thread, with the policy the agent's threads get; a workflow's calls run in one.
	const policy = { ...defaults, toolkits: { enable: ["gmail"] }, user_id: "main@project" };
	assert.deepEqual(composio.created, [policy, policy]);
	assert.deepEqual([kept(project, "watch-mail"), kept(project, "watch-failing")].sort(), [...composio.sessions].sort());
	const sessionOf = (tool) => composio.executed.find((executed) => executed.tool === tool).sessionId;
	assert.equal(composio.executed.length, 4);
	assert.equal(sessionOf("GMAIL_SEND_EMAIL"), sessionOf("COMPOSIO_SEARCH_TOOLS"));
	assert.equal(sessionOf("GMAIL_SEND_EMAIL"), sessionOf("GMAIL_FETCH_EMAILS"));
	assert.deepEqual([sessionOf("GMAIL_SEND_EMAIL"), sessionOf("FAILING_TOOL")], [kept(project, "watch-mail"), kept(project, "watch-failing")]);
});

test("without a Composio API key in the coordinator, a workflow's Composio tool fails the run and says why", async (t) => {
	const project = await setup(t, false);
	const [run] = await runWorkflows(t, project, { mail: `await ctx.service("composio", "execute", { tool: "GMAIL_SEND_EMAIL", arguments: {} });` });
	assert.deepEqual([run.status, run.error], ["failed", "Composio is not available: the project has no Composio API key: its developer sets the variable that services.composio.apiKey in agentx.json names."]);
	assert.equal(composio.created.length, 0);
});

test("a Composio session is its agent's alone: another agent's token gets 404 at its MCP address, and each agent's tools run in a session made for its own user id", async (t) => {
	composio.reset();
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	const address = await servicesFor(t, [project.agent, b], composio);
	const call = (agent, route, body, thread) => serviceCall({ ...project, agent }, "composio", route, body, thread);
	const mine = JSON.parse((await call(project.agent, "session", {})).stdout).sessionId;
	const theirs = JSON.parse((await call(b, "session", {})).stdout).sessionId;
	assert.ok(mine && theirs && mine !== theirs);
	assert.deepEqual(composio.created.map((created) => created.user_id), ["main@project", "b@project"]);
	// Asked again, the same session; for another thread, another.
	assert.equal(JSON.parse((await call(project.agent, "session", {})).stdout).sessionId, mine);
	assert.notEqual(JSON.parse((await call(project.agent, "session", {}, "other")).stdout).sessionId, mine);

	// The MCP address takes the session only with its own agent's token.
	const token = (agent) => JSON.parse(readFileSync(connectionFile(join(agent, "storage")), "utf8")).token;
	const mcp = (agent, session) =>
		fetch(`${address}/services/composio/mcp/${session}`, {
			method: "POST",
			headers: { authorization: `Bearer ${token(agent)}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
		});
	const own = await mcp(project.agent, mine);
	assert.deepEqual([own.status, own.headers.get("content-type")], [200, "text/event-stream"]);
	assert.match(await own.text(), /^event: message\ndata: \{"jsonrpc":"2\.0","id":1,"result":\{"tools":/);
	const keys = composio.mcpKeys.length;
	assert.equal((await mcp(b, mine)).status, 404);
	assert.equal((await mcp(project.agent, theirs)).status, 404);
	assert.equal((await mcp(project.agent, "trs_unknown")).status, 404);
	assert.equal((await fetch(`${address}/services/composio/mcp/${mine}`, { method: "POST", body: "{}" })).status, 401);
	// None of those reached Composio.
	assert.equal(composio.mcpKeys.length, keys);

	// A tool runs in the calling agent's own session, whatever the call says.
	assert.deepEqual(JSON.parse((await call(b, "execute", { tool: "GMAIL_SEND_EMAIL", arguments: { to: "x" }, sessionId: mine, thread: "main" })).stdout), { data: { ran: "GMAIL_SEND_EMAIL", arguments: { to: "x" } } });
	assert.deepEqual(composio.executed.map((executed) => executed.sessionId), [theirs]);
	assert.match((await call(b, "execute", { arguments: {} })).stderr, /^Composio is not available: the call needs \{ "tool", "arguments"\? \}\.$/m);
});

test("a developer's extension that registers an MCP server after awaiting in session_start still has its tools in the first queued event", async (t) => {
	// No Composio key: only the developer's server is in play.
	const project = await setup(t, false);
	writeFileSync(
		join(project.agent, ".pi", "knowledge", "extensions", "slow-server.ts"),
		`export default function (pi) {
	pi.on("session_start", async () => {
		await new Promise((resolve) => setTimeout(resolve, 2000));
		pi.registerMcpServer("slow", { url: "${composio.url}/slow/mcp", exposure: "direct" });
	});
}
`,
	);
	const queue = new Queue(project.agent);
	t.after(() => queue.close());
	const id = queue.enqueue({ threadId: "main", content: "hello" });
	const server = runner(project);
	t.after(() => server.stop());
	const before = model.tools.length;
	await until(() => events(project.agent).find((event) => event.id === id).status === "done");

	assert.ok(model.tools[before].includes("mcp__slow__COMPOSIO_SEARCH_TOOLS"), String(model.tools[before]));
});
