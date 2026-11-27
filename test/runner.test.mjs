// End-to-end tests of Pi threads: the built CLI and the agent's process in a scratch project, real Pi processes, and a fake model. They cover what a type check cannot:
// delivery and steering through the Pi extensions, retries, threads side by side, a thread's session going on from one start of the agent's process to the next, and what becomes of events when a process dies.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Queue } from "../dist/agent-runtime/events/queue.js";
import { Coordinator } from "../dist/coordinator-runtime/coordinator.js";
import { startFakeModel } from "./fake-model.mjs";
import { piCli, sessionFlags } from "../dist/agent-runtime/pi/pi-launch.js";
import { addAgent, agentx, alive, asAgent, cli, createAgent, editConfig, editSettings, events, holder, inboxEvents, onlySession, onQueueFile, person, projectRoot, readConfig, relayFor, runner, scratch, serviceCall, sessions, until, work } from "./project.mjs";

let model;
before(async () => {
	model = await startFakeModel();
});
after(() => model.close());

/** A fresh project (see `scratch`) and its queue. */
function setup(t) {
	const base = scratch(t, model.port);
	const queue = new Queue(base.project.agent);
	t.after(() => queue.close());
	return { ...base, queue };
}

test("a queued event runs in the session of its thread and is linked to its session entry", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const id = queue.enqueue({ threadId: "main", content: "hello", metadata: { from: "test" } });
	start();
	await reach("done", id);

	const session = onlySession(project);
	assert.equal(session.thread, "main");
	assert.deepEqual(session.roles, ["system", "user", "assistant"]);
	assert.equal(session.users[0].text, `<agentX-metadata id="${id}">\n${session.users[0].text.split("\n").slice(1, 4).join("\n")}\nagentX-IsRetry: false\nfrom: test\n</agentX-metadata>\nhello`);
	assert.match(session.users[0].text, /\nagentX-ThreadId: main\nagentX-SentTime: \w+day [^\n]+\nagentX-CurrentTime: \w+day [^\n]+\n/);
	assert.equal(event(id).entryId, session.users[0].entryId);
	assert.equal(event(id).attempts, 1);
});

test("an event that arrives during a run is steered into it; one marked do-not-steer waits for the next run", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const first = queue.enqueue({ threadId: "main", content: "[sleep 2] first" });
	start();
	await until(() => event(first).entryId);
	const steered = queue.enqueue({ threadId: "main", content: "steered" });
	const later = queue.enqueue({ threadId: "main", content: "later", doNotSteer: true });
	await reach("done", first, steered, later);

	const [session] = sessions(project);
	// The steered message follows the tool result of the run in progress; the other one follows that run's last answer.
	assert.deepEqual(session.roles, ["system", "user", "assistant", "toolResult", "user", "assistant", "user", "assistant"]);
	assert.deepEqual(session.contents, ["[sleep 2] first", "steered", "later"]);
	assert.deepEqual([first, steered, later].map((id) => event(id).entryId), session.users.map((user) => user.entryId));
});

test("a failed run is retried with retry metadata, and after three attempts the event is failed", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const id = queue.enqueue({ threadId: "main", content: "[fail] this" });
	const server = start();
	await reach("failed", id);

	assert.equal(event(id).attempts, 3);
	assert.match(event(id).error, /fake model was told to fail/);
	const [session] = sessions(project);
	assert.deepEqual(session.users.map((user) => /agentX-IsRetry: (\w+)(?:\nagentX-RetryAttempt: (\d))?/.exec(user.text).slice(1, 3)), [["false", undefined], ["true", "1"], ["true", "2"]]);

	// The runner is still serving: a good message on the same thread goes through.
	const next = queue.enqueue({ threadId: "main", content: "fine" });
	await reach("done", next);
	assert.equal(server.child.exitCode, null);
});

test("threads run side by side, each in its own session, up to maxThreads", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const a = queue.enqueue({ threadId: "a", content: "[sleep 2] a1" });
	const b = queue.enqueue({ threadId: "b", content: "[sleep 2] b1" });
	const c = queue.enqueue({ threadId: "c", content: "c1" });
	const server = start(2);
	// Both a and b are inside their tool call at the same moment, and c, the newest, waits for a free worker.
	await until(() => event(a).entryId && event(b).entryId);
	assert.deepEqual([event(a).status, event(b).status, event(c).status], ["in_flight", "in_flight", "queued"]);
	await reach("done", a, b, c);

	// The process survived three sessions closing, and a thread that is used again continues its one session.
	const again = queue.enqueue({ threadId: "a", content: "a2" });
	await reach("done", again);
	assert.equal(server.child.exitCode, null);
	const byId = Object.fromEntries(sessions(project).map((session) => [session.thread, session.contents]));
	assert.deepEqual(byId, { a: ["[sleep 2] a1", "a2"], b: ["[sleep 2] b1"], c: ["c1"] });
});

test("with one worker, threads run one after another, the thread of the oldest event first", async (t) => {
	const { queue, event, start, reach } = setup(t);
	const first = queue.enqueue({ threadId: "x", content: "[sleep 1] x1" });
	const second = queue.enqueue({ threadId: "y", content: "y1" });
	start(1);
	await until(() => event(first).status === "in_flight");
	assert.equal(event(second).status, "queued");
	await reach("done", first, second);
	assert.ok(event(first).updatedAt <= event(second).updatedAt);
});

test("a thread's session goes on from one start of the agent's process to the next, in one session file", async (t) => {
	const { project, queue, start, reach } = setup(t);
	const first = queue.enqueue({ threadId: "main", content: "for the first run" });
	const server = start();
	await reach("done", first);
	// Asked to stop, the runner waits for its sessions, which close when their threads have no work and give the threads up.
	assert.equal(await server.end(), 0);
	assert.match(server.output(), /main: session closed/);

	const second = queue.enqueue({ threadId: "main", content: "for the second run" });
	start();
	await reach("done", second);
	const session = onlySession(project);
	assert.equal(session.thread, "main");
	assert.deepEqual(session.contents, ["for the first run", "for the second run"]);
});

test("when a thread's Pi process dies, the agent's process ends the attempt of its events at once and starts the thread again", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const id = queue.enqueue({ threadId: "main", content: "[sleep 2] killed" });
	const server = start();
	await until(() => event(id).entryId);
	// Not to enter the run in progress, so the process has not taken it when it dies.
	const waiting = queue.enqueue({ threadId: "main", content: "waiting", doNotSteer: true });
	process.kill(holder(project.agent, "main"), "SIGKILL");

	// Well before the dead process's lease has run out, which takes 110 to 120 s.
	await until(() => event(id).attempts === 2, 10_000);
	await reach("done", id, waiting);
	assert.equal(event(waiting).attempts, 1, "a message the dead process had not taken loses no attempt");
	assert.match(server.output(), /main: Pi was stopped by SIGKILL/);
	assert.equal(server.child.exitCode, null);
	const session = onlySession(project);
	assert.match(session.users.at(-1).text, /agentX-IsRetry: true\nagentX-RetryAttempt: 1\n/);
});

test("a Pi process that is told to stop ends the attempt of its events itself, and the agent's process counts no second one", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const id = queue.enqueue({ threadId: "main", content: "[sleep 2] stopped" });
	const server = start();
	await until(() => event(id).entryId);
	// What a process manager does to every process of a service it stops.
	process.kill(holder(project.agent, "main"), "SIGTERM");
	await until(() => /main: Pi stopped with exit code 143/.test(server.output()));
	assert.equal(event(id).error, "The session was closed during the run.");

	await reach("done", id);
	assert.equal(event(id).attempts, 2);
});

test("an agent's process that is killed takes its sessions with it, and their events get another attempt from the next one", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const id = queue.enqueue({ threadId: "main", content: "[sleep 2] interrupted" });
	const first = start();
	await until(() => event(id).entryId);
	const pi = holder(project.agent, "main");
	await first.stop();

	// The runner's end closes the input of its Pi processes. Each closes its session, which aborts the run, and the queue extension ends the attempt;
	// or Pi exits at once when a write to its output fails, which is often on Linux, and the extension ends the attempt as the process exits.
	// On a timeout, say what Pi and the lease were doing.
	await until(() => event(id).status !== "in_flight").catch((error) => {
		const leases = onQueueFile(project.agent, (db) => db.prepare("SELECT * FROM threads").all());
		throw new Error(`${error.message}\n${JSON.stringify({ pi, piAlive: alive(pi), leases, event: event(id) })}\n${first.output()}`);
	});
	assert.equal(event(id).status, "queued");
	assert.deepEqual([event(id).attempts, event(id).error], [1, "The session was closed during the run."]);
	await until(() => !alive(pi));
	assert.equal(queue.heldElsewhere("main"), false, "the session gave the thread up, so the next runner does not wait for a lease to run out");

	start();
	await reach("done", id);
	assert.equal(event(id).attempts, 2);
	const session = onlySession(project);
	assert.match(session.users.at(-1).text, /agentX-IsRetry: true\nagentX-RetryAttempt: 1\n/);
});

test("an agent that cannot start fails its events after three attempts, with what Pi said", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	writeFileSync(join(project.agent, ".pi", "knowledge", "extensions", "broken.ts"), `throw new Error("broken on purpose");`);
	const id = queue.enqueue({ threadId: "main", content: "never runs" });
	const server = start();
	await reach("failed", id);

	assert.equal(event(id).attempts, 3);
	assert.match(event(id).error, /^Error: Failed to load extension .*broken on purpose/);
	// Each of the three starts ended with Pi's own words, which can reach the output after the event failed.
	await until(() => server.output().match(/main: Error: Failed to load extension/g)?.length === 3);
	assert.equal(server.child.exitCode, null);
});

test("an extension's dialog is answered as cancelled, because nobody is there, and the run goes on", async (t) => {
	const { project, queue, start, reach } = setup(t);
	// A gate that asks before every shell command and blocks it unless the answer is yes.
	writeFileSync(
		join(project.agent, ".pi", "knowledge", "extensions", "gate.ts"),
		`export default function (pi) {
			pi.on("tool_call", async (event, ctx) => {
				if (event.toolName === "bash" && !(await ctx.ui.confirm("Run it?", event.input.command))) return { block: true, reason: "Not confirmed." };
			});
		}`,
	);
	// Unanswered, the dialog would hold the run forever; answered yes, the command would outlast the test.
	const id = queue.enqueue({ threadId: "main", content: "[sleep 60] behind a gate" });
	const server = start();
	await reach("done", id);
	assert.deepEqual(sessions(project)[0].roles, ["system", "user", "assistant", "toolResult", "assistant"]);
	assert.match(server.output(), /main: an extension asked "Run it\?" \(confirm\); nobody is there to answer, so it was cancelled/);
});

test("a session that does not get its thread ends itself", async (t) => {
	const { project, queue } = setup(t);
	queue.enqueue({ threadId: "main", content: "for whoever holds the thread" });
	// Another process took the thread between the runner's look at the queue and the start of the session.
	onQueueFile(project.agent, `INSERT INTO threads (thread_id, owner, heartbeat_at) VALUES ('main', 'another process', ${Date.now() + 3_600_000})`);
	// A Pi process as the runner starts one.
	const child = spawn(process.execPath, [piCli, ...sessionFlags(project.agent, "main")], { cwd: project.agent, env: { ...project.env, PI_CODING_AGENT_DIR: join(projectRoot(project), "agentx", ".pi") } });
	t.after(() => child.kill("SIGKILL"));
	let said = "";
	child.stdout.on("data", (chunk) => (said += chunk));
	// Its input stays open, so nothing but the session itself ends it.
	await until(() => child.exitCode !== null);
	assert.equal(child.exitCode, 0);
	assert.match(said, /Thread \\"main\\" is running in another process/);
	assert.equal(events(project.agent)[0].status, "queued");
});

test("an event that arrives while a thread's session is closing waits for it and continues the same conversation", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	// An extension of the agent that is slow to shut down keeps the session closing after the queue extension gave the thread up.
	writeFileSync(
		join(project.agent, ".pi", "knowledge", "extensions", "slow-shutdown.ts"),
		`export default function (pi) { pi.on("session_shutdown", () => new Promise((resolve) => setTimeout(resolve, 2500))); }`,
	);
	const first = queue.enqueue({ threadId: "main", content: "first" });
	const server = start();
	await reach("done", first);
	// The worker notices within a second that the thread is empty and starts closing; the next message lands in that time.
	await until(() => !queue.heldElsewhere("main"));
	const second = queue.enqueue({ threadId: "main", content: "second" });
	await reach("done", second);
	const third = queue.enqueue({ threadId: "main", content: "third" });
	await reach("done", third);

	assert.deepEqual([first, second, third].map((id) => event(id).attempts), [1, 1, 1]);
	const session = onlySession(project);
	assert.deepEqual(session.roles, ["system", "user", "assistant", "user", "assistant", "user", "assistant"]);
	// Each model call saw the whole conversation so far: nothing was answered from an older copy of the session. Its events count; the messages that end episodes do not.
	assert.deepEqual(model.requests.slice(-3).map((users) => users.filter((user) => user.startsWith("<agentX-metadata")).length), [1, 2, 3]);
	// The second session was opened only after the first had closed.
	assert.deepEqual(server.output().match(/main: session (opened|closed)/g).slice(0, 3), ["main: session opened", "main: session closed", "main: session opened"]);
});

test("without a usable model an event fails at once, with the reason", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	rmSync(join(project.agent, "..", "..", ".pi", "models.json"));
	const id = queue.enqueue({ threadId: "main", content: "nobody to answer" });
	const server = start();
	await reach("failed", id);
	assert.equal(event(id).attempts, 3);
	assert.match(event(id).error, /^No model selected/);
	assert.equal(server.child.exitCode, null);
});

test("a send that an extension of the agent gets refused during a run leaves the run's queued events alone", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	// Without deliverAs, Pi refuses a send during a run and reports it to the host, as it does for a queue message it does not take.
	writeFileSync(join(project.agent, ".pi", "knowledge", "extensions", "noisy.ts"), `export default function (pi) { pi.on("tool_execution_start", () => pi.sendUserMessage("x")); }`);
	const id = queue.enqueue({ threadId: "main", content: "[sleep 1] with a noisy extension" });
	const server = start();
	await reach("done", id);
	assert.equal(event(id).attempts, 1);
	assert.match(server.output(), /send_user_message/);
});

test("the agent's process ends a worker that stops renewing its lease, and the thread's event gets another attempt", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	// An extension that blocks Pi's main thread for good, once: while the file is there.
	writeFileSync(join(project.agent, "hang"), "");
	writeFileSync(join(project.agent, ".pi", "knowledge", "extensions", "hang.ts"), `import { existsSync, rmSync } from "node:fs"; export default function (pi) { pi.on("turn_start", () => { if (!existsSync("hang")) return; rmSync("hang"); for (;;); }); }`);
	const id = queue.enqueue({ threadId: "main", content: "blocked" });
	const server = start();
	await until(() => !existsSync(join(project.agent, "hang")));
	// As two minutes later: the blocked process has not renewed its lease.
	onQueueFile(project.agent);
	await reach("done", id);
	assert.equal(event(id).attempts, 2);
	assert.match(server.output(), /main: Pi stopped renewing its lease, so the runner ends it/);
	assert.match(server.output(), /main: Pi was stopped by SIGKILL/);
});

test("the agent's process stops a worker that writes nothing for its stall time, and the event is tried again, three times at most", async (t) => {
	const { queue, event, start, reach } = setup(t);
	// A tool that runs longer than the stall time without output.
	const id = queue.enqueue({ threadId: "main", content: "[sleep 30] stuck" });
	const server = start(4, 2);
	await reach("failed", id);
	assert.equal(event(id).attempts, 3);
	assert.match(server.output(), /main: Pi wrote nothing for 2 s, so the runner stops it/);
});

test("a forced stop ends the running threads at once, and their events wait for the next start", async (t) => {
	const { queue, event, start } = setup(t);
	const id = queue.enqueue({ threadId: "main", content: "[sleep 30] long" });
	const server = start();
	await until(() => event(id).entryId);
	// The first signal lets the run finish; the second stops it.
	server.child.kill("SIGINT");
	await sleep(500);
	const stoppedAt = Date.now();
	assert.equal(await server.end(), 0);
	assert.ok(Date.now() - stoppedAt < 10_000, "the run is not waited for");
	assert.deepEqual([event(id).status, event(id).attempts], ["queued", 1]);
});

test("a session that loses its thread to another process lets go of it, and the agent's process takes the thread back when that process is gone", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	const id = queue.enqueue({ threadId: "main", content: "[sleep 5] taken away" });
	const server = start();
	await until(() => event(id).entryId);
	// What a paused Pi process finds when it wakes: another process holds the thread.
	const takenAt = Date.now();
	onQueueFile(project.agent, `UPDATE threads SET owner = 'another process', heartbeat_at = ${Date.now() + 3_600_000}`);
	await until(() => /main: session closed/.test(server.output()));
	assert.ok(Date.now() - takenAt < 3_000, "the run in progress is aborted, not run to its end, so it writes no more to the session");
	assert.equal(event(id).status, "in_flight", "nothing is settled on a thread that is no longer held");

	// That process ends without finishing the message.
	onQueueFile(project.agent, "DELETE FROM threads");
	await reach("done", id);
	assert.equal(event(id).attempts, 2);
	assert.equal(server.child.exitCode, null);
	assert.deepEqual(sessions(project).map((session) => session.thread), ["main"]);
});

test("agentx event deliver takes the thread, its flags, a key, metadata as --meta name=value, and files, into the agent's inbox; the agent sends through the relay, which needs agentx serve, from the thread that calls", async (t) => {
	const { project } = setup(t);
	writeFileSync(join(project.agent, "storage", "workspace", "report.txt"), "the report");
	const sent = await person(project, ["event", "deliver", "--thread-id", "support", "--meta", "from=ops", "--meta=ticket=42", "--do-not-steer", "--silent", "--file", join(project.agent, "storage", "workspace", "report.txt"), "two", "words"]);
	assert.equal(sent.status, 0, sent.stderr);
	const [, id] = /^Delivered event ([\w-]{12}) on thread "support" of agent "main" with source=cli, from=ops, ticket=42\.$/.exec(sent.stdout.trim()) ?? [];
	const [mail] = inboxEvents(project.agent);
	assert.equal(mail.id, id);
	const { threadId, content, metadata, doNotSteer, isSilent } = mail.event;
	assert.deepEqual({ threadId, content, metadata, doNotSteer, isSilent }, { threadId: "support", content: "two words\n\nFiles: `report.txt`", metadata: { source: "cli", from: "ops", ticket: "42" }, doNotSteer: true, isSilent: true });
	assert.equal(readFileSync(join(project.agent, "storage", "workspace", "inbox", id, "report.txt"), "utf8"), "the report");

	// A file that is missing, or a folder, is refused.
	for (const file of [join(project.agent, "storage", "workspace", "none.txt"), join(project.agent, "storage", "workspace")]) assert.match((await person(project, ["event", "deliver", "--file", file, "x"])).stderr, new RegExp(`^${file.replaceAll(".", "\\.")} is not a file\\.`));
	assert.equal(inboxEvents(project.agent).length, 1);

	// After `--`, everything is content, however many words and whatever they look like. Without --thread-id the event waits for the router.
	const routed = await person(project, ["event", "deliver", "--meta", "source=ops-script", "--", "--not-an-option", "and", "--more", "words"]);
	assert.match(routed.stdout, /^Delivered event [\w-]{12} for the router of agent "main" with source=ops-script\.$/m);
	const second = inboxEvents(project.agent)[1].event;
	assert.deepEqual([second.threadId, second.content, second.metadata], [undefined, "--not-an-option and --more words", { source: "ops-script" }]);

	// The same key twice is one event, with one id.
	const keyed = [await person(project, ["event", "deliver", "--key", "k1", "once"]), await person(project, ["event", "deliver", "--key", "k1", "once again"])];
	assert.equal(new Set(keyed.map((result) => /Delivered event ([\w-]{12})/.exec(result.stdout)[1])).size, 1);

	// A misspelt flag is an error, and so is metadata without a name, without a value, or with a name the harness keeps for itself,
	// and a workflow the agent does not have.
	const typo = await person(project, ["event", "deliver", "--do-not-ster", "hello"]);
	assert.equal(typo.status, 1);
	assert.match(typo.stderr, /Unknown option '--do-not-ster'/);
	assert.match((await person(project, ["event", "deliver", "--meta", "from", "hello"])).stderr, /needs a name and a value/);
	assert.equal((await person(project, ["event", "deliver", "--meta", "=ops", "hello"])).status, 1);
	assert.equal((await person(project, ["event", "deliver", "--meta", "agentX-MessageId=9", "hello"])).status, 1);
	assert.match((await person(project, ["event", "deliver", "--silent"])).stderr, /Nothing to send/);
	assert.match((await person(project, ["event", "deliver", "--thread-id", "workflow.missing", "hello"])).stderr, /has no workflow "missing"/);
	assert.equal(inboxEvents(project.agent).length, 3);

	// A person delivers straight into the receiving agent's inbox, so one for an agent the project does not have is refused at once. A person does not send.
	assert.match((await person(project, ["event", "deliver", "--agent", "nobody", "hello"])).stderr, /This project has no agent "nobody"/);
	// Nor does the agent deliver, which would pass its canSendTo.
	assert.match((await person(asAgent(project), ["event", "deliver", "hello"])).stderr, /^agentx is for people/);
	// The agent sends through agentx serve's relay: without it, the send fails at once.
	const sending = { event: { threadId: "main", content: "to myself" } };
	assert.match((await serviceCall(project, "relay", "send", sending)).stderr, /^agentx serve is not running for this project/);
	// With the relay: to itself too, from the thread that sends.
	await relayFor(t, project.agent);
	const toItself = await serviceCall(project, "relay", "send", sending, "support");
	assert.match(JSON.parse(toItself.stdout).id, /^[\w-]{12}$/);
	const mine = inboxEvents(project.agent).at(-1);
	assert.deepEqual([mine.facts, mine.event.content], [{ "agentX-FromAgent": "main", "agentX-FromThread": "support" }, "to myself"]);
	assert.equal(inboxEvents(project.agent).length, 4);
});

test("the model calls a service with its service tool, from its thread, and its prompt lists the routes it may call, or says why it cannot", async (t) => {
	const { project, event } = setup(t);
	// Without agentx serve: the prompt says so, and a call fails with the same reason.
	const send = `[tool service ${JSON.stringify({ service: "relay", route: "send", body: { event: { content: "from the tool", threadId: "pass" } } })}]`;
	assert.equal((await work(project, send)).status, "done");
	assert.match(model.systemPrompts.at(-1), /<agentx-services>\n# Services\n[^]*The services cannot be listed now: agentx serve is not running for this project/);
	const results = () => onlySession(project).entries.filter((entry) => entry.type === "message" && entry.message.role === "toolResult");
	assert.equal(results().at(-1).message.isError, true);
	assert.match(results().at(-1).message.content[0].text, /agentx serve is not running for this project/);

	await relayFor(t, project.agent);
	assert.equal((await work(project, send)).status, "done");
	assert.match(model.systemPrompts.at(-1), /<agentx-services>\n# Services\n[^]*## relay\n\n- `send`: /);
	const { id } = JSON.parse(results().at(-1).message.content[0].text);
	// The event came from the thread the tool was called in.
	// It waits in the inbox, or the router has taken it by now.
	const waiting = inboxEvents(project.agent).find((found) => found.id === id);
	assert.equal(waiting ? waiting.facts["agentX-FromThread"] : event(id).metadata["agentX-FromThread"], "main");

	// A script the model runs calls a service as the agent does, with the package's callService.
	const script = join(project.agent, "storage", "workspace", "send.mjs");
	writeFileSync(script, `import { callService } from "@cognisphere-sh/agentx";\nconsole.log(JSON.stringify(await callService(process.cwd(), "relay", "send", { event: { content: "from a script", threadId: "pass" } }, { thread: "support" })));\n`);
	assert.equal((await work(project, `[bash node ${script}]`)).status, "done");
	const scripted = JSON.parse(results().at(-1).message.content[0].text.trim()).id;
	// It names the thread it calls from, which hears back.
	const sent = inboxEvents(project.agent).find((found) => found.id === scripted);
	assert.equal(sent ? sent.facts["agentX-FromThread"] : event(scripted).metadata["agentX-FromThread"], "support");
});

test("the built CLI file runs as a command by itself, which is how an installed or linked agentx is started", () => {
	// Not through `node <file>`: the file needs its executable bit, which tsc does not set.
	const result = spawnSync(cli, [], { encoding: "utf8" });
	assert.equal(result.error, undefined);
	assert.match(result.stdout + result.stderr, /usage:/);
});

test("the npm package ships every file that the Pi package loads as source, and every file those import", () => {
	const repo = join(dirname(cli), "..", "..");
	const packed = JSON.parse(spawnSync("npm", ["pack", "--dry-run", "--json"], { cwd: repo, encoding: "utf8" }).stdout)[0].files.map((file) => file.path);
	// Pi loads the package's TypeScript as it is, so a file it imports from outside the package must ship as source too. Those found are followed in turn.
	const loaded = packed.filter((path) => path.startsWith("src/agent-runtime/pi/pi-package/") && path.endsWith(".ts"));
	for (const file of loaded) {
		for (const [, from] of readFileSync(join(repo, file), "utf8").matchAll(/ from "(\.[^"]+)"/g)) {
			const imported = join(dirname(file), from).replace(/\.js$/, ".ts");
			assert.ok(packed.includes(imported), `${file} imports ${imported}, which the npm package does not ship`);
			if (!loaded.includes(imported)) loaded.push(imported);
		}
	}
});

test("event deliver and remove-thread refuse a directory that is not a project's, and need the agent's name", async (t) => {
	const { project } = setup(t);
	for (const command of [["event", "deliver", "--agent", "main", "hello"], ["remove-thread", "main", "--agent", "main"]]) {
		for (const elsewhere of [project.agent, join(project.agent, "storage"), join(project.agent, "..", "..", "..", "..")]) {
			const result = await agentx({ agent: elsewhere, env: project.env }, command);
			assert.equal(result.status, 1, `${command[0]} in ${elsewhere}`);
			assert.match(result.stderr, /is not a project's root, its agentx\/ or its agentx\/agents\/ directory/);
		}
	}
	const agentX = { agent: join(project.agent, "..", ".."), env: project.env };
	assert.match((await agentx(agentX, ["event", "deliver", "hello"])).stderr, /^Name the agent with --agent <name>\./);
	assert.match((await agentx(agentX, ["remove-thread", "main"])).stderr, /^usage: agentx remove-thread <thread-id> --agent <name>/);
});

test("every command but init-project runs the agentx the project installed, and stops when it has none", async () => {
	const project = createAgent(model.port);
	const agentX = join(project.agent, "..", "..");
	const installed = join(agentX, "node_modules", "@cognisphere-sh", "agentx");
	// Unlinked first: writing through the link would change this checkout.
	unlinkSync(installed);
	for (const [dir, command] of [[join(agentX, "agents"), ["event", "deliver", "hello"]], [dirname(agentX), ["init-agent", "other"]]]) {
		const result = await agentx({ agent: dir, env: project.env }, command);
		assert.equal(result.status, 1);
		assert.match(result.stderr, /not installed.*pnpm install/);
	}
	assert.equal(existsSync(join(agentX, "agents", "other")), false);
	// Another copy installed: a stand-in that prints where and with what it was started, and exits 3.
	mkdirSync(join(installed, "dist", "cli"), { recursive: true });
	writeFileSync(join(installed, "dist", "cli", "agentx.js"), "console.log(JSON.stringify([process.cwd(), ...process.argv.slice(2)])); process.exitCode = 3;");
	for (const dir of [dirname(agentX), agentX, join(agentX, "agents")]) {
		const result = await agentx({ agent: dir, env: project.env }, ["event", "deliver", "--thread-id", "t", "hello"]);
		assert.equal(result.status, 3);
		// A process sees its working directory resolved, and on macOS the temp directory is a symlink.
		assert.deepEqual(JSON.parse(result.stdout), [realpathSync(dir), "event", "deliver", "--thread-id", "t", "hello"]);
	}
	// A SIGTERM sent to the started agentx alone, as by a process manager, reaches the installed copy, and agentx ends with it.
	writeFileSync(join(installed, "dist", "cli", "agentx.js"), 'process.on("SIGTERM", () => { console.log("stopped"); process.exit(4); }); console.log("ready"); setInterval(() => {}, 1000);');
	const outer = spawn(process.execPath, [cli, "serve"], { cwd: agentX, env: project.env, stdio: ["ignore", "pipe", "inherit"] });
	let said = "";
	outer.stdout.on("data", (chunk) => (said += chunk));
	await until(() => said.includes("ready"));
	outer.kill("SIGTERM");
	const [code] = await once(outer, "exit");
	assert.equal(code, 4);
	assert.match(said, /stopped/);
});

test("init-agent takes only names of letters, digits and dashes, lists the agent with its Telegram bot and a line in agentx/.env for its token, and init-project says when git init fails", async () => {
	const project = createAgent(model.port);
	const root = projectRoot(project);
	for (const name of ["../escape", "a/b", "under_score"]) {
		const result = await agentx({ agent: root, env: project.env }, ["init-agent", name]);
		assert.equal(result.status, 1);
		assert.match(result.stderr, /is not an agent name/);
	}
	assert.equal(existsSync(join(root, "escape")), false);
	assert.equal((await agentx({ agent: root, env: project.env }, ["init-agent", "second-agent-2"])).status, 0);
	// Each agent is listed in the project's agentx.json, with a description to fill in.
	const config = JSON.parse(readFileSync(join(root, "agentx", "agentx.json"), "utf8"));
	assert.deepEqual(config.agents, { main: { description: "" }, "second-agent-2": { description: "" } });
	// Each with its Telegram bot, by a token of its own, which agentx/.env has one commented-out line for.
	assert.deepEqual(config.services.telegram.agents["second-agent-2"], { botToken: "$TELEGRAM_BOT_TOKEN_SECOND_AGENT_2", chats: [] });
	const env = readFileSync(join(root, "agentx", ".env"), "utf8");
	for (const name of ["TELEGRAM_BOT_TOKEN_MAIN", "TELEGRAM_BOT_TOKEN_SECOND_AGENT_2", "COMPOSIO_API_KEY"]) assert.equal(env.split(`\n# ${name}=\n`).length, 2, name);
	// No git on the PATH.
	const noGit = await agentx({ agent: dirname(root), env: { ...project.env, PATH: "" } }, ["init-project", "without-git"]);
	assert.equal(noGit.status, 1);
	assert.match(noGit.stderr, /git init failed/);
});

test("remove-agent deletes an agent's folder, its state, its entry and its entries in the services' config, and takes it off canSendTo; after a yes or with --yes, and not while it runs", async () => {
	const project = createAgent(model.port);
	const root = projectRoot(project);
	const b = addAgent(project, "b");
	editConfig(project, (config) => ({ ...config, agents: { ...config.agents, main: { description: "", canSendTo: ["b"] } } }));
	const remove = (...args) => agentx({ agent: root, env: project.env }, ["remove-agent", "b", ...args]);
	const config = () => JSON.parse(readFileSync(join(root, "agentx", "agentx.json"), "utf8"));

	// Input that ends unanswered is a no.
	const asked = await remove();
	assert.equal(asked.status, 0);
	assert.match(asked.stdout, /Removing agent "b" deletes, with its sessions and what it learned:\n.*agents\/b\n.*storage\/b\n  its entry in .*\nDelete them\? \[y\/N\] Nothing deleted\./);
	assert.ok(existsSync(b));

	// A heartbeat from the last seconds: it runs.
	writeFileSync(join(root, "agentx", "storage", "b", "heartbeat"), String(Date.now()));
	assert.match((await remove("--yes")).stderr, /Agent "b" is running/);
	writeFileSync(join(root, "agentx", "storage", "b", "heartbeat"), String(Date.now() - 60_000));

	// Answered yes, in agentx/agents/.
	const answered = spawnSync(process.execPath, [cli, "remove-agent", "b"], { cwd: join(root, "agentx", "agents"), env: project.env, input: "y\n", encoding: "utf8" });
	assert.equal(answered.status, 0, answered.stderr);
	assert.deepEqual([existsSync(b), existsSync(join(root, "agentx", "storage", "b"))], [false, false]);
	assert.deepEqual(config().agents, { main: { description: "", canSendTo: [] } });
	// Its Composio entry and Telegram bot go with it: an entry of an agent agentx serve does not run would keep the service off for every agent.
	assert.deepEqual(["composio", "telegram"].map((service) => Object.keys(config().services[service].agents)), [["main"], ["main"]]);
	assert.match((await remove("--yes")).stderr, /This project has no agent "b"/);

	// --yes asks nothing; in agentx/.
	addAgent(project, "b");
	assert.match((await agentx({ agent: join(root, "agentx"), env: project.env }, ["remove-agent", "b", "--yes"])).stdout, /^Removed agent "b"/);
	assert.equal(existsSync(b), false);
	// The other agent and its state are untouched.
	assert.ok(existsSync(join(project.agent, "storage", "workspace")));
});

test("an agent's state is in agentx/storage/<agent>, which its storage/ links to; a missing link is made again, and a storage folder of its own is used as it is", async () => {
	const project = createAgent(model.port);
	const root = projectRoot(project);
	const link = join(project.agent, "storage");
	const central = join(root, "agentx", "storage", "main");
	assert.equal(readlinkSync(link), join("..", "..", "storage", "main"));
	// Only state: what the agent keeps for later is in its .pi/knowledge/.
	assert.deepEqual(readdirSync(central), ["workspace"]);
	// git sees the link as a file, so the pattern for it has no trailing slash.
	const ignored = spawnSync("git", ["check-ignore", "agentx/storage/main/heartbeat", "agentx/agents/main/storage"], { cwd: root, encoding: "utf8" });
	assert.deepEqual(ignored.stdout.trim().split("\n"), ["agentx/storage/main/heartbeat", "agentx/agents/main/storage"]);

	// Only the link gone: it is made again, and the folder's files stay.
	writeFileSync(join(central, "workspace", "kept"), "kept");
	unlinkSync(link);
	assert.equal((await person(project, ["event", "deliver", "--silent", "hello"])).status, 0);
	assert.ok(lstatSync(link).isSymbolicLink());
	assert.equal(readFileSync(join(link, "workspace", "kept"), "utf8"), "kept");

	// Neither is checked in, so a fresh clone has neither: a delivery makes both, and the session lands in the central folder.
	unlinkSync(link);
	rmSync(central, { recursive: true });
	assert.equal((await person(project, ["event", "deliver", "--silent", "hello"])).status, 0);
	assert.equal((await work(project, "hi")).status, "done");
	assert.ok(lstatSync(link).isSymbolicLink());
	assert.equal(readdirSync(join(central, "sessions", "main")).length, 1);

	// A storage/ that is a folder of its own, as a sandbox's mount will be, is used as it is. agentx serve does not run the agent: it reads the central folder.
	unlinkSync(link);
	mkdirSync(link);
	assert.equal((await work(project, "hi")).status, "done");
	assert.equal(readdirSync(join(link, "sessions", "main")).length, 1);
	assert.equal(new Coordinator(join(root, "agentx")).agents.length, 0);
	// Nor does a person's delivery reach it: it fails at once.
	assert.match((await person(project, ["event", "deliver", "hello"])).stderr, /storage is not a link to \S+agentx\/storage\/main, so the host cannot reach the agent's state/);
});

test("a new agent's knowledge is in its checked-in .pi/knowledge/, a folder for each kind, and Pi loads the prompt text, skills and extensions there", async (t) => {
	const { project } = setup(t);
	const knowledge = join(project.agent, ".pi", "knowledge");
	assert.deepEqual(readdirSync(knowledge).sort(), ["extensions", "router", "schedules", "skills", "system_prompt", "webhooks", "workflows"]);
	// Empty lists of workflows, schedules and webhooks, each in its folder.
	assert.deepEqual(["workflows", "schedules", "webhooks"].map((kind) => JSON.parse(readFileSync(join(knowledge, kind, `${kind}.json`), "utf8"))), [{}, {}, {}]);
	// git ignores none of it, so the knowledge is checked in with the project.
	assert.equal(spawnSync("git", ["check-ignore", "agentx/agents/main/.pi/knowledge/webhooks/webhooks.json"], { cwd: projectRoot(project) }).status, 1);
	// Its settings load its knowledge's skills, extensions and prompt text, name no time zone, and list the runner's and memory's settings at their
	// defaults. Its Composio entry in agentx.json gives it a user id, no triggers and a new agent's toolkits.
	const settings = JSON.parse(readFileSync(join(project.agent, ".pi", "settings.json"), "utf8"));
	const toolkits = { enable: ["gmail", "googlecalendar", "googledrive", "googlesheets", "googledocs", "supabase", "hubspot"] };
	assert.deepEqual(readConfig(project).services.composio.agents.main, { userId: "main@project", triggers: false, session: { toolkits } });
	assert.deepEqual(
		[settings.extensions, settings.skills, settings.agentx],
		[
			["knowledge/extensions"],
			["knowledge/skills"],
			{
				timezone: null,
				systemPrompt: ["knowledge/system_prompt"],
				runner: { maxThreads: 4, stallSeconds: 600, routerSeconds: 60 },
				memory: { compaction: { enabled: true, foldNudgeEvery: 0.1 } },
			},
		],
	);

	// What the agent or its developer writes there: a skill, an extension, and notes for the system prompt after the template's role, in the order of the index before each name.
	mkdirSync(join(knowledge, "skills", "greet"));
	writeFileSync(join(knowledge, "skills", "greet", "SKILL.md"), "---\nname: greet\ndescription: How to greet people. Use it when greeting.\n---\n\nSay hello.\n");
	writeFileSync(join(knowledge, "extensions", "marker.ts"), `import { writeFileSync } from "node:fs";\nexport default function (pi) { pi.on("session_start", (_event, ctx) => writeFileSync(ctx.cwd + "/storage/marker", "")); }`);
	writeFileSync(join(knowledge, "system_prompt", "10-rules.md"), "RULES: answer briefly.");
	writeFileSync(join(knowledge, "system_prompt", "9-learned.md"), "LEARNED: the build runs with pnpm.");

	assert.equal((await work(project, "hi")).status, "done");
	assert.ok(existsSync(join(project.agent, "storage", "marker")), "the extension was loaded");
	// The harness's preamble and Pi's list of skills, then a section per file, by index, each named for its file without the index: the harness's, then the knowledge's.
	const prompt = model.systemPrompts.at(-1);
	const places = [
		"# Harness",
		"How to greet people.",
		"<agentx-core-tools>\n# Tools",
		"<agentx-core-files>\n# Your files",
		"<agentx-core-project>\n# The project",
		"<agentx-knowledge-role>\n# Role",
		"<agentx-knowledge-learned>\nLEARNED: the build runs with pnpm.\n</agentx-knowledge-learned>",
		"<agentx-knowledge-rules>\nRULES: answer briefly.\n</agentx-knowledge-rules>",
	].map((part) => prompt.indexOf(part));
	assert.deepEqual(places, [...places].sort((a, b) => a - b), prompt);
	assert.ok(places[0] >= 0, prompt);
	// agentx's own skills, from its Pi package, are listed beside the agent's.
	assert.match(prompt, /Use a web browser that stays signed in\./);
});

test("when a prompt file changes, the session records only its section again, only the removal of a file that is gone, and nothing for a file renumbered", async (t) => {
	const { project } = setup(t);
	const notes = join(project.agent, ".pi", "knowledge", "system_prompt");
	// A file name that Pi does not take as a section's name becomes one it does.
	writeFileSync(join(notes, "Owner Prefs.md"), "Answer in Hindi.");
	writeFileSync(join(notes, "old.md"), "An old note.");
	// The index is not part of the name: two files that differ only in it share a section, in their order.
	writeFileSync(join(notes, "2-goals.md"), "Ship it.");
	writeFileSync(join(notes, "1-goals.md"), "Build it.");
	assert.equal((await work(project, "first")).status, "done");
	writeFileSync(join(notes, "Owner Prefs.md"), "Answer in English.");
	rmSync(join(notes, "old.md"));
	renameSync(join(notes, "2-goals.md"), join(notes, "5-goals.md"));
	assert.equal((await work(project, "second")).status, "done");

	const prompts = sessions(project)[0].entries.filter((entry) => entry.type === "message" && entry.message.role === "system").map((entry) => entry.message.sections);
	assert.equal(prompts.length, 2);
	assert.equal(prompts[0]["agentx-knowledge-old"], "<agentx-knowledge-old>\nAn old note.\n</agentx-knowledge-old>");
	assert.equal(prompts[0]["agentx-knowledge-goals"], "<agentx-knowledge-goals>\nBuild it.\n\nShip it.\n</agentx-knowledge-goals>");
	assert.ok(prompts[0]["agentx-core-tools"]);
	assert.deepEqual(prompts[1], { "agentx-knowledge-owner-prefs": "<agentx-knowledge-owner-prefs>\nAnswer in English.\n</agentx-knowledge-owner-prefs>", "agentx-knowledge-old": null });
});

test("a prompt file or folder that cannot be read leaves the rest of the prompt whole, and a section says why", async (t) => {
	const { project } = setup(t);
	const notes = join(project.agent, ".pi", "knowledge", "system_prompt");
	// A folder with a note's name, and a prompt folder of the settings that is a file: reading either throws.
	mkdirSync(join(notes, "broken.md"));
	writeFileSync(join(notes, "kept.md"), "KEPT: a note that reads.");
	writeFileSync(join(project.agent, ".pi", "knowledge", "more"), "");
	editSettings(project.agent, (settings) => ({ ...settings, agentx: { ...settings.agentx, systemPrompt: ["knowledge/system_prompt", "knowledge/more"] } }));
	assert.equal((await work(project, "hi")).status, "done");

	const prompt = model.systemPrompts.at(-1);
	assert.ok(prompt.startsWith("# Harness"), prompt);
	assert.ok(prompt.includes("<agentx-core-tools>\n# Tools"), prompt);
	assert.ok(prompt.includes("<agentx-knowledge-kept>\nKEPT: a note that reads.\n</agentx-knowledge-kept>"), prompt);
	assert.match(prompt, /<agentx-knowledge-broken>\n\S+broken\.md cannot be read, so its text is missing: EISDIR/);
	assert.match(prompt, /<agentx-knowledge-unreadable>\n\S+more cannot be read, so its text is missing: ENOTDIR/);
});

test("each thread keeps its sessions in a folder of its own, and its next event goes on with its session", async (t) => {
	const { project } = setup(t);
	const sessionsDir = join(project.agent, "storage", "sessions");
	assert.equal((await work(project, "on main")).status, "done");
	assert.equal((await work(project, "on support", "support")).status, "done");
	assert.deepEqual(readdirSync(sessionsDir).sort(), ["main", "support"]);
	// One session file in the thread's folder, named by Pi.
	const [file] = readdirSync(join(sessionsDir, "support"));
	assert.match(file, /\.jsonl$/);

	assert.equal((await work(project, "again", "support")).status, "done");
	assert.deepEqual(readdirSync(join(sessionsDir, "support")), [file]);
	assert.deepEqual(sessions(project).find((session) => session.thread === "support").contents, ["on support", "again"]);
});

test("an agent whose knowledge has no prompt folder starts all the same", async (t) => {
	const { project } = setup(t);
	rmSync(join(project.agent, ".pi", "knowledge", "system_prompt"), { recursive: true });
	assert.equal((await work(project, "hi")).status, "done");
	assert.ok(!model.systemPrompts.at(-1).includes("<agentx-knowledge-"));
});

test("events show the machine's time, or the time zone that the agent's settings name, which the agent's processes run in", async (t) => {
	const { project, queue, start, reach } = setup(t);
	const withZone = (timezone) => editSettings(project.agent, (settings) => ({ ...settings, agentx: { ...settings.agentx, timezone } }));
	const server = start();
	// Each message gets a session of its own, which reads the settings when it starts.
	const answered = async (content, sessions) => {
		await reach("done", queue.enqueue({ threadId: "main", content }));
		await until(() => server.output().match(/main: session closed/g)?.length === sessions);
	};

	// A new agent's settings say null: the machine's time zone, and nothing to report.
	await answered("no zone named", 1);
	assert.match(sessions(project)[0].users[0].text, /\nagentX-CurrentTime: \w+day [^\n]+ GMT[^\n]*\n/);
	assert.doesNotMatch(server.output(), /time zone/);

	withZone("Asia/Tokyo");
	await answered("a zone named [bash date +%z]", 2);
	assert.match(sessions(project)[0].users[1].text, /\nagentX-CurrentTime: [^\n]+ GMT\+9\n/);
	// The model's bash tells the time in it too.
	const said = sessions(project)[0].entries.filter((entry) => entry.type === "message" && entry.message.role === "toolResult").map((entry) => entry.message.content[0].text);
	assert.equal(said.length, 1);
	assert.match(said[0], /^\+0900\s*$/);

	// A zone that does not exist is reported, and the message still arrives, with the machine's time.
	withZone("Mars/Olympus");
	await answered("a zone that is not one", 3);
	assert.match(server.output(), /main: Unknown time zone "Mars\/Olympus"/);
});

test("a model that an extension of the agent provides serves queued events like any other", async (t) => {
	const { project, queue, event, start, reach } = setup(t);
	// No provider in Pi's own files: the agent's extension registers the one its settings name.
	rmSync(join(project.agent, "..", "..", ".pi", "models.json"));
	writeFileSync(
		join(project.agent, ".pi", "knowledge", "extensions", "provider.ts"),
		`export default function (pi) {
			pi.registerProvider("fake", {
				baseUrl: "http://127.0.0.1:${model.port}/v1",
				apiKey: "not-a-key",
				api: "openai-completions",
				models: [{ id: "fake-model", name: "Fake", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }],
			});
		}`,
	);
	const id = queue.enqueue({ threadId: "main", content: "queued" });
	start();
	await reach("done", id);
	assert.equal(event(id).attempts, 1);
});
