// Tests of the coordinator: its services with test services, the AgentManager with stand-in processes, and `agentx serve` end to end, with two agents, delivery between them,
// refusals, restarts and stopping. Real `agentx serve` processes in a scratch project, with the fake model for the Pi threads that events reach.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { callService } from "../dist/agent-runtime/coordinator-call.js";
import { read } from "../dist/agent-runtime/events/mailbox.js";
import { AgentManager } from "../dist/coordinator-runtime/agent-manager.js";
import { Coordinator } from "../dist/coordinator-runtime/coordinator.js";
import { Service } from "../dist/coordinator-runtime/service.js";
import { Scheduler, SchedulerService } from "../dist/coordinator-runtime/services/scheduler/scheduler.js";
import { startFakeComposio } from "./fake-composio.mjs";
import { startFakeModel } from "./fake-model.mjs";
import { addAgent, agentSend, agentx, alive, background, createAgent, editConfig, editSettings, events, inboxEvents, projectRoot, relayFor, send, sendEvent, serviceCall, serviceList, until } from "./project.mjs";

let model;
before(async () => {
	model = await startFakeModel();
});
after(() => model.close());

/** Limits that make a test of the AgentManager quick. */
const quick = { firstDelayMs: 20, lastDelayMs: 40, goodRunMs: 60_000, hungMs: 400, maxRestarts: 5, checkMs: 50 };

/** An AgentManager for a scratch agent directory whose process runs `script`, stopped when the test ends. */
function manager(t, script) {
	const root = mkdtempSync(join(tmpdir(), "agentx-manager-"));
	mkdirSync(join(root, "storage"));
	writeFileSync(join(root, "process.mjs"), script);
	const managed = new AgentManager(root, join(root, "storage"), [join(root, "process.mjs")], quick);
	t.after(() => managed.stop(true));
	return { root, managed };
}

test("an agent whose process always exits at once is started again with a backoff, and failed after 5 restarts", async (t) => {
	const { managed } = manager(t, "process.exit(3);");
	managed.start();
	await until(() => managed.status().state === "failed", 5000);
	assert.deepEqual([managed.status().restarts, managed.status().lastExit], [5, "exited with code 3"]);
});

test("a process is starting until it writes a heartbeat, and one that stops writing it is killed and started again", async (t) => {
	// Writes its heartbeat for its first 300 ms, then never again.
	const { root, managed } = manager(
		t,
		`import { writeFileSync } from "node:fs"; const beat = setInterval(() => writeFileSync("storage/heartbeat", String(Date.now())), 50); setTimeout(() => clearInterval(beat), 300); setInterval(() => {}, 1000);`,
	);
	// A heartbeat an earlier process left counts for nothing.
	writeFileSync(join(root, "storage", "heartbeat"), String(Date.now() - 60_000));
	managed.start();
	assert.equal(managed.status().state, "starting");
	await until(() => managed.status().state === "running", 5000);
	const first = managed.status().pid;
	await until(() => managed.status().restarts === 1, 5000);
	assert.match(managed.status().lastExit, /^was hung: no heartbeat for 0\.4 s, and was killed$/);
	await until(() => managed.status().pid !== null && managed.status().pid !== first, 5000);
	assert.equal(alive(first), false);
});

test("a process that never writes a heartbeat is hung too", async (t) => {
	const { managed } = manager(t, "setInterval(() => {}, 1000);");
	managed.start();
	await until(() => managed.status().restarts >= 1, 5000);
	assert.match(managed.status().lastExit, /^was hung/);
});

/** Calls the API at `address`, with the API token when given; the body of the answer as text. */
async function request(address, method, path, { body, token } = {}) {
	const response = await fetch(`${address}${path}`, { method, body, headers: token ? { authorization: `Bearer ${token}` } : {} });
	return { status: response.status, body: await response.text() };
}

/** Starts `agentx serve` in the project's root on a free port, with an API token and the lines `secrets` of agent-x/.env; killed when the test ends. */
async function serve(t, project, secrets = "") {
	writeFileSync(join(projectRoot(project), "agent-x", ".env"), `AGENTX_API_TOKEN=the-token\n${secrets}`);
	const server = background(projectRoot(project), project.env, ["serve", "--port", "0"]);
	t.after(() => {
		try {
			process.kill(-server.child.pid, "SIGKILL");
		} catch {
			// Gone already.
		}
	});
	const address = await until(() => / on (http:\/\/\S+) /.exec(server.output())?.[1], 10_000);
	const call = (method) => async (path) => {
		const { status, body } = await request(address, method, path, { token: "the-token" });
		return { status, body: JSON.parse(body) };
	};
	return { ...server, address, get: call("GET"), post: call("POST") };
}

test("the relay names the sender by its token, takes a file of the agent but none outside it, keeps one key to two agents apart, and says why it refuses", async (t) => {
	const project = createAgent(model.port);
	const main = project.agent;
	const b = addAgent(project, "b");
	const c = addAgent(project, "c");
	// d's storage/ is a folder of its own: the host's refusals hold for what the relay delivers too.
	const d = addAgent(project, "d");
	unlinkSync(join(d, "storage"));
	mkdirSync(join(d, "storage"));
	await relayFor(t, main);

	writeFileSync(join(main, "storage", "workspace", "f.txt"), "the file");
	const toB = await sendEvent(main, { content: "hi", key: "k" }, { to: "b", files: [join(main, "storage", "workspace", "f.txt")] });
	const toC = await sendEvent(main, { content: "hi", key: "k" }, { to: "c" });
	assert.notEqual(toB, toC);
	const [gotB] = inboxEvents(b);
	assert.deepEqual([gotB.id, gotB.facts], [toB, { "agentX-FromAgent": "main", "agentX-FromThread": "main" }]);
	// The line that names the files is written as the event goes into b's inbox.
	assert.equal(gotB.event.content, "hi\n\nFiles: `f.txt`");
	assert.equal(readFileSync(join(b, "storage", "workspace", "inbox", toB, "f.txt"), "utf8"), "the file");
	assert.equal(inboxEvents(c)[0].id, toC);
	// An event of main for itself goes through the relay too, back into its own inbox, which canSendTo does not limit, from main's thread notes.
	const toSelf = await sendEvent(main, { threadId: "main", content: "to myself" }, { thread: "notes" });
	assert.deepEqual(inboxEvents(main).find((mail) => mail.id === toSelf).facts, { "agentX-FromAgent": "main", "agentX-FromThread": "notes" });

	// The coordinator can read every file of the host, the agent cannot: a file outside the agent is refused, also through a link inside it.
	const outside = join(projectRoot(project), "agent-x", ".env");
	writeFileSync(outside, "SECRET=1");
	await assert.rejects(sendEvent(main, { content: "x" }, { to: "b", files: [outside] }), /The event was not sent: \S+\.env is outside the agent's directory and storage/);
	symlinkSync(outside, join(main, "storage", "workspace", "link.txt"));
	await assert.rejects(sendEvent(main, { content: "x" }, { to: "b", files: [join(main, "storage", "workspace", "link.txt")] }), /is outside the agent's directory and storage/);
	await assert.rejects(sendEvent(main, { content: "x" }, { to: "b", files: [join(main, "nope.txt")] }), /nope\.txt is not a file\./);
	// Refused as the host refuses every delivery, and for an agent there is not.
	await assert.rejects(sendEvent(main, { content: "for d" }, { to: "d" }), /The event was not sent: \S+ is not a link to \S+, so the host cannot reach the agent's state/);
	await assert.rejects(sendEvent(main, { content: "x" }, { to: "nobody" }), /The event was not sent: this project has no agent "nobody"\./);
	assert.equal(inboxEvents(b).length, 1);
	// Sent again with its key: the event that waits in b's inbox is not added twice.
	assert.equal(await sendEvent(main, { content: "hi", key: "k" }, { to: "b" }), toB);
	assert.equal(inboxEvents(b).length, 1);
	// Without an agent's token, nothing is sent, and b, which the relay does not serve here, finds no coordinator.
	const { url } = JSON.parse(readFileSync(join(main, "storage", "coordinator.json"), "utf8"));
	assert.equal((await fetch(`${url}/services/relay/send`, { method: "POST", headers: { authorization: "Bearer not-a-token" }, body: "{}" })).status, 401);
	await assert.rejects(sendEvent(b, { content: "x" }, { to: "main" }), /agentx serve is not running for this project/);
});

test("agentx serve runs every agent agentx.json lists, says how each is, fires schedules, and delivers between agents with the sending agent and thread", async (t) => {
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	// An agent folder that agentx.json does not list is not run.
	mkdirSync(join(project.agent, "..", "stray", ".pi"), { recursive: true });
	writeFileSync(join(project.agent, "..", "stray", ".pi", "settings.json"), "{}");
	// Fires within a second of starting, once.
	writeFileSync(join(project.agent, ".pi", "knowledge", "schedules", "schedules.json"), JSON.stringify({ tick: { cron: "* * * * * *", content: "tick", threadId: "ticks", fireOnce: true } }));
	// Sent from inside main while agentx serve is down: it fails at once.
	assert.match((await serviceCall(project, "relay", "send", '{"to": "b", "event": {"content": "early"}}')).stderr, /^agentx serve is not running for this project/);
	const server = await serve(t, project);
	assert.match(server.output(), /Serving agents b, main of project on http:\/\/127\.0\.0\.1:\d+ /);
	assert.match(server.output(), /agents\/stray is not listed in \S+agentx\.json; it is not run\./);
	// Without its webhook's secret, Composio's service takes no events, and says so: its webhook answers 404. Without its key, the agents have no Composio tools.
	assert.match(server.output(), /composio: COMPOSIO_WEBHOOK_SECRET is not set, in the environment or agent-x\/\.env, so Composio's events are not taken\./);
	assert.match(server.output(), /composio: COMPOSIO_API_KEY is not set, in the environment or agent-x\/\.env, so the agents have no Composio tools\./);
	assert.equal((await fetch(`${server.address}/services/composio/webhook`, { method: "POST" })).status, 404);
	const tick = await until(() => events(project.agent).find((found) => found.metadata["agentX-Schedule"] === "tick"));
	assert.deepEqual([tick.threadId, tick.content, tick.metadata.source], ["ticks", "tick", "schedule"]);
	assert.deepEqual(await server.get("/health"), { status: 200, body: { ok: true } });
	const agents = await until(async () => {
		const answer = await server.get("/agents");
		return answer.status === 200 && answer.body.agents;
	});
	assert.deepEqual(agents.map((agent) => [agent.agent, agent.state, agent.restarts]), [
		["b", "running", 0],
		["main", "running", 0],
	]);

	// A message to each agent is done.
	const own = [await send(project, "--thread-id", "main", "hello main"), await send({ ...project, agent: b }, "--thread-id", "main", "hello b")];
	await until(() => events(project.agent).find((found) => found.id === own[0])?.status === "done");
	await until(() => events(b).find((found) => found.id === own[1])?.status === "done");

	// From a person's terminal in main's directory: straight into b's inbox, as from the coordinator, from no agent.
	const direct = await send(project, "--agent", "b", "--thread-id", "notes", "from a person");
	assert.equal((await until(() => events(b).find((found) => found.id === direct))).metadata["agentX-FromAgent"], undefined);

	// From inside main, with a file: b gets it from main's thread main.
	writeFileSync(join(project.agent, "storage", "workspace", "note.txt"), "a note");
	const id = await agentSend(project, { to: "b", event: { threadId: "notes", content: "for b" }, files: ["storage/workspace/note.txt"] });
	const got = await until(() => events(b).find((found) => found.id === id));
	assert.deepEqual([got.threadId, got.metadata["agentX-FromAgent"], got.metadata["agentX-FromThread"]], ["notes", "main", "main"]);
	assert.equal(readFileSync(join(b, "storage", "workspace", "inbox", id, "note.txt"), "utf8"), "a note");
	assert.equal(got.content, "for b\n\nFiles: `note.txt`");

	// From the model's service tool in main's thread "support": the call names the thread.
	await send(project, "--thread-id", "support", `[tool service ${JSON.stringify({ service: "relay", route: "send", body: { to: "b", event: { threadId: "notes", content: "from-pi" } } })}]`);
	const fromPi = await until(() => events(b).find((found) => found.content === "from-pi"));
	assert.equal(fromPi.metadata["agentX-FromThread"], "support");
});

test("an agent's processes have none of the coordinator's secrets, even when its environment sets them: not the API token, nor a service's key", async (t) => {
	const project = createAgent(model.port);
	writeFileSync(join(project.agent, ".pi", "knowledge", "workflows", "workflows.json"), JSON.stringify({ env: { description: "Notes its environment.", script: "env.ts" } }));
	writeFileSync(
		join(project.agent, ".pi", "knowledge", "workflows", "env.ts"),
		`import { writeFileSync } from "node:fs";
export default async function () { writeFileSync("storage/workspace/env.json", JSON.stringify(process.env)); }`,
	);
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com", services: { api: {}, telegram: { apiUrl: "http://127.0.0.1:1", agents: { main: { chats: [1] } } } } }));
	// As a deployment sets them, in the environment agentx serve starts in.
	const secrets = { AGENTX_API_TOKEN: "the-token", COMPOSIO_API_KEY: "a-composio-key", COMPOSIO_WEBHOOK_SECRET: "a-signing-secret", API_SECRET_SHOP: "a-shop-key", TELEGRAM_BOT_TOKEN_MAIN: "1:a-bot-token" };
	await serve(t, { ...project, env: { ...project.env, ...secrets, NOT_A_SECRET: "kept" } });
	await send(project, "--thread-id", "workflow.env", "{}");
	const file = join(project.agent, "storage", "workspace", "env.json");
	const env = JSON.parse(await until(() => existsSync(file) && readFileSync(file, "utf8")));
	assert.deepEqual(Object.keys(secrets).filter((name) => name in env), []);
	assert.ok(!Object.values(env).some((value) => Object.values(secrets).includes(value)));
	assert.deepEqual([env.NOT_A_SECRET, env.AGENTX_AGENT], ["kept", "main"]);
});

test("an agent sends only to the agents its canSendTo names, which its prompt lists; a refusal is the send's own error", async (t) => {
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	const c = addAgent(project, "c");
	editConfig(project, (config) => ({ agents: { ...config.agents, main: { canSendTo: ["b", "nobody"] }, b: { description: "Files invoices." } } }));
	await serve(t, project);

	const sendTo = (to, content) => serviceCall(project, "relay", "send", JSON.stringify({ to, event: { threadId: "notes", content } }));
	const nobody = await sendTo("nobody", "lost");
	assert.equal(nobody.stderr.trim(), 'The event was not sent: this project has no agent "nobody".');
	const toC = await sendTo("c", "for c");
	assert.equal(toC.stderr.trim(), "The event was not sent: this agent may send events only to b, by its canSendTo in agentx.json.");
	assert.equal(events(c).length, 0);
	// A person's send is held to no agent's canSendTo: from a terminal in main's directory, it goes straight into c's inbox, from no agent.
	const fromPerson = await send(project, "--agent", "c", "--thread-id", "notes", "from a person");
	assert.equal((await until(() => events(c).find((found) => found.id === fromPerson))).metadata["agentX-FromAgent"], undefined);

	// Each prompt lists the agents its agent can send to, with what each does: main only b, which it names; b, without canSendTo, every other agent.
	const hello = await send(project, "--thread-id", "main", "hello main");
	await until(() => events(project.agent).find((found) => found.id === hello)?.status === "done");
	assert.ok(model.systemPrompts.some((prompt) => prompt.includes("<agentx-core-agents>\n# Agents you can send events to") && prompt.includes("\n\n- `b`: Files invoices.\n</agentx-core-agents>")));
	await send({ ...project, agent: b }, "--thread-id", "main", "hello b");
	await until(() => model.systemPrompts.some((prompt) => prompt.includes("\n\n- `c`\n- `main`\n</agentx-core-agents>")));
});

test("a workflow sends from its babysitter thread, which the receiver answers, and the receiver is told which workflow sent it; a send the relay refuses throws in the workflow", async (t) => {
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	addAgent(project, "c");
	editConfig(project, (config) => ({ agents: { ...config.agents, main: { canSendTo: ["b"] } } }));
	writeFileSync(join(project.agent, ".pi", "knowledge", "workflows", "workflows.json"), JSON.stringify({ tell: { description: "Tells b and c.", script: "tell.ts", babysitterThread: "alerts" } }));
	writeFileSync(
		join(project.agent, ".pi", "knowledge", "workflows", "tell.ts"),
		`export default async function (event, ctx) {
	// A workflow's one way out is a service's route, called as the agent: here the relay's. The host names the workflow and its thread, whatever the call says.
	await ctx.service("relay", "send", { to: "b", event: { threadId: "notes", content: "from a workflow", metadata: { order: 7 } } });
	await ctx.service("relay", "send", { to: "c", event: { content: "from a workflow" } });
}`,
	);
	await serve(t, project);

	const run = await send(project, "--thread-id", "workflow.tell", "{}");
	const got = await until(() => events(b).find((found) => found.content === "from a workflow"));
	assert.equal(got.threadId, "notes");
	assert.deepEqual(got.metadata, { order: 7, "agentX-FromAgent": "main", "agentX-FromThread": "alerts", "agentX-FromWorkflow": "tell" });
	// The send to c throws, so the run fails, and its babysitter thread hears why.
	const report = await until(() => events(project.agent).find((found) => found.content.includes("may send events only to b")));
	assert.equal(report.threadId, "alerts");
	await until(() => events(project.agent).find((found) => found.id === run)?.status === "failed");
});

test("a schedule fires when its cron pattern is due, once with fireOnce, never when inactive, and missed fires once with catchUp; a broken entry, and a fire the agent refuses, are reported on main", () => {
	const project = createAgent(model.port);
	const main = project.agent;
	editSettings(main, (settings) => ({ ...settings, agentx: { ...settings.agentx, timezone: "UTC" } }));
	const list = join(main, ".pi", "knowledge", "schedules", "schedules.json");
	writeFileSync(
		list,
		JSON.stringify({
			// First, so that a fire it could not send would hold up the others.
			ghost: { cron: "* * * * *", content: "for a workflow the agent lacks", threadId: "workflow.gone" },
			minutely: { cron: "* * * * *", content: "every minute", threadId: "ticks", metadata: { from: "cron" } },
			once: { cron: "* * * * *", content: "once", fireOnce: true },
			off: { cron: "* * * * *", content: "off", isActive: false },
			hourly: { cron: "0 * * * *", content: "hourly" },
			// A workflow's schedule may give its parameters in metadata alone; any other needs content.
			report: { cron: "* * * * *", threadId: "workflow.report", metadata: { month: "january", pages: 2 } },
			broken: { cron: "nope", content: "x" },
			mute: { cron: "* * * * *", threadId: "ticks" },
			late: { cron: "0 * * * *", content: "late", catchUp: true },
		}),
	);
	writeFileSync(join(main, ".pi", "knowledge", "workflows", "workflows.json"), JSON.stringify({ report: { description: "Writes the month's report.", script: "report.ts" } }));
	writeFileSync(join(main, ".pi", "knowledge", "workflows", "report.ts"), "export default async function () {}");
	const fired = (content) => inboxEvents(main).filter((mail) => mail.event.content === content);
	const minute = 60_000;
	const t0 = Date.UTC(2026, 0, 1, 0, 0, 30);

	const scheduler = new Scheduler(main, join(main, "storage"));
	scheduler.tick(t0);
	assert.equal(inboxEvents(main).filter((mail) => mail.event.metadata.source === "schedule" && mail.event.threadId !== "main").length, 0, "nothing before a schedule was seen");
	assert.match(inboxEvents(main).find((mail) => mail.event.threadId === "main").event.content, /schedule "broken" is skipped: CronPattern/);
	scheduler.tick(t0 + minute);
	scheduler.tick(t0 + 2 * minute);
	const [first, second] = fired("every minute");
	assert.deepEqual([first.sentAt, second.sentAt], [Date.UTC(2026, 0, 1, 0, 1), Date.UTC(2026, 0, 1, 0, 2)]);
	assert.deepEqual([first.event.threadId, first.event.metadata, first.facts], ["ticks", { from: "cron", source: "schedule" }, { "agentX-Schedule": "minutely" }]);
	assert.deepEqual([fired("once").length, fired("off").length], [1, 0]);
	const report = inboxEvents(main).find((mail) => mail.event.threadId === "workflow.report");
	assert.deepEqual([report.event.content, report.event.metadata], ["", { month: "january", pages: 2, source: "schedule" }]);
	assert.ok(inboxEvents(main).some((mail) => mail.event.content.endsWith('schedule "mute" is skipped: it needs content, the text of its event, unless it runs a workflow.')));
	// Sent as every sender's events are, the fire for a workflow the agent does not have is refused: it is reported once, and the others fire.
	assert.deepEqual(fired("for a workflow the agent lacks"), []);
	assert.deepEqual(
		inboxEvents(main).filter((mail) => mail.event.key.startsWith("schedule-error:ghost:")).map((mail) => mail.event.content),
		[`${list}: schedule "ghost" did not fire: Agent "main" has no workflow "gone".`],
	);

	// agentx serve was down for three hours: a new coordinator reads what this one kept. Without catchUp the missed fires are skipped; with it, one late fire.
	new Scheduler(main, join(main, "storage")).tick(t0 + 180 * minute);
	assert.deepEqual([fired("every minute").length, fired("hourly").length], [2, 0]);
	assert.deepEqual(fired("late").map((mail) => mail.sentAt), [Date.UTC(2026, 0, 1, 1)]);
});

test("the scheduler fires nothing while the coordinator stops", () => {
	const project = createAgent(model.port);
	const main = project.agent;
	writeFileSync(join(main, ".pi", "knowledge", "schedules", "schedules.json"), JSON.stringify({ tick: { cron: "* * * * * *", content: "tick" } }));
	let stopping = true;
	let work;
	const agents = [{ name: "main", root: main, storage: join(main, "storage") }];
	new SchedulerService().onStart({ name: "scheduler", config: {}, secrets: {}, agents, stopping: () => stopping, every: (_ms, run) => (work = run) });
	// The first look at a schedule writes what was seen; while stopping there is none.
	work();
	assert.ok(!existsSync(join(main, "storage", "schedule-state.json")));
	stopping = false;
	work();
	assert.ok(existsSync(join(main, "storage", "schedule-state.json")));
});

test("a killed agent process is started again; the API stops and starts an agent; Ctrl-C lets running work finish and agentx serve exits 0; a failing agent makes /agents 503", async (t) => {
	const project = createAgent(model.port);
	// An agent whose the agent's process stops at once: its settings are wrong.
	addAgent(project, "broken", { runner: { maxThreads: -1 } });
	const server = await serve(t, project);
	const pid = await until(async () => (await server.get("/agents")).body.agents.find((agent) => agent.agent === "main" && agent.state === "running")?.pid);
	const agents = await server.get("/agents");
	assert.equal(agents.status, 503);
	assert.match(agents.body.agents.find((agent) => agent.agent === "broken").lastExit ?? "", /exited with code 1/);
	assert.equal((await server.get("/health")).status, 200);

	process.kill(pid, "SIGKILL");
	const restarted = await until(async () => (await server.get("/agents")).body.agents.find((agent) => agent.agent === "main" && agent.state === "running" && agent.pid !== pid));
	assert.equal(restarted.restarts, 1);
	assert.match(restarted.lastExit, /stopped by SIGKILL/);

	// The API stops and starts an agent, with the API token only. A stopped agent is no fault, so /agents is 503 still only for the broken one.
	assert.equal((await fetch(`${server.address}/agents/main/stop`, { method: "POST" })).status, 401);
	assert.equal((await server.post("/agents/nobody/stop")).status, 404);
	assert.equal((await server.post("/agents/main/stop")).status, 202);
	await until(async () => (await server.get("/agents")).body.agents.find((agent) => agent.agent === "main").state === "stopped");
	assert.equal(alive(restarted.pid), false);
	assert.equal((await server.post("/agents/main/start")).status, 202);
	const again = await until(async () => (await server.get("/agents")).body.agents.find((agent) => agent.agent === "main" && agent.state === "running"));
	assert.equal(again.restarts, 0);

	const id = await send(project, "--thread-id", "main", "[sleep 2] finish me");
	await until(() => events(project.agent).find((found) => found.id === id)?.entryId);
	// To the whole process group, as a terminal sends it.
	process.kill(-server.child.pid, "SIGINT");
	assert.equal(await server.exited, 0);
	assert.equal(events(project.agent).find((found) => found.id === id).status, "done");
	assert.equal(alive(again.pid), false);
});

test("killing agentx serve ends the agents' processes", async (t) => {
	const project = createAgent(model.port);
	const server = await serve(t, project);
	const pid = await until(async () => (await server.get("/agents")).body.agents[0]?.pid);
	server.child.kill("SIGKILL");
	await until(() => !alive(pid), 10_000);
});

test("services start with their config, the public URL and only their own secrets, poll without overlap, serve their routes under /services/<name>/, private with the API token or public, and stop last; one that fails to start is off", async (t) => {
	const errors = t.mock.method(console, "error", () => {}).mock;
	const agentX = mkdtempSync(join(tmpdir(), "agentx-services-"));
	writeFileSync(join(agentX, "agentx.json"), JSON.stringify({ agents: {}, publicUrl: "https://agents.example.com", services: { probe: { greeting: "hi" }, broken: {}, missing: {} } }));
	writeFileSync(join(agentX, ".env"), "PROBE_KEY=from-file\nOTHER_KEY=not-its-own\nAGENTX_API_TOKEN=the-token\n");
	process.env.PROBE_ENV = "from-env";
	const log = [];
	let running = 0;
	let runs = 0;
	class Probe extends Service {
		secrets = ["PROBE_KEY", "PROBE_ENV", "PROBE_MISSING"];
		onStart(context) {
			log.push(["start", context.config, context.secrets, context.publicUrl, context.stopping()]);
			// A run slower than its interval, which must never overlap itself, and one that always throws.
			context.every(5, async () => {
				running += 1;
				runs += 1;
				if (running > 1) log.push("overlapped");
				await sleep(20);
				running -= 1;
			});
			context.every(5, () => {
				throw new Error("a failing run");
			});
		}
		routes = [
			{ method: "POST", path: "hook/:id", access: "public", summary: "A webhook.", handle: ({ params, body }) => ({ status: 200, body: { params, body: body.toString() } }) },
			{ method: "GET", path: "mine", summary: "Needs the API token.", handle: () => ({ status: 200, body: { ok: true } }) },
			{ method: "POST", path: "throws", access: "public", summary: "Fails.", handle: () => { throw new Error("a failing request"); } },
			{ method: "POST", path: "nothing", access: "public", summary: "Answers nothing.", handle: () => undefined },
		];
		onStop() {
			log.push(["stop", running]);
		}
	}
	class Broken extends Service {
		routes = [{ method: "POST", path: "hook", access: "public", summary: "Never served.", handle: () => ({ status: 200 }) }];
		onStart(context) {
			context.every(5, () => log.push("broken ran"));
			throw new Error("no token");
		}
	}
	// `unlisted` is not in agentx.json, so it is not started.
	const coordinator = new Coordinator(agentX, { probe: Probe, broken: Broken, unlisted: Probe });
	const address = await coordinator.start("127.0.0.1", 0);
	t.after(() => coordinator.stop(true));
	assert.deepEqual(coordinator.servicesOn(), ["relay", "scheduler", "composio", "probe"]);
	assert.deepEqual(log[0], ["start", { greeting: "hi" }, { PROBE_KEY: "from-file", PROBE_ENV: "from-env" }, "https://agents.example.com", false]);

	const call = (method, path, options) => request(address, method, path, options);
	const post = (path, body) => call("POST", path, { body });
	assert.deepEqual(await post("/services/probe/hook/a?x=1", "payload"), { status: 200, body: JSON.stringify({ params: { id: "a" }, body: "payload" }) });
	assert.equal((await call("GET", "/services/probe/hook/a")).status, 405);
	// A private route needs the API token.
	assert.equal((await call("GET", "/services/probe/mine")).status, 401);
	assert.equal((await call("GET", "/services/probe/mine", { token: "a-wrong-token" })).status, 401);
	assert.deepEqual(await call("GET", "/services/probe/mine", { token: "the-token" }), { status: 200, body: '{"ok":true}' });
	const { routes } = JSON.parse((await call("GET", "/routes", { token: "the-token" })).body);
	assert.deepEqual(routes.find((route) => route.path === "/services/probe/hook/:id"), { method: "POST", path: "/services/probe/hook/:id", access: "public", summary: "A webhook." });
	assert.deepEqual(routes.find((route) => route.path === "/agents/:agent/stop").access, "private");
	assert.equal(routes.find((route) => route.path === "/health").access, "public");
	assert.equal((await post("/services/probe/hook/a", Buffer.alloc(1024 * 1024 + 1))).status, 413);
	assert.equal((await post("/services/broken/hook", "")).status, 404);
	assert.equal((await post("/services/unlisted/hook", "")).status, 404);
	assert.equal((await post("/health", "")).status, 405);
	// A request the service fails on answers 500, and the coordinator goes on.
	assert.equal((await post("/services/probe/throws", "")).status, 500);
	assert.equal((await post("/services/probe/nothing", "")).status, 500);
	assert.equal((await fetch(`${address}/health`)).status, 200);

	await until(() => runs >= 3, 5000);
	await coordinator.stop();
	// The run in progress ended before onStop, and none runs after it.
	assert.deepEqual(log.at(-1), ["stop", 0]);
	const ran = runs;
	await sleep(30);
	assert.equal(runs, ran);
	assert.ok(!log.includes("overlapped") && !log.includes("broken ran"));
	const said = errors.calls.map((call) => call.arguments[0]);
	assert.ok(said.includes('Service "broken" is off: no token'));
	assert.ok(said.some((line) => /names service "missing", which neither agentx nor agent-x\/services\/ has; it is skipped\.$/.test(line)));
	assert.ok(said.includes("probe: a failing run"));
});

test("a service delivers into an agent's inbox with agentX-Service, once per key, with files given by their content, and not to an agent the project does not have, nor a file whose name holds a folder", async (t) => {
	const project = createAgent(model.port);
	editConfig(project, (config) => ({ ...config, services: { courier: {} } }));
	const outcomes = [];
	class Courier extends Service {
		onStart(context) {
			// Services start before the agents, so the event waits in the inbox.
			const event = { content: "from a webhook", key: "delivery-1", metadata: { source: "courier" } };
			// A file given by its content is written into the event's folder, with no file of the service's own.
			const first = context.deliver("main", event, [{ name: "body", content: Buffer.from("the body") }]);
			outcomes.push(first, context.deliver("main", event) === first);
			for (const [agent, files] of [["nobody", []], ["main", [{ name: "../escape", content: "x" }]]]) {
				try {
					context.deliver(agent, { ...event, key: "delivery-2" }, files);
				} catch (error) {
					outcomes.push(error.message);
				}
			}
		}
	}
	const coordinator = new Coordinator(join(projectRoot(project), "agent-x"), { courier: Courier });
	t.after(() => coordinator.stop(true));
	await coordinator.start("127.0.0.1", 0);
	await coordinator.stop(true);
	const [id, same, ...refused] = outcomes;
	assert.deepEqual([same, refused], [true, ['This project has no agent "nobody".', 'A file of an event cannot be called "../escape".']]);
	const inbox = join(project.agent, "storage", "workspace", "inbox");
	const mail = read(inbox, id);
	assert.deepEqual([mail.event.content, mail.event.metadata, mail.facts], ["from a webhook\n\nFiles: `body`", { source: "courier" }, { "agentX-Service": "courier" }]);
	assert.equal(readFileSync(join(inbox, id, "body"), "utf8"), "the body");
	assert.ok(!existsSync(join(project.agent, "storage", "workspace", "escape")));
});

test("the project's own services, in agent-x/services/<name>/index.ts, run when agentx.json lists them, with their config, only their secrets and their routes; one that cannot load is off alone", async (t) => {
	const errors = t.mock.method(console, "error", () => {}).mock;
	const project = createAgent(model.port);
	const agentX = join(projectRoot(project), "agent-x");
	const service = (name, source) => {
		mkdirSync(join(agentX, "services", name), { recursive: true });
		writeFileSync(join(agentX, "services", name, "index.ts"), source);
	};
	// TypeScript as a developer writes it: Node strips the types.
	service(
		"echo",
		`import type { ApiRequest, ApiResponse, ServiceContext, ServiceDefinition } from "@cognisphere-sh/agentx";
import { started } from "./started.ts";

export default class Echo implements ServiceDefinition {
	secrets = ["ECHO_KEY"];
	routes = [
		{ method: "POST" as const, path: "in", access: "public" as const, summary: "Delivers the body to main.", handle: (request: ApiRequest) => this.receive(request) },
		{ method: "POST" as const, path: "who", access: "agent" as const, summary: "Says which agent calls.", handle: ({ agent, body }: ApiRequest) => ({ status: 200, body: { agent: agent?.name, said: JSON.parse(body.toString("utf8")) } }) },
	];
	private context!: ServiceContext;

	onStart(context: ServiceContext): void {
		this.context = context;
		started.push({ config: context.config, secrets: context.secrets });
	}

	private receive({ body }: ApiRequest): ApiResponse {
		const id: string = this.context.deliver("main", { key: "echo-1", content: body.toString("utf8"), metadata: { source: "echo" } });
		return { status: 200, body: { event: id } };
	}
}
`,
	);
	writeFileSync(join(agentX, "services", "echo", "started.ts"), "export const started: unknown[] = [];\n(globalThis as Record<string, unknown>).echoStarted = started;\n");
	service("unlisted", "export default class Unlisted {}\n");
	service("throws", 'throw new Error("it broke on import");\n');
	service("noclass", "export default 42;\n");
	service("badshape", 'export default class BadShape { routes = "not a list"; }\n');
	service("relay", "export default class Relay {}\n");
	editConfig(project, (config) => ({ ...config, services: { echo: { greeting: "hi" }, throws: {}, noclass: {}, badshape: {} } }));
	writeFileSync(join(agentX, ".env"), "ECHO_KEY=the-key\nOTHER_KEY=not-its-own\nAGENTX_API_TOKEN=the-token\n");

	const coordinator = new Coordinator(agentX);
	t.after(() => coordinator.stop(true));
	const address = await coordinator.start("127.0.0.1", 0);
	assert.deepEqual(coordinator.servicesOn(), ["relay", "scheduler", "composio", "echo"]);
	assert.deepEqual(globalThis.echoStarted, [{ config: { greeting: "hi" }, secrets: { ECHO_KEY: "the-key" } }]);
	const response = await request(address, "POST", "/services/echo/in", { body: "hello from a webhook" });
	assert.equal(response.status, 200);
	const mail = read(join(project.agent, "storage", "workspace", "inbox"), JSON.parse(response.body).event);
	assert.deepEqual([mail.event.content, mail.event.metadata, mail.facts], ["hello from a webhook", { source: "echo" }, { "agentX-Service": "echo" }]);
	const { routes } = JSON.parse((await request(address, "GET", "/routes", { token: "the-token" })).body);
	assert.ok(routes.some((route) => route.path === "/services/echo/in" && route.access === "public"));
	// A route for the agents: the agent calls with the token the coordinator gave it, which names it; the API token is not an agent's.
	assert.deepEqual(await callService(project.agent, "echo", "who", { x: 1 }), { agent: "main", said: { x: 1 } });
	assert.equal((await request(address, "POST", "/services/echo/who", { body: "{}", token: "the-token" })).status, 401);
	await coordinator.stop(true);

	const said = errors.calls.map((call) => call.arguments[0]);
	assert.ok(said.includes('Service "throws" is off: it broke on import'));
	assert.ok(said.includes('Service "noclass" is off: services/noclass/index.ts has no default export class.'));
	assert.ok(said.some((line) => line.startsWith('Service "badshape" is off: services/badshape/index.ts: each route needs')));
	assert.ok(said.includes("agent-x/services/relay has the name of one of agentx's services; it is not run."));
	assert.ok(said.some((line) => line.startsWith("agent-x/services/unlisted is not listed under \"services\"")));
});

test("the host follows no link in an agent's storage to its inbox: an inbox that is a link gets no event", async (t) => {
	const project = createAgent(model.port);
	const main = project.agent;
	const b = addAgent(project, "b");
	await relayFor(t, main);
	// b points its inbox at main's: an event for b must not land there.
	const bInbox = join(b, "storage", "workspace", "inbox");
	rmSync(bInbox, { recursive: true, force: true });
	symlinkSync(join(main, "storage", "workspace", "inbox"), bInbox);
	await assert.rejects(sendEvent(main, { content: "for b" }, { to: "b" }), /is a link, which the host does not follow in an agent's storage/);
	assert.equal(inboxEvents(main).length, 0);
});

/** The headers Composio signs `body` with: `secret` as it is, the key of a base64 HMAC-SHA256 of `<id>.<seconds>.<body>`. */
function composioHeaders(secret, id, body, seconds = Math.floor(Date.now() / 1000)) {
	const signature = createHmac("sha256", secret).update(`${id}.${seconds}.${body}`).digest("base64");
	return { "webhook-id": id, "webhook-timestamp": String(seconds), "webhook-signature": `v1,${signature}` };
}

test("Composio's webhook delivers a signed trigger event to the agent whose Composio user id it names, once per webhook-id, with its data in data.json and its time in the agent's time zone; a request not signed with the secret, or old, gets 401, and one for no agent 200 and no event", async (t) => {
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	editSettings(b, (settings) => ({ ...settings, agentx: { ...settings.agentx, timezone: "Asia/Kolkata" } }));
	const userId = JSON.parse(readFileSync(join(b, ".pi", "settings.json"), "utf8")).agentx.composio.userId;
	const secret = "0f".repeat(32);
	const server = await serve(t, project, `COMPOSIO_WEBHOOK_SECRET=${secret}\n`);
	const webhook = async (body, headers) => (await fetch(`${server.address}/services/composio/webhook`, { method: "POST", body, headers })).status;
	const composioEvent = (id, user, type = "composio.trigger.message") =>
		JSON.stringify({
			id,
			timestamp: "2026-11-15T10:00:00.000Z",
			type,
			metadata: { trigger_slug: "GMAIL_NEW_GMAIL_MESSAGE", toolkit_slug: "gmail", trigger_id: "ti_1", connected_account_id: "ca_1", auth_config_id: "ac_1", user_id: user, log_id: "log_1" },
			data: { subject: "hello" },
		});

	const body = composioEvent("msg_1", userId);
	const signed = composioHeaders(secret, "msg_1", body);
	// Composio sends it again, as after an answer it did not get: one event. Another signature beside the right one is allowed.
	assert.equal(await webhook(body, signed), 200);
	assert.equal(await webhook(body, { ...signed, "webhook-signature": `v1,${Buffer.alloc(32).toString("base64")} ${signed["webhook-signature"]}` }), 200);
	const got = await until(() => events(b).find((found) => found.metadata.source === "composio"));
	assert.equal(got.threadId, "main");
	assert.equal(got.content, "Composio trigger GMAIL_NEW_GMAIL_MESSAGE fired. Its event's data is in data.json.\n\nFiles: `data.json`");
	const { trigger, "trigger-id": triggerId, account, "event-time": eventTime, "agentX-Service": service } = got.metadata;
	assert.deepEqual([trigger, triggerId, account, eventTime, service], ["GMAIL_NEW_GMAIL_MESSAGE", "ti_1", "ca_1", "Sunday 2026-11-15 15:30:00 GMT+5:30", "composio"]);
	assert.deepEqual(JSON.parse(readFileSync(join(b, "storage", "workspace", "inbox", got.id, "data.json"), "utf8")), { subject: "hello" });

	// Not signed with the secret, a signature of another length, none, a changed body, or older than 300 s: 401.
	assert.equal(await webhook(body, composioHeaders("1e".repeat(32), "msg_1", body)), 401);
	assert.equal(await webhook(body, { ...signed, "webhook-signature": "v1,c2hvcnQ=" }), 401);
	assert.equal(await webhook(body, {}), 401);
	assert.equal(await webhook(body.replace("hello", "hullo"), signed), 401);
	assert.equal(await webhook(body, composioHeaders(secret, "msg_1", body, Math.floor(Date.now() / 1000) - 301)), 401);
	// For no agent of the project, or of another type: 200, so Composio does not send it again, and no event.
	for (const [id, ignored] of [["msg_2", composioEvent("msg_2", "someone@else")], ["msg_3", composioEvent("msg_3", null)], ["msg_4", composioEvent("msg_4", userId, "composio.trigger.disabled")]]) {
		assert.equal(await webhook(ignored, composioHeaders(secret, id, ignored)), 200);
	}
	assert.match(server.output(), /composio: event msg_2 is ignored: no agent has Composio user id "someone@else"\./);
	assert.deepEqual(readdirSync(join(b, "storage", "workspace", "inbox")).filter((name) => !name.startsWith(".")), [got.id]);
	assert.equal(events(project.agent).filter((found) => found.metadata.source === "composio").length, 0);
	assert.equal(events(b).filter((found) => found.metadata.source === "composio").length, 1);
});

/** Asks for the secret `name` of the agent with `use`, as the agent, and submits `value` on the page of the link as a person would. */
async function submitSecret(server, project, agent, name, use, value) {
	const asked = await serviceCall({ ...project, agent }, "secrets", "request", JSON.stringify({ name, description: `The key of ${name}.`, use }));
	assert.equal(asked.status, 0, asked.stderr);
	const path = new URL(JSON.parse(asked.stdout).url).pathname;
	const response = await fetch(`${server.address}${path}`, { method: "POST", body: new URLSearchParams({ value }) });
	assert.equal(response.status, 200);
	return path;
}

test("an agent keeps its webhooks through the webhooks service: one runs the workflow it names with the request's body and headers; a wrong token, a deleted webhook or an old URL gets 404, and a webhook whose workflow is gone 503, which main hears of once", async (t) => {
	const project = createAgent(model.port);
	const knowledge = join(project.agent, ".pi", "knowledge");
	const workspace = join(project.agent, "storage", "workspace");
	// The workflow reads the request from the event's folder, as the webhooks skill shows.
	writeFileSync(join(knowledge, "workflows", "workflows.json"), JSON.stringify({ "call-ended": { description: "Notes a call that ended.", script: "call-ended.ts" } }));
	writeFileSync(
		join(knowledge, "workflows", "call-ended.ts"),
		`import { readFileSync, writeFileSync } from "node:fs";
export default async function (event) {
	const body = JSON.parse(readFileSync(\`storage/workspace/inbox/\${event.id}/body\`, "utf8"));
	const headers = JSON.parse(readFileSync(\`storage/workspace/inbox/\${event.id}/headers.json\`, "utf8"));
	writeFileSync(\`storage/workspace/\${body.call_id}.json\`, JSON.stringify({ body, provider: headers["x-provider"], metadata: event.metadata }));
}`,
	);
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com/", services: { webhooks: {} } }));
	const server = await serve(t, project);
	const webhooks = (route, body = {}) => serviceCall(project, "webhooks", route, JSON.stringify(body));
	const calls = { name: "calls", workflow: "call-ended", description: "Retell agent a1's webhook_url" };
	const path = (output) => /^https:\/\/agents\.example\.com(\/services\/webhooks\/main\/[\w-]+\/[\w-]{43})$/.exec(JSON.parse(output).url)?.[1];

	// Not without its workflow, a name or a description.
	assert.match((await webhooks("create", { ...calls, workflow: "nope" })).stderr, /^The webhook was not made: you have no workflow "nope"\./m);
	assert.match((await webhooks("create", { ...calls, name: "a b" })).stderr, /"name" has only letters, digits and dashes/);
	assert.match((await webhooks("create", { ...calls, description: " " })).stderr, /"description" says who calls it/);
	const made = await webhooks("create", calls);
	assert.equal(made.status, 0, made.stderr);
	const first = path(made.stdout);
	assert.ok(first, made.stdout);
	assert.equal(JSON.parse(made.stdout).note, "Set this URL where the service that calls it is set up.");

	const call = (to, body = JSON.stringify({ event: "call_ended", call_id: "c1" })) =>
		fetch(`${server.address}${to}`, { method: "POST", body, headers: { "content-type": "application/json", "x-provider": "retell" } }).then((response) => response.status);
	assert.equal(await call(first), 200);
	const got = JSON.parse(await until(() => existsSync(join(workspace, "c1.json")) && readFileSync(join(workspace, "c1.json"), "utf8")));
	assert.deepEqual(got.body, { event: "call_ended", call_id: "c1" });
	assert.equal(got.provider, "retell");
	const { source, webhook: name, "content-type": contentType, "agentX-Service": service } = got.metadata;
	assert.deepEqual([source, name, contentType, service], ["webhook", "calls", "application/json", "webhooks"]);
	const run = await until(() => events(project.agent).find((found) => found.metadata.webhook === "calls" && found.status === "done"));
	assert.equal(run.threadId, "workflow.call-ended");

	// A wrong token, a webhook or an agent the project does not have: 404, all alike. A GET too, as the hook echoes nothing.
	assert.equal(await call(first.replace(/[\w-]{43}$/, "x".repeat(43))), 404);
	assert.equal(await call(`/services/webhooks/main/other/${"x".repeat(43)}`), 404);
	assert.equal(await call(first.replace("/main/", "/nobody/")), 404);
	assert.equal((await fetch(`${server.address}${first}`)).status, 404);
	// A token shortened by hand never matches.
	const hooks = JSON.parse(readFileSync(join(knowledge, "webhooks", "webhooks.json"), "utf8"));
	writeFileSync(join(knowledge, "webhooks", "webhooks.json"), JSON.stringify({ ...hooks, short: { workflow: "call-ended", description: "By hand.", token: "abc" } }));
	assert.equal(await call("/services/webhooks/main/short/abc"), 404);
	// Made again, such a webhook gets a token long enough, so a new URL.
	assert.match(JSON.parse((await webhooks("create", { name: "short", workflow: "call-ended", description: "By hand." })).stdout).note, /^Set this URL/);

	// The list shows each webhook's URL, workflow, description and its log's last line, in the agent's time zone.
	const [listed] = JSON.parse((await webhooks("list")).stdout).webhooks;
	assert.deepEqual([listed.name, listed.workflow, listed.description], ["calls", "call-ended", "Retell agent a1's webhook_url"]);
	assert.equal(new URL(listed.url).pathname, first);
	assert.match(listed.lastRequest, /^\w+day \d{4}-\d{2}-\d{2} [\d:]+ GMT\S* 200 event [\w-]{12}$/);

	// Made again, it keeps its URL; rotated, it gets a new one and the old answers 404; deleted, it answers 404.
	const again = await webhooks("create", calls);
	assert.deepEqual([path(again.stdout), JSON.parse(again.stdout).note], [first, "Its URL is the same."]);
	const second = path((await webhooks("rotate", { name: "calls" })).stdout);
	assert.ok(second && second !== first);
	assert.equal(await call(first), 404);
	assert.equal(await call(second, JSON.stringify({ call_id: "c2" })), 200);
	await until(() => existsSync(join(workspace, "c2.json")));
	assert.deepEqual(JSON.parse((await webhooks("delete", { name: "calls" })).stdout), { deleted: "calls", description: "Retell agent a1's webhook_url" });
	assert.equal(await call(second), 404);
	assert.match((await webhooks("delete", { name: "calls" })).stderr, /^You have no webhook "calls"\.$/m);

	// A webhook whose workflow is gone answers 503, so its caller sends again, and main hears of it once.
	const gone = path((await webhooks("create", { name: "sms", workflow: "call-ended", description: "ClickSend inbound SMS rule 7" })).stdout);
	writeFileSync(join(knowledge, "workflows", "workflows.json"), "{}");
	assert.equal(await call(gone), 503);
	assert.equal(await call(gone), 503);
	const report = await until(() => events(project.agent).find((found) => found.metadata.webhook === "sms"));
	assert.equal(report.threadId, "main");
	assert.match(report.content, /^Webhook `sms` was called, but the request could not be delivered, so it got 503 and its caller may send it again: Agent "main" has no workflow "call-ended"\./);
	await until(() => inboxEvents(project.agent).length === 0);
	assert.equal(events(project.agent).filter((found) => found.metadata.webhook === "sms").length, 1);
	assert.match(readFileSync(join(workspace, "webhook-logs", "sms.log"), "utf8"), /( 503 not delivered: Agent "main" has no workflow "call-ended"\.\n.*){2}$/);
});

test("a webhook checks each request with a secret a person submitted for it, and for no other webhook; it answers what its respond says, and echoes a handshake's value; a secret's link is good once, and opening it does not use it", async (t) => {
	const project = createAgent(model.port);
	const knowledge = join(project.agent, ".pi", "knowledge");
	writeFileSync(join(knowledge, "workflows", "workflows.json"), JSON.stringify({ note: { description: "Does nothing.", script: "note.ts" } }));
	writeFileSync(join(knowledge, "workflows", "note.ts"), "export default async function () {}\n");
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com", services: { webhooks: {}, secrets: {} } }));
	const server = await serve(t, project);
	const call = async (service, route, body = {}) => {
		const done = await serviceCall(project, service, route, JSON.stringify(body));
		return done.status === 0 ? JSON.parse(done.stdout) : done.stderr;
	};
	const verify = { type: "hmac-sha256", header: "X-Sig", prefix: "sha256=", signed: "v0:{header.x-time}:{body}", secret: "hook-key" };
	const made = await call("webhooks", "create", { name: "signed", workflow: "note", description: "A shop's order hook.", verify, respond: { status: 202, body: { ok: true } } });
	assert.match(made.note, /Until a person submits the secret "hook-key" for \{ "webhook": "signed" \}, its requests get 503/);
	const hook = new URL(made.url).pathname;
	const post = (path, body, headers = {}) => fetch(`${server.address}${path}`, { method: "POST", body, headers });
	const body = '{"order": 1}';
	const sig = (key) => `sha256=${createHmac("sha256", key).update(`v0:77:${body}`).digest("hex").toUpperCase()}`;

	// Without its secret, 503, and main hears why.
	assert.equal((await post(hook, body, { "x-sig": sig("k3y"), "x-time": "77" })).status, 503);
	const report = await until(() => events(project.agent).find((found) => found.metadata.webhook === "signed"));
	assert.match(report.content, /no person has submitted the secret "hook-key"/);

	// The agent asks; the link's page names the agent, the secret and its use, with what the agent wrote as text. Opening it leaves it good.
	assert.match(await call("secrets", "request", { name: "hook-key", description: "x", use: { webhook: "a b" } }), /^The secret was not asked for: .*"a b" is no webhook's name\.$/m);
	const asked = await call("secrets", "request", { name: "hook-key", description: "The <b>signing</b> secret, in the shop's settings.", use: { webhook: "signed" }, thread: "ops" });
	const link = new URL(asked.url).pathname;
	assert.match(link, /^\/services\/secrets\/submit\/[\w-]{43}$/);
	for (const _ of [1, 2]) {
		const page = await fetch(`${server.address}${link}`);
		const html = await page.text();
		assert.deepEqual([page.status, page.headers.get("content-type")], [200, "text/html; charset=utf-8"]);
		assert.match(html, /The agent <b>main<\/b> asks for the secret <b>hook-key<\/b>/);
		assert.match(html, /The &#60;b&#62;signing&#60;\/b&#62; secret/);
		assert.match(html, /only to check the requests that reach the agent's webhook <b>signed<\/b>/);
	}
	assert.deepEqual((await call("secrets", "list")).secrets, [{ name: "hook-key", description: "The <b>signing</b> secret, in the shop's settings.", use: { webhook: "signed" }, status: "waits for a person" }]);
	assert.equal((await post(link, new URLSearchParams({ value: " " }))).status, 400);
	assert.equal((await post(link, new URLSearchParams({ value: " k3y\n" }))).status, 200);
	// Used once: the link is gone, for a page and for another value.
	assert.equal((await fetch(`${server.address}${link}`)).status, 404);
	assert.equal((await post(link, new URLSearchParams({ value: "other" }))).status, 404);
	const told = await until(() => events(project.agent).find((found) => found.metadata.secret === "hook-key"));
	assert.deepEqual([told.threadId, told.metadata["agentX-Service"]], ["ops", "secrets"]);
	assert.match(told.content, /^A person submitted the secret `hook-key` .* Webhook `signed` checks its requests with it from now on\.$/);
	// The agent sees that it is submitted, never its value; the store is the coordinator's, outside the agent's storage.
	const listed = await serviceCall(project, "secrets", "list");
	assert.equal(JSON.parse(listed.stdout).secrets[0].status, "submitted");
	assert.ok(!listed.stdout.includes("k3y"));
	const store = join(projectRoot(project), "agent-x", "storage", ".secrets.json");
	assert.equal(statSync(store).mode & 0o777, 0o600);
	assert.equal(JSON.parse(readFileSync(store, "utf8")).secrets.main["hook-key"].value, "k3y");

	// Signed with the secret, over the text the hook says: the answer its respond gives. Another key, or another body: 401.
	const ok = await post(hook, body, { "x-sig": sig("k3y"), "x-time": "77" });
	assert.deepEqual([ok.status, await ok.json()], [202, { ok: true }]);
	assert.equal((await post(hook, body, { "x-sig": sig("wrong"), "x-time": "77" })).status, 401);
	assert.equal((await post(hook, body, { "x-sig": sig("k3y"), "x-time": "78" })).status, 401);
	assert.equal((await post(hook, body)).status, 401);
	assert.match(readFileSync(join(project.agent, "storage", "workspace", "webhook-logs", "signed.log"), "utf8"), / 202 event [\w-]{12}\n.* 401 not authenticated by its "verify"\n/);

	// The secret is that webhook's alone: another that names it gets 503.
	const other = await call("webhooks", "create", { name: "other", workflow: "note", description: "Another.", verify: { type: "header", header: "X-Key", secret: "hook-key" } });
	assert.equal((await post(new URL(other.url).pathname, body, { "x-key": "k3y" })).status, 503);

	// A handshake: a field of the body or of the query comes back as text, with no event; any other request is an event.
	assert.match(await call("webhooks", "create", { name: "shake", workflow: "note", description: "Slack.", respond: { echo: "challenge" } }), /for "respond", "echo" is "body\.<field>" or "query\.<name>"\./);
	const slack = new URL((await call("webhooks", "create", { name: "shake", workflow: "note", description: "Slack.", respond: { echo: "body.challenge" } })).url).pathname;
	const shaken = await post(slack, '{"type": "url_verification", "challenge": "abc"}');
	assert.deepEqual([shaken.status, shaken.headers.get("content-type"), await shaken.text()], [200, "text/plain; charset=utf-8", "abc"]);
	assert.deepEqual(Object.keys(await (await post(slack, '{"type": "event"}')).json()), ["event"]);
	const meta = new URL((await call("webhooks", "create", { name: "meta", workflow: "note", description: "Meta.", respond: { echo: "query.hub.challenge" } })).url).pathname;
	const echoed = await fetch(`${server.address}${meta}?hub.mode=subscribe&hub.challenge=42`);
	assert.deepEqual([echoed.status, await echoed.text()], [200, "42"]);
	assert.equal((await fetch(`${server.address}${meta}`)).status, 404);
	await until(() => inboxEvents(project.agent).length === 0);
	assert.equal(events(project.agent).filter((found) => found.metadata.webhook === "shake").length, 1);

	// Deleted, a secret is gone.
	assert.deepEqual(await call("secrets", "delete", { name: "hook-key" }), { deleted: "hook-key" });
	assert.match(await call("secrets", "delete", { name: "hook-key" }), /^You have no secret "hook-key"\.$/m);
	assert.equal((await post(hook, body, { "x-sig": sig("k3y"), "x-time": "77" })).status, 503);
});

/** A fake Telegram Bot API on a free port: it records each call, refuses a token it does not know, and serves one small file and one too big. */
async function fakeTelegram(t, tokens) {
	const calls = [];
	const server = createServer(async (request, response) => {
		const chunks = [];
		for await (const chunk of request) chunks.push(chunk);
		const [, kind, token, ...rest] = /^\/(file\/)?bot([^/]+)\/(.*)$/.exec(request.url) ?? [];
		const answer = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
		if (!tokens.includes(token)) return answer(401, { ok: false, description: "Unauthorized" });
		if (kind) return response.end(`the bytes of ${rest.join("/")}`);
		// An upload comes as a form, kept as its text.
		const text = Buffer.concat(chunks).toString();
		const params = (request.headers["content-type"] ?? "").startsWith("multipart/") ? { form: text } : JSON.parse(text || "{}");
		calls.push({ token, method: rest[0], params });
		if (rest[0] === "sendMessage") return answer(200, { ok: true, result: { message_id: 9 } });
		if (rest[0] === "sendDice") return answer(400, { ok: false, description: "Bad Request: no dice" });
		if (rest[0] === "getFile") return params.file_id === "big" ? answer(400, { ok: false, description: "Bad Request: file is too big" }) : answer(200, { ok: true, result: { file_path: `photos/${params.file_id}.jpg` } });
		answer(200, { ok: true, result: true });
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	return { url: `http://127.0.0.1:${server.address().port}`, calls };
}

test("Telegram: each listed agent's bot gets its webhook at start, and a message from a chat the agent lists goes into its inbox once, with its files; a request without the bot's secret token gets 401, a message from another chat 200 and no event", async (t) => {
	const project = createAgent(model.port);
	const telegram = await fakeTelegram(t, ["1:main-token"]);
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com/", services: { telegram: { apiUrl: telegram.url, agents: { main: { chats: [111] } } } } }));
	const server = await serve(t, project, "TELEGRAM_BOT_TOKEN_MAIN=1:main-token\n");
	assert.match(server.output(), /with services relay, scheduler, composio, telegram/);
	const [webhook] = telegram.calls;
	assert.deepEqual([webhook.method, webhook.params.url, webhook.params.allowed_updates], ["setWebhook", "https://agents.example.com/services/telegram/main", ["message", "callback_query"]]);
	const secret = webhook.params.secret_token;
	const post = async (path, update, token = secret) =>
		(await fetch(`${server.address}/services/telegram/${path}`, { method: "POST", body: JSON.stringify(update), headers: { "x-telegram-bot-api-secret-token": token } })).status;
	const message = (chat, extra) => ({ message_id: 7, date: 1, chat: { id: chat, type: "private" }, from: { id: 5, username: "ana" }, ...extra });

	// A photo, in two sizes, with a caption: the largest is downloaded. Telegram sends it again: one event.
	const update = { update_id: 1, message: message(111, { caption: "look", photo: [{ file_id: "small" }, { file_id: "large" }] }) };
	assert.equal(await post("main", update), 200);
	assert.equal(await post("main", update), 200);
	const got = await until(() => events(project.agent).find((found) => found.metadata.source === "telegram"));
	assert.equal(got.content, "look\n\nFiles: `large.jpg`");
	const { chat, "chat-type": chatType, from, "from-id": fromId, "message-id": messageId, "agentX-Service": service } = got.metadata;
	assert.deepEqual([chat, chatType, from, fromId, messageId, service], [111, "private", "@ana", 5, 7, "telegram"]);
	assert.equal(readFileSync(join(project.agent, "storage", "workspace", "inbox", got.id, "large.jpg"), "utf8"), "the bytes of photos/large.jpg");

	// A file too big for the Bot API: the message arrives, and says so.
	assert.equal(await post("main", { update_id: 2, message: message(111, { text: "a big one", document: { file_id: "big" } }) }), 200);
	const big = await until(() => events(project.agent).find((found) => found.content.startsWith("a big one")));
	assert.equal(big.content, "a big one\n\nA file of this message could not be downloaded: Telegram's getFile: Bad Request: file is too big");

	// A reply says which message it answers, and whether that one is the bot's: the bot's id is its token's part before the colon. Others say neither.
	assert.equal(await post("main", { update_id: 7, message: message(111, { text: "the foil pan", reply_to_message: { message_id: 3, from: { id: 1, is_bot: true } } }) }), 200);
	assert.equal(await post("main", { update_id: 8, message: message(111, { text: "me too", reply_to_message: { message_id: 4, from: { id: 6 } } }) }), 200);
	const toBot = await until(() => events(project.agent).find((found) => found.content === "the foil pan"));
	assert.deepEqual([toBot.metadata["reply-to"], toBot.metadata["reply-to-bot"]], [3, true]);
	const toPerson = await until(() => events(project.agent).find((found) => found.content === "me too"));
	assert.deepEqual([toPerson.metadata["reply-to"], toPerson.metadata["reply-to-bot"]], [4, false]);
	assert.equal("reply-to" in got.metadata, false);

	// A message in a forum topic says its topic, and is no reply to the topic's first message, which Telegram gives as the one it answers.
	// A message_thread_id without is_topic_message, as of a reply thread, is no topic.
	const inTopic = { message_thread_id: 42, is_topic_message: true, chat: { id: 111, type: "supergroup" } };
	assert.equal(await post("main", { update_id: 9, message: message(111, { text: "in a topic", ...inTopic, reply_to_message: { message_id: 42, from: { id: 6 }, forum_topic_created: { name: "Orders" } } }) }), 200);
	assert.equal(await post("main", { update_id: 10, message: message(111, { text: "a reply in a group", chat: { id: 111, type: "supergroup" }, message_thread_id: 4, reply_to_message: { message_id: 4, from: { id: 6 } } }) }), 200);
	const topicMessage = await until(() => events(project.agent).find((found) => found.content === "in a topic"));
	assert.deepEqual([topicMessage.metadata.topic, "reply-to" in topicMessage.metadata], [42, false]);
	const groupReply = await until(() => events(project.agent).find((found) => found.content === "a reply in a group"));
	assert.deepEqual(["topic" in groupReply.metadata, groupReply.metadata["reply-to"]], [false, 4]);
	assert.equal("topic" in got.metadata, false);

	// Without the bot's secret token: 401. From a chat main does not list: 200, and no event. An agent without a bot: 404.
	assert.equal(await post("main", { update_id: 3, message: message(111, { text: "forged" }) }, "a-guess"), 401);
	assert.equal(await post("main", { update_id: 4, message: message(222, { text: "a stranger" }) }), 200);
	assert.equal(await post("b", { update_id: 5, message: message(111, { text: "to b" }) }), 404);
	// A message with no text and no file, such as a pin: 200, and no event.
	assert.equal(await post("main", { update_id: 6, message: message(111, { pinned_message: { message_id: 7 } }) }), 200);
	assert.match(server.output(), /telegram: a message to agent main from chat 222, which it does not list, is dropped\./);
	await sleep(1500);
	assert.deepEqual(events(project.agent).filter((found) => found.metadata.source === "telegram").map((found) => found.content.split("\n")[0]), ["look", "a big one", "the foil pan", "me too", "in a topic", "a reply in a group"]);
});

test("Telegram: an album, which comes as one message per photo, goes into the inbox as one event once no part has come for a while; a part sent again is not a second photo, a late part still arrives, and an album on its way in at a stop is delivered", async (t) => {
	const project = createAgent(model.port);
	const telegram = await fakeTelegram(t, ["1:main-token"]);
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com", services: { telegram: { apiUrl: telegram.url, agents: { main: { chats: [111] } } } } }));
	const server = await serve(t, project, "TELEGRAM_BOT_TOKEN_MAIN=1:main-token\n");
	const secret = telegram.calls[0].params.secret_token;
	const post = async (update) => (await fetch(`${server.address}/services/telegram/main`, { method: "POST", body: JSON.stringify(update), headers: { "x-telegram-bot-api-secret-token": secret } })).status;
	const part = (updateId, messageId, group, fileId, extra) => ({ update_id: updateId, message: { message_id: messageId, date: 1, chat: { id: 111, type: "supergroup" }, from: { id: 5, username: "ana" }, media_group_id: group, photo: [{ file_id: fileId }], ...extra } });
	const albums = (group) => events(project.agent).filter((found) => found.metadata.album === group);

	// Three parts, answered at once, the caption on the second, the reply on the first; the first sent again; the third the same file as the first.
	// The album is in a forum topic.
	const inTopic = { message_thread_id: 30, is_topic_message: true };
	const first = part(10, 20, "g1", "front", { ...inTopic, reply_to_message: { message_id: 3, from: { id: 1, is_bot: true } } });
	for (const update of [first, part(11, 21, "g1", "back", { ...inTopic, caption: "SKU-1" }), first, part(12, 22, "g1", "front", inTopic)]) assert.equal(await post(update), 200);
	const album = await until(() => albums("g1")[0]);
	assert.equal(album.content, "SKU-1\n\nFiles: `front.jpg`, `back.jpg`, `3-front.jpg`");
	const { from, "message-id": messageId, topic, "reply-to": replyTo, "reply-to-bot": toBot, "agentX-Service": service } = album.metadata;
	assert.deepEqual([from, messageId, topic, replyTo, toBot, service], ["@ana", 20, 30, 3, true, "telegram"]);
	assert.equal(readFileSync(join(project.agent, "storage", "workspace", "inbox", album.id, "back.jpg"), "utf8"), "the bytes of photos/back.jpg");
	// A part that comes after the album went in is an event of its own, not lost; the first part sent again then is the album's event again.
	assert.equal(await post(part(13, 23, "g1", "side")), 200);
	assert.equal(await post(first), 200);
	await until(() => albums("g1").length === 2);
	await sleep(2500);
	assert.deepEqual(albums("g1").map((found) => [found.metadata["message-id"], found.content]), [[20, album.content], [23, "\n\nFiles: `side.jpg`"]]);

	// An album on its way in when the service stops goes in before it stops, after the agent has: it waits in the inbox, with its file.
	assert.equal(await post(part(14, 24, "g2", "last")), 200);
	process.kill(-server.child.pid, "SIGINT");
	assert.equal(await server.exited, 0);
	const inbox = join(project.agent, "storage", "workspace", "inbox");
	const waiting = readdirSync(join(inbox, ".pending")).map((name) => read(inbox, name.replace(/^\d+-/, "")));
	assert.deepEqual(waiting.map((mail) => [mail.event.metadata.album, mail.event.content]), [["g2", "\n\nFiles: `last.jpg`"]]);
	assert.deepEqual(readdirSync(join(inbox, waiting[0].id)).filter((name) => name !== "event.json"), ["last.jpg"]);
});

test("Telegram: a tap on an inline button goes into the agent's inbox as the button's text, and the service answers the tap and takes the message's buttons off, adding the choice to its text", async (t) => {
	const project = createAgent(model.port);
	const telegram = await fakeTelegram(t, ["1:main-token"]);
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com", services: { telegram: { apiUrl: telegram.url, agents: { main: { chats: [111] } } } } }));
	const server = await serve(t, project, "TELEGRAM_BOT_TOKEN_MAIN=1:main-token\n");
	const secret = telegram.calls[0].params.secret_token;
	const post = async (update) => (await fetch(`${server.address}/services/telegram/main`, { method: "POST", body: JSON.stringify(update), headers: { "x-telegram-bot-api-secret-token": secret } })).status;
	const keyboard = { inline_keyboard: [[{ text: "Gmail", callback_data: "gmail" }, { text: "Outlook", callback_data: "outlook" }]] };
	const tap = (id, message) => ({ update_id: id, callback_query: { id: `tap-${id}`, from: { id: 5, username: "ana" }, data: "outlook", message: { message_id: 9, date: 1, chat: { id: 111, type: "private" }, reply_markup: keyboard, ...message } } });
	const calls = (method) => telegram.calls.filter((call) => call.method === method).map((call) => call.params);

	// The question is in a forum topic: the tap says it.
	assert.equal(await post(tap(1, { text: "Which mail?", entities: [{ type: "bold", offset: 0, length: 5 }], message_thread_id: 12, is_topic_message: true })), 200);
	const got = await until(() => events(project.agent).find((found) => found.metadata.source === "telegram"));
	assert.equal(got.content, "Outlook");
	const { chat, from, "from-id": fromId, "message-id": messageId, topic, button } = got.metadata;
	assert.deepEqual([chat, from, fromId, messageId, topic, button], [111, "@ana", 5, 9, 12, "outlook"]);
	assert.deepEqual(calls("editMessageText"), [{ chat_id: 111, message_id: 9, reply_markup: { inline_keyboard: [] }, text: "Which mail?\n\n✅ @ana: Outlook", entities: [{ type: "bold", offset: 0, length: 5 }] }]);

	// A photo has no text to add to: it only loses its buttons. A tap from a chat main does not list, or on a message Telegram no longer gives: no event.
	assert.equal(await post(tap(2, { caption: "This one?" })), 200);
	await until(() => calls("editMessageReplyMarkup").length === 1);
	assert.deepEqual(calls("editMessageReplyMarkup"), [{ chat_id: 111, message_id: 9, reply_markup: { inline_keyboard: [] } }]);
	assert.equal(await post(tap(3, { text: "Which?", chat: { id: 222, type: "private" } })), 200);
	assert.equal(await post(tap(4, { text: "Which?", date: 0 })), 200);
	assert.match(server.output(), /telegram: a tap to agent main from chat 222, which it does not list, is dropped\./);
	// Every tap is answered, so its button stops spinning.
	assert.deepEqual(calls("answerCallbackQuery").map((params) => params.callback_query_id), ["tap-1", "tap-2", "tap-3", "tap-4"]);
	await sleep(1500);
	assert.equal(events(project.agent).filter((found) => found.metadata.source === "telegram").length, 2);
	assert.equal(calls("editMessageText").length, 1);
});

test("Telegram is off without publicUrl, or without an agent's bot token, or when Telegram refuses the token, or when two agents have the same bot", async (t) => {
	const errors = t.mock.method(console, "error", () => {}).mock;
	const telegram = await fakeTelegram(t, ["1:good"]);
	const project = createAgent(model.port);
	addAgent(project, "b");
	const agentX = join(projectRoot(project), "agent-x");
	const main = { main: { chats: [1] } };
	const cases = [
		[{}, "", 'it needs "publicUrl" in agentx.json'],
		[{ publicUrl: "https://agents.example.com" }, "", "TELEGRAM_BOT_TOKEN_MAIN, the bot token of agent \"main\", is not set"],
		[{ publicUrl: "https://agents.example.com" }, "TELEGRAM_BOT_TOKEN_MAIN=1:bad\n", "Telegram's setWebhook: Unauthorized"],
		[{ publicUrl: "https://agents.example.com" }, "TELEGRAM_BOT_TOKEN_MAIN=1:good\nTELEGRAM_BOT_TOKEN_B=1:good\n", 'agents "main" and "b" have the same bot token', { ...main, b: { chats: [2] } }],
	];
	for (const [config, secrets, why, bots = main] of cases) {
		editConfig(project, (old) => ({ agents: old.agents, ...config, services: { telegram: { apiUrl: telegram.url, agents: bots } } }));
		writeFileSync(join(agentX, ".env"), secrets);
		const coordinator = new Coordinator(agentX);
		await coordinator.start("127.0.0.1", 0);
		await coordinator.stop(true);
		assert.ok(!coordinator.servicesOn().includes("telegram"));
		assert.ok(errors.calls.some((call) => String(call.arguments[0]).startsWith(`Service "telegram" is off: ${why}`)), why);
	}
});

test("Telegram: an agent calls the Bot API through the service as its own bot, in the chats it lists, with files of its own; not the methods that move the bot's updates, and not without its token", async (t) => {
	const telegram = await fakeTelegram(t, ["1:main-token"]);
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com", services: { telegram: { apiUrl: telegram.url, agents: { main: { chats: [111] } } } } }));
	const server = await serve(t, project, "TELEGRAM_BOT_TOKEN_MAIN=1:main-token\n");
	const call = (agent, ...args) => serviceCall({ ...project, agent }, "telegram", ...args);
	const main = project.agent;

	// The model's command: the method's parameters as JSON, and Telegram's result back.
	const sent = await call(main, "bot/sendMessage", JSON.stringify({ chat_id: 111, text: "hi" }));
	assert.deepEqual(JSON.parse(sent.stdout), { result: { message_id: 9 } });
	assert.deepEqual(telegram.calls.at(-1), { token: "1:main-token", method: "sendMessage", params: { chat_id: 111, text: "hi" } });
	// A file of the agent's is uploaded under the name its parameter gives.
	writeFileSync(join(main, "storage", "workspace", "p.png"), "the picture");
	const photo = await call(main, "bot/sendPhoto", JSON.stringify({ chat_id: "111", photo: "attach://p", files: { p: "storage/workspace/p.png" } }));
	assert.equal(photo.status, 0, photo.stderr);
	assert.match(telegram.calls.at(-1).params.form, /name="chat_id"\r\n\r\n111\r\n[\s\S]*name="p"; filename="p\.png"[\s\S]*the picture/);
	const made = telegram.calls.length;

	// Refused before Telegram is called: a chat the agent does not list, a method that would move the bot's updates, a file outside the agent.
	assert.match((await call(main, "bot/sendMessage", JSON.stringify({ chat_id: 222, text: "hi" }))).stderr, /chat 222 is not one of this agent's chats/);
	assert.equal((await call(main, "bot/setWebhook", JSON.stringify({ url: "https://elsewhere.example.com" }))).stderr.trim(), "The Telegram service does not call setWebhook for an agent.");
	assert.match((await call(main, "bot/sendPhoto", JSON.stringify({ chat_id: 111, photo: "attach://p", files: { p: "../../.env" } }))).stderr, /\.env is outside the agent's directory and storage/);
	// An agent without a bot has none to call as, and a caller without an agent's token is no agent.
	assert.match((await call(b, "bot/sendMessage", JSON.stringify({ chat_id: 111, text: "hi" }))).stderr, /^Agent "b" has no Telegram bot/);
	assert.equal((await server.post("/services/telegram/bot/sendMessage")).status, 401);
	assert.equal(telegram.calls.length, made);
	// Telegram's own refusal comes back as it said it.
	assert.equal((await call(main, "bot/sendDice", JSON.stringify({ chat_id: 111 }))).stderr.trim(), "Telegram's sendDice: Bad Request: no dice");

	// The routes an agent may call, each with what it does.
	const list = await serviceList(project);
	assert.match(list.stdout, /^relay send\n  Sends an event/m);
	assert.match(list.stdout, /^telegram bot\/:method\n  Calls a method of Telegram's Bot API/m);
});

test("api: an agent calls an outside API by a path agentx.json lists for it, and the service adds the API's authentication; another path or another agent's API is refused; an agent's secret for an API is an API of its own, below the base URL a person saw", async (t) => {
	const seen = [];
	const upstream = createServer(async (request, response) => {
		const chunks = [];
		for await (const chunk of request) chunks.push(chunk);
		seen.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString() });
		const refuse = request.url.endsWith("/refuse");
		response.writeHead(refuse ? 403 : 200, { "content-type": "application/json" }).end(JSON.stringify(refuse ? { reason: "no" } : { ok: true }));
	});
	await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
	t.after(() => upstream.close());
	const base = `http://127.0.0.1:${upstream.address().port}`;
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	const api = {
		shop: { baseUrl: `${base}/gateway/`, auth: { type: "hmac-sha256", header: "X-Signature", prefix: "sha256=", secret: "API_SECRET_SHOP" }, agents: { main: { paths: ["products", "/refuse"] } } },
		plain: { baseUrl: base, auth: { type: "bearer", secret: "API_SECRET_PLAIN" }, agents: { b: { paths: ["x"] } } },
	};
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com", services: { api, secrets: {} } }));
	const server = await serve(t, project, "API_SECRET_SHOP=s3cret\nAPI_SECRET_PLAIN=tok\n");
	const call = (agent, name, body) => serviceCall({ ...project, agent }, "api", name, JSON.stringify(body));
	const signed = (body) => `sha256=${createHmac("sha256", "s3cret").update(body).digest("hex")}`;

	// With a body, a POST, signed over the exact bytes sent; without one, a GET.
	assert.deepEqual(JSON.parse((await call(project.agent, "shop", { path: "products", body: { a: 1 } })).stdout), { status: 200, body: { ok: true } });
	assert.deepEqual([seen[0].method, seen[0].url, seen[0].body, seen[0].headers["x-signature"]], ["POST", "/gateway/products", '{"a":1}', signed('{"a":1}')]);
	await call(project.agent, "shop", { path: "/products/" });
	assert.deepEqual([seen[1].method, seen[1].headers["x-signature"]], ["GET", signed("")]);
	// The API's refusal is the answer, as it gave it.
	assert.deepEqual(JSON.parse((await call(project.agent, "shop", { path: "refuse", body: {} })).stdout), { status: 403, body: { reason: "no" } });
	assert.equal((await call(b, "plain", { path: "x" })).status, 0);
	assert.equal(seen[3].headers.authorization, "Bearer tok");

	// A path the API does not list for the agent, and an API that lists another agent.
	assert.match((await call(project.agent, "shop", { path: "orders" })).stderr, /^API "shop" was not called: this agent may call only "products", "refuse", by services\.api in agentx\.json\.$/m);
	assert.match((await call(project.agent, "plain", { path: "x" })).stderr, /^You have no API "plain": services\.api in agentx\.json gives you none of that name, and no secret of that name was submitted for an API\.$/m);
	assert.equal(seen.length, 4);

	// An API an agent adds: a person submits its secret for a base URL and a way to authenticate, and the agent calls any path below it.
	const asked = (agent, name, use) => serviceCall({ ...project, agent }, "secrets", "request", JSON.stringify({ name, description: "A key.", use }));
	for (const [address, why] of [["http://shop.example.com/v1", "is not an https address"], ["https://shop.example.com@evil.example.com/", "must have no user, query or fragment"], ["nowhere", "is not an https address"]]) {
		assert.match((await asked(project.agent, "mine", { api: address, auth: { type: "bearer" } })).stderr, new RegExp(`^The secret was not asked for: "${address.replaceAll(".", "\\.")}" ${why}\\.$`, "m"));
	}
	assert.match((await asked(project.agent, "mine", { api: `${base}/v1`, auth: { type: "header" } })).stderr, /for "auth", type "header" needs "header", the header's name\.$/m);
	await submitSecret(server, project, project.agent, "mine", { api: `${base}/v1/`, auth: { type: "header", header: "X-Key" } }, "kk");
	const page = await (await fetch(`${server.address}${new URL(JSON.parse((await asked(b, "later", { api: `${base}/v1`, auth: { type: "bearer" } })).stdout).url).pathname}`)).text();
	assert.ok(page.includes(`<p class="where">${base}/v1</p><p>as a bearer token, in the Authorization header.`), page);
	seen.length = 0;
	assert.deepEqual(JSON.parse((await call(project.agent, "mine", { path: "/items?x=1" })).stdout), { status: 200, body: { ok: true } });
	await call(project.agent, "mine", { path: "items/7", method: "DELETE" });
	await call(project.agent, "mine", { path: "items/7", method: "PUT", body: { a: 2 } });
	assert.deepEqual(seen.map((one) => [one.method, one.url, one.headers["x-key"], one.body]), [["GET", "/v1/items?x=1", "kk", ""], ["DELETE", "/v1/items/7", "kk", ""], ["PUT", "/v1/items/7", "kk", '{"a":2}']]);
	// Not out of the base URL, however the path is spelled; not with a method there is not; not another agent's.
	for (const path of ["../gateway/products", "%2e%2e/gateway/products", "items/../../gateway", "..\\gateway"]) {
		assert.match((await call(project.agent, "mine", { path })).stderr, /^API "mine" was not called: ".*" is not a path below http:\/\/127\.0\.0\.1:\d+\/v1\.$/m);
	}
	assert.match((await call(project.agent, "mine", { path: "items", method: "TRACE" })).stderr, /"method" is one of GET, POST, PUT, PATCH, DELETE\.$/m);
	assert.match((await call(b, "mine", { path: "items" })).stderr, /^You have no API "mine"/m);
	// A secret for a webhook is no API.
	await submitSecret(server, project, project.agent, "hook", { webhook: "calls" }, "hh");
	assert.match((await call(project.agent, "hook", { path: "x" })).stderr, /^You have no API "hook"/m);
	// An agent's secret named as an API of agentx.json that is not its own is its own API: it never gets that API's secret from agent-x/.env.
	await submitSecret(server, project, b, "shop", { api: `${base}/b`, auth: { type: "bearer" } }, "b-own");
	await call(b, "shop", { path: "products" });
	assert.deepEqual([seen.length, seen[3].url, seen[3].headers.authorization, seen[3].headers["x-signature"]], [4, "/b/products", "Bearer b-own", undefined]);
	// An API agentx.json lists for the agent wins over its secret of that name, with its own paths.
	await submitSecret(server, project, project.agent, "shop", { api: `${base}/mine`, auth: { type: "bearer" } }, "m-own");
	await call(project.agent, "shop", { path: "products" });
	assert.deepEqual([seen[4].url, seen[4].headers.authorization, seen[4].headers["x-signature"]], ["/gateway/products", undefined, signed("")]);
});

test("a secret the project lacks is asked for like any other: a person submits it, it is kept in the project's store, and its service starts again with it; one the project has, or no service declares, is not asked for", async (t) => {
	const seen = [];
	const upstream = createServer((request, response) => {
		seen.push(request.headers.authorization);
		response.writeHead(200, { "content-type": "application/json" }).end("{}");
	});
	await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
	t.after(() => upstream.close());
	const telegram = await fakeTelegram(t, ["1:good"]);
	const project = createAgent(model.port);
	const b = addAgent(project, "b");
	const api = { shop: { baseUrl: `http://127.0.0.1:${upstream.address().port}`, auth: { type: "bearer", secret: "API_SECRET_SHOP" }, agents: { main: { paths: ["products"] } } } };
	editConfig(project, (config) => ({ ...config, publicUrl: "https://agents.example.com", services: { api, secrets: {}, telegram: { apiUrl: telegram.url, agents: { main: { chats: [1] } } } } }));
	const server = await serve(t, project);
	const call = (service, route, body = {}) => serviceCall(project, service, route, JSON.stringify(body));

	// An API without its secret is not called, and says how to ask for it; Telegram, without its bot's token, is off, and the list says what is missing.
	assert.match((await call("api", "shop", { path: "products" })).stderr, /^API "shop" was not called: its secret, API_SECRET_SHOP, is not set\. A person sets it in agent-x\/\.env, or submits it when you ask: call the secrets service's request route with/m);
	assert.deepEqual(JSON.parse((await call("secrets", "list")).stdout).missing, [
		{ name: "COMPOSIO_API_KEY", service: "composio" },
		{ name: "TELEGRAM_BOT_TOKEN_MAIN", service: "telegram" },
	]);
	// Only a secret a service declares and the project lacks; not one that checks every agent's events, and not another agent's.
	const none = (name) => new RegExp(`without "use", "name" is a secret the project lacks that you may ask for, and "${name}" is none, or is set\\.$`, "m");
	for (const name of ["AGENTX_API_TOKEN", "SOMETHING_ELSE", "COMPOSIO_WEBHOOK_SECRET", "TELEGRAM_BOT_TOKEN_B"]) assert.match((await call("secrets", "request", { name, description: "x" })).stderr, none(name));
	const asB = await serviceCall({ ...project, agent: b }, "secrets", "request", JSON.stringify({ name: "TELEGRAM_BOT_TOKEN_MAIN", description: "x" }));
	assert.match(asB.stderr, none("TELEGRAM_BOT_TOKEN_MAIN"));
	const asked = await call("secrets", "request", { name: "API_SECRET_SHOP", description: "The shop's API key." });
	const link = new URL(JSON.parse(asked.stdout).url).pathname;
	assert.match(await (await fetch(`${server.address}${link}`)).text(), /It is a secret of the project itself\. Its service <b>api<\/b> uses it/);
	assert.equal((await fetch(`${server.address}${link}`, { method: "POST", body: new URLSearchParams({ value: "shop-key" }) })).status, 200);
	await until(() => /Service "api" starts again: its secret API_SECRET_SHOP was submitted\./.test(server.output()));
	await until(async () => (await call("api", "shop", { path: "products" })).status === 0);
	assert.equal(seen.at(-1), "Bearer shop-key");
	const told = await until(() => events(project.agent).find((found) => found.metadata.secret === "API_SECRET_SHOP"));
	assert.match(told.content, /The project's service `api` starts again with it/);
	assert.equal(JSON.parse(readFileSync(join(projectRoot(project), "agent-x", "storage", ".secrets.json"), "utf8")).project.API_SECRET_SHOP, "shop-key");
	// Set now, it is not asked for again; and it is no secret of the agent's.
	assert.match((await call("secrets", "request", { name: "API_SECRET_SHOP", description: "x" })).stderr, /is none, or is set\.$/m);
	assert.deepEqual(JSON.parse((await call("secrets", "list")).stdout).secrets, []);

	// A call to a service that is off says why, and which secret the agent may ask a person for; another agent may not ask for it. One agentx.json does not turn on says so.
	const off = await call("telegram", "bot/sendMessage", { chat_id: 1, text: "hi" });
	assert.match(off.stderr, /^Service "telegram" is off: TELEGRAM_BOT_TOKEN_MAIN, the bot token of agent "main", is not set in the environment or agent-x\/\.env\. Ask a person for TELEGRAM_BOT_TOKEN_MAIN: call the secrets service's request route with \{"name": "TELEGRAM_BOT_TOKEN_MAIN", "description": "<what it is, and where to find it>"\}\.$/m);
	const offForB = await serviceCall({ ...project, agent: b }, "telegram", "bot/sendMessage", "{}");
	assert.match(offForB.stderr, /^Service "telegram" is off: TELEGRAM_BOT_TOKEN_MAIN, the bot token of agent "main", is not set in the environment or agent-x\/\.env\.$/m);
	assert.match((await call("webhooks", "list")).stderr, /^Service "webhooks" is not turned on in this project: a person adds "webhooks": \{\} under "services" in agent-x\/agentx\.json, and starts agentx serve again\.$/m);
	assert.match((await serviceList(project)).stdout, /^telegram bot\/:method\n {2}Off: TELEGRAM_BOT_TOKEN_MAIN, .* Call it to see what to do\.$/m);

	// A service that was off starts with its secret: the agent's bot gets its webhook, and the agent its route.
	const bot = new URL(JSON.parse((await call("secrets", "request", { name: "TELEGRAM_BOT_TOKEN_MAIN", description: "The bot's token, from BotFather." })).stdout).url).pathname;
	assert.equal((await fetch(`${server.address}${bot}`, { method: "POST", body: new URLSearchParams({ value: "1:good" }) })).status, 200);
	await until(async () => !(await serviceList(project)).stdout.includes("Off:"));
	assert.deepEqual(telegram.calls.map((one) => one.method), ["setWebhook"]);
	assert.deepEqual(JSON.parse((await call("secrets", "list")).stdout).missing, [{ name: "COMPOSIO_API_KEY", service: "composio" }]);

	// The next start has it from the store, and what agent-x/.env sets wins over it.
	process.kill(-server.child.pid, "SIGKILL");
	await sleep(200);
	await serve(t, project, "API_SECRET_SHOP=from-env\n");
	await call("api", "shop", { path: "products" });
	assert.equal(seen.at(-1), "Bearer from-env");
	assert.deepEqual(telegram.calls.map((one) => one.method), ["setWebhook", "setWebhook"]);

	// A store broken by hand stops nothing: its secrets are missing, and asking for one fails rather than write over it.
	const agentX = join(projectRoot(project), "agent-x");
	writeFileSync(join(agentX, "storage", ".secrets.json"), "{broken");
	t.mock.method(console, "error", () => {});
	assert.deepEqual((await new Coordinator(agentX).secretsNeeded()).map((needed) => needed.variable), ["COMPOSIO_API_KEY", "TELEGRAM_BOT_TOKEN_MAIN"]);
	assert.notEqual((await call("secrets", "request", { name: "k", description: "x", use: { webhook: "w" } })).status, 0);
	assert.equal(readFileSync(join(agentX, "storage", ".secrets.json"), "utf8"), "{broken");
});
