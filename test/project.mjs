// Test helpers: a scratch agentx project whose agent talks to the fake model, and the built CLI run in it with a clean environment.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { callCoordinator, callService } from "../dist/agent-runtime/coordinator-call.js";
import { readAgentConfig } from "../dist/agent-runtime/utils/agent-config.js";
import { agentEnv } from "../dist/coordinator-runtime/agents/agent-config.js";
import { markerId, pendingMarkers } from "../dist/contract/event-and-inbox.js";
import { readInboxEvent } from "../dist/agent-runtime/events/event-router.js";
import { Queue } from "../dist/agent-runtime/events/queue.js";
import { ApiServer } from "../dist/coordinator-runtime/api-server.js";
import { deliverEvent } from "../dist/coordinator-runtime/agents/deliver-event.js";
import { ComposioService } from "../dist/coordinator-runtime/services/composio/composio.js";
import { RelayService } from "../dist/coordinator-runtime/services/relay/relay.js";
import { serviceConfig } from "../dist/coordinator-runtime/project/service-config.js";

/** The CLI under test. Tests run after `tsc`, so dist/ is current. */
/** Writes an agent's agent.json, as the coordinator does. */
export const writeAgentConfig = (storage, config) => writeFileSync(join(storage, "agent.json"), JSON.stringify(config));

/** What the coordinator gave the agent, as the agent reads it. */
export { readAgentConfig };

export const cli = fileURLToPath(new URL("../dist/cli/agentx.js", import.meta.url));

// The process the coordinator starts for an agent, in the agent's directory.
const agentProcess = fileURLToPath(new URL("../dist/agent-runtime/supervisor/agent-process.js", import.meta.url));

/** Creates a project with one agent, `main`, set up to use the fake model on `port`. Returns `{ agent, env }`: its directory and the environment to run agentx in. */
export function createAgent(port) {
	// On macOS the temp directory is reached through a symlink, which is the case Pi's session lookup is sensitive to.
	const root = mkdtempSync(join(tmpdir(), "agentx-test-"));
	const home = join(root, "home");
	mkdirSync(home);
	const env = { PATH: process.env.PATH, HOME: home, PI_OFFLINE: "1", PI_TELEMETRY: "0", PI_SKIP_VERSION_CHECK: "1" };
	setUp(["init-project", "project"], root, env);
	// The project's agentx is this checkout, linked as `pnpm link` does: without an installed agentx, commands in a project stop.
	mkdirSync(join(root, "project", "agentx", "node_modules", "@cognisphere-sh"), { recursive: true });
	symlinkSync(fileURLToPath(new URL("..", import.meta.url)), join(root, "project", "agentx", "node_modules", "@cognisphere-sh", "agentx"));
	// Pi's agent directory of the project: a provider that needs no login.
	mkdirSync(join(root, "project", "agentx", ".pi"));
	writeFileSync(
		join(root, "project", "agentx", ".pi", "models.json"),
		JSON.stringify({
			providers: {
				fake: {
					baseUrl: `http://127.0.0.1:${port}/v1`,
					api: "openai-completions",
					apiKey: "not-a-key",
					models: [{ id: "fake-model", name: "Fake", contextWindow: 128000, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }],
				},
			},
		}),
	);
	const project = { agent: join(root, "project", "agentx", "agents", "main"), env };
	// The project's models: the fake one, which every agent of a test names.
	editConfig(project, (config) => ({ ...config, models: { enabled: ["fake/fake-model"], default: "fake/fake-model" } }));
	addAgent(project, "main");
	return project;
}

/** Writes `file` as an executable sh script with `body`: a stand-in for a command a test must not run for real, such as ngrok or next. */
export function stub(file, body) {
	writeFileSync(file, `#!/bin/sh\n${body}\n`);
	chmodSync(file, 0o755);
}

/** The root of the project. */
export const projectRoot = ({ agent }) => join(agent, "..", "..", "..");

/** Adds the agent `name` to the project, set up for the fake model, with `agentx` merged into its agentx settings. Returns its directory. */
export function addAgent(project, name, agentx = {}) {
	setUp(["init-agent", name], projectRoot(project), project.env);
	const dir = join(project.agent, "..", name);
	// Pi's own switches, which under agentx serve reach the agent only as its variables in agentx.json.
	editConfig(project, (config) => ({ ...config, agents: { ...config.agents, [name]: { ...config.agents[name], env: { ...config.agents[name].env, PI_OFFLINE: "1", PI_TELEMETRY: "0", PI_SKIP_VERSION_CHECK: "1" } } } }));
	// No retries inside Pi, so a failing model call fails the run at once.
	editSettings(dir, (settings) => ({ ...settings, defaultProvider: "fake", defaultModel: "fake-model", retry: { enabled: false }, agentx: { ...settings.agentx, ...agentx } }));
	return dir;
}

// Runs `agentx <args>` in `cwd` to the end and throws when it fails. Only for commands that need no answer from the fake model, which this process gives.
function setUp(args, cwd, env) {
	const result = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
	if (result.status !== 0) throw new Error(`agentx ${args.join(" ")} failed: ${result.stderr}`);
}

// The project's agentx/agentx.json.
const configFile = (project) => join(projectRoot(project), "agentx", "agentx.json");

/** The project's agentx/agentx.json. */
export const readConfig = (project) => JSON.parse(readFileSync(configFile(project), "utf8"));

/**
 * `config`, a project's agentx.json, with `services`, each service's config that is the project's, and `blocks`, each agent's blocks for the services,
 * `{ "<agent>": { "<service>": <block> } }`, in place of all those it had. An agent `blocks` names that `config` does not list is listed, with no folder.
 */
export function withServices(config, services, blocks = {}) {
	const names = [...new Set([...Object.keys(config.agents), ...Object.keys(blocks)])];
	const agents = Object.fromEntries(
		names.map((name) => {
			const { services: _, ...entry } = config.agents[name] ?? {};
			return [name, blocks[name] === undefined ? entry : { ...entry, services: blocks[name] }];
		}),
	);
	return { ...config, agents, services };
}

/** Changes the project's agentx/agentx.json: `change` gets it and returns the new one. */
export function editConfig(project, change) {
	writeFileSync(configFile(project), JSON.stringify(change(readConfig(project))));
}

/** Changes the checked-in settings of the agent in `dir`: `change` gets them and returns the new ones. */
export function editSettings(dir, change) {
	const file = join(dir, ".pi", "settings.json");
	writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, "utf8")))));
}

/** Runs `agentx <args>` in the agent directory to the end; resolves to its exit status and output. Not spawnSync: the fake model answers from this process. */
export function agentx({ agent, env }, args) {
	const child = spawn(process.execPath, [cli, ...args], { cwd: agent, env, stdio: ["ignore", "pipe", "pipe"] });
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk) => (stdout += chunk));
	child.stderr.on("data", (chunk) => (stderr += chunk));
	return new Promise((resolve) => child.on("close", (status) => resolve({ status, stdout, stderr })));
}

/** The project as the agent's own processes run agentx in it. */
export const asAgent = (project) => ({ ...project, env: { ...project.env, AGENTX_AGENT: basename(project.agent) } });

/**
 * Calls the route `route` of the service `service` as the project's agent does, from `thread` when given, with `body`, an object or its JSON.
 * Resolves as a command would, to `{ status, stdout, stderr }`: the answer as JSON, or the route's error.
 */
export async function serviceCall(project, service, route, body = {}, thread) {
	try {
		return { status: 0, stdout: JSON.stringify(await callService(project.agent, service, route, typeof body === "string" ? JSON.parse(body) : body, { thread })), stderr: "" };
	} catch (error) {
		return { status: 1, stdout: "", stderr: error.message };
	}
}

/** What the route `route` of the service `service` answers the project's agent for `body`, from `thread` when given: its JSON, or the route's error. */
export async function serviceAnswer(project, service, route, body, thread) {
	const done = await serviceCall(project, service, route, body, thread);
	return done.status === 0 ? JSON.parse(done.stdout) : done.stderr;
}

/** Sends `event` from the agent in `agentRoot` through the relay, as its processes do, from `thread` when given, and resolves to its id. */
export async function sendEvent(agentRoot, event, { to, thread, files } = {}) {
	return (await callService(agentRoot, "relay", "send", { to, event, files }, { thread })).id;
}

/** The routes the project's agent may call, as `{ stdout }`: a line `<service> <route>` each, then its summary, indented. */
export async function serviceList(project) {
	const { routes } = await callCoordinator(project.agent, "GET", "agent/routes");
	return { stdout: routes.map(({ service, route, summary }) => `${service} ${route}\n  ${summary}`).join("\n") };
}

/** Runs a person's command about the project's agent, such as `agentx remove-thread <args>`, in the project's agentx/, with `--agent <its name>`. */
export function person(project, [command, ...args]) {
	return agentx({ ...project, agent: join(project.agent, "..", "..") }, [command, "--agent", basename(project.agent), ...args]);
}

/**
 * Delivers an event to the project's agent, as the coordinator does, and returns its id. `args` are options, then the content: `--agent` (another
 * agent of the project), `--thread-id`, `--key` and `--meta <name>=<value>`.
 */
export async function send(project, ...args) {
	const options = { agent: { type: "string", default: basename(project.agent) }, "thread-id": { type: "string" }, key: { type: "string" }, meta: { type: "string", multiple: true, default: [] } };
	const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
	const metadata = Object.fromEntries(values.meta.map((entry) => entry.split(/=(.*)/s).slice(0, 2)));
	return deliverEvent(join(project.agent, "..", values.agent), { threadId: values["thread-id"], key: values.key, content: positionals.join(" "), metadata });
}

/**
 * Serves the relay's route for the agents in `roots`, as agentx serve does, until the test `t` ends: what each sends is delivered. For a test that
 * runs an agent without agentx serve.
 */
export const relayFor = (t, ...roots) => servicesFor(t, roots);

/**
 * Serves the relay's routes and the Composio service's for the agents in `roots`, as agentx serve does at its start, until the test `t` ends, with
 * those agents' blocks for Composio in the project's agentx.json. With `composio`, a fake Composio, the service has its key and reaches it; without, the
 * service has no key. Returns the address. For a test that runs an agent without agentx serve.
 */
export async function servicesFor(t, roots, composio) {
	const agents = roots.map((root) => ({ name: basename(root), root, storage: join(root, "..", "..", "storage", basename(root)) }));
	const services = { relay: new RelayService(), composio: new ComposioService() };
	// The service reads Composio's address from the coordinator's environment, which here is this process's.
	if (composio) process.env.COMPOSIO_BASE_URL = composio.url;
	const entries = serviceConfig(readConfig({ agent: roots[0] }), "composio").agents;
	const config = { agents: Object.fromEntries(agents.map(({ name }) => [name, entries[name]])), ...(composio ? { apiKey: composio.env.COMPOSIO_API_KEY } : {}) };
	// Its line about a missing secret is not what a test reads.
	const error = console.error;
	console.error = () => {};
	await services.composio.onStart({ config, agents, storage: join(roots[0], "..", "..", "storage"), stopping: () => false, deliver: () => "", every: () => {} });
	console.error = error;
	const api = new ApiServer();
	const tokens = agents.map((agent) => ({ agent, token: `token-of-${agent.name}` }));
	const served = Object.entries(services).flatMap(([name, service]) => service.routes.map((route) => ({ ...route, service: name, path: `services/${name}/${route.path}` })));
	// The coordinator's own list of the routes an agent may call.
	const listed = served.filter((route) => route.access === "agent").map(({ service, path, summary }) => ({ service, route: path.slice(`services/${service}/`.length), summary }));
	const routes = [...served, { method: "GET", path: "agent/routes", access: "agent", summary: "The routes an agent may call.", handle: () => ({ status: 200, body: { routes: listed } }) }];
	const url = await api.listen(0, routes, undefined, tokens);
	for (const { agent, token } of tokens) {
		mkdirSync(agent.storage, { recursive: true });
		writeAgentConfig(agent.storage, { url, token, canSendTo: [], env: agentEnv(agent.root), promptVars: {}, runner: { maxThreads: 4, stallSeconds: 600 } });
	}
	t.after(() => api.close());
	return url;
}

/** Sends `sending` as the agent does, through the relay's send route, and returns the event's id. */
export async function agentSend(project, sending) {
	const sent = await serviceCall(project, "relay", "send", JSON.stringify(sending));
	assert.equal(sent.status, 0, sent.stderr);
	return JSON.parse(sent.stdout).id;
}

/** Starts `agentx <args>` in `cwd`, or the script `entry` in place of agentx, in a process group of its own, so a test can signal it as a terminal does, the whole group at once. */
export function background(cwd, env, args, entry = cli) {
	const child = spawn(process.execPath, [entry, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
	let output = "";
	child.stdout.on("data", (chunk) => (output += chunk));
	child.stderr.on("data", (chunk) => (output += chunk));
	return { child, exited: new Promise((resolve) => child.on("exit", resolve)), output: () => output };
}

/**
 * Starts the agent's process, as the coordinator starts it, with its limits in agent.json: `maxThreads` Pi threads at a time, and a stall time unless the default.
 * `tell(state)` tells it `drain` or `stop`, as the coordinator does; `end()` asks it to finish and resolves to its exit status; `stop()` kills it; `exited` resolves to its exit status.
 */
export function runner({ agent, env }, maxThreads = 4, stallSeconds = 600) {
	// What the coordinator writes before it starts an agent; a test's own stand-in for the coordinator has written its own, without the limits.
	const config = existsSync(join(agent, "storage", "agent.json")) ? readAgentConfig(agent) : { url: "http://127.0.0.1:1", token: "", canSendTo: [], env: agentEnv(agent), promptVars: {} };
	writeAgentConfig(join(agent, "storage"), { ...config, runner: { maxThreads, stallSeconds } });
	// What the coordinator tells a running agent, in control.json; dated far ahead, so this agent does not take its coordinator for gone.
	const tell = (state) => writeFileSync(join(agent, "storage", "control.json"), JSON.stringify({ state, at: Date.now() + 86_400_000 }));
	tell("run");
	const started = background(agent, env, [], agentProcess);
	return {
		...started,
		tell,
		end: () => {
			tell("drain");
			return started.exited;
		},
		stop: () => {
			started.child.kill("SIGKILL");
			return started.exited;
		},
	};
}

/**
 * Queues `content` as an event on the agent's thread `threadId` and runs it under an agent process of its own, which ends once the event is settled
 * and its session has closed. Returns the event. So each call is a new Pi session on the thread.
 */
export async function work(project, content, threadId = "main") {
	const queue = new Queue(project.agent);
	const id = queue.enqueue({ threadId, content });
	queue.close();
	const run = runner(project);
	const settled = () => events(project.agent).find((event) => event.id === id && ["done", "failed"].includes(event.status));
	try {
		await until(settled);
	} finally {
		await run.end();
	}
	return settled();
}

/**
 * A fresh project for the test `t`: `event(id)` is the event on the agent's queue, `send(...args)` runs `agentx event deliver`, `start(...)` starts the agent's process,
 * which is stopped when the test ends, and `reach(status, ...ids)` resolves when the events are all in that status.
 */
export function scratch(t, port) {
	const project = createAgent(port);
	const started = [];
	t.after(async () => {
		for (const server of started) await server.stop();
	});
	const event = (id) => events(project.agent).find((found) => found.id === id);
	return {
		project,
		event,
		send: (...args) => send(project, ...args),
		start: (...args) => started[started.push(runner(project, ...args)) - 1],
		reach: (status, ...ids) => until(() => ids.every((id) => event(id)?.status === status)),
	};
}

/** A message entry's text, without images. */
export const text = (entry) => (typeof entry.message.content === "string" ? entry.message.content : entry.message.content.map((part) => part.text ?? "").join("\n"));

/** Whether a session entry is an episode's end message. */
export const isEnd = (entry) => entry.type === "custom_message" && entry.customType === "agentx-episode-end";

/** The id of the episode that session entry `entryId` is in, in any of the agent's sessions: the one the next end message ends. */
export function episodeOf(project, entryId) {
	for (const { entries } of sessions(project)) {
		const at = entries.findIndex((entry) => entry.id === entryId);
		if (at >= 0) return entries.slice(at).find(isEnd)?.details.id;
	}
}

/** The agent's sessions as { thread, entries, users: [{ entryId, text }], contents, roles }, read from storage/sessions/<thread>/. `contents` is what was
 * typed or queued: each user message without its metadata block. */
export function sessions({ agent }) {
	// One folder per thread, storage/sessions/<thread>/, with the thread's session files.
	const directory = join(agent, "storage", "sessions");
	return readdirSync(directory)
		.flatMap((thread) => readdirSync(join(directory, thread)).filter((file) => file.endsWith(".jsonl")).map((file) => ({ thread, file: join(directory, thread, file) })))
		.map(({ thread, file }) => {
			const entries = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
			const users = entries.filter((entry) => entry.type === "message" && entry.message.role === "user").map((entry) => ({ entryId: entry.id, text: text(entry) }));
			return {
				thread,
				entries,
				users,
				contents: users.map((user) => user.text.split("\n").at(-1)),
				roles: entries.filter((entry) => entry.type === "message").map((entry) => entry.message.role),
			};
		});
}

/** The agent's session, when it must have exactly one. */
export function onlySession(project) {
	const all = sessions(project);
	assert.equal(all.length, 1);
	return all[0];
}

/** Waits until `check()` returns or resolves to something truthy and returns it; fails after `ms`. */
export async function until(check, ms = 20_000) {
	const end = Date.now() + ms;
	for (;;) {
		const result = await check();
		if (result) return result;
		if (Date.now() > end) throw new Error(`Timed out waiting for: ${check}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

/** A port that is free on 127.0.0.1 now. */
export async function freePort() {
	const server = createServer();
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address();
	await new Promise((resolve) => server.close(resolve));
	return port;
}

/** The events on the queue of the agent in `agentRoot`, oldest first, read straight from the file as an operator would. */
export function events(agentRoot) {
	// No queue yet: only the router adds events to it, and creates it.
	if (!existsSync(join(agentRoot, "storage", "event_queue.db"))) return [];
	const rows = onQueueFile(agentRoot, (db) => (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'events'").get() ? db.prepare("SELECT * FROM events ORDER BY seq").all() : []));
	return rows.map((row) => ({
		id: row.id,
		threadId: row.thread_id,
		content: row.content,
		metadata: JSON.parse(row.metadata),
		doNotSteer: row.do_not_steer === 1,
		isSilent: row.is_silent === 1,
		status: row.status,
		attempts: row.attempts,
		error: row.error,
		entryId: row.entry_id,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	}));
}

/** The events that wait in the agent's inbox, oldest first, as their event.json holds them: { id, sentAt, event, facts }. */
export function inboxEvents(agentRoot) {
	const dir = join(agentRoot, "storage", "workspace", "inbox");
	return pendingMarkers(dir).map((marker) => readInboxEvent(dir, markerId(marker)));
}

/** The id of the process that holds the thread's lease: the Pi process that runs the thread, or the agent's process for a workflow's thread. */
export function holder(agentRoot, threadId) {
	const lease = onQueueFile(agentRoot, (db) => db.prepare("SELECT owner FROM threads WHERE thread_id = ?").get(threadId));
	return lease && Number(lease.owner.split(".")[0]);
}

/** Whether the process is running. */
export function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/**
 * Works on the agent's queue file directly, as an operator would. With SQL text, runs it; with nothing, makes every thread lease look abandoned,
 * as after the time a lease lasts without a heartbeat. With a function, calls it with the open file and returns what it returns.
 */
export function onQueueFile(agentRoot, work = "UPDATE threads SET heartbeat_at = 0") {
	// Waits for agentx's writes, as its own connections do (src/agent-runtime/sqlite.ts), instead of failing at once.
	const db = new DatabaseSync(join(agentRoot, "storage", "event_queue.db"), { timeout: 5000 });
	try {
		return typeof work === "string" ? db.exec(work) : work(db);
	} finally {
		db.close();
	}
}
