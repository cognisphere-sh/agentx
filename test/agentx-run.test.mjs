// End-to-end tests of the agent's process beyond Pi threads: the event router, workflows and their failure reports, and the supervisor.
// Real agent processes in a scratch project, with the fake model for the Pi threads that events reach.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { deliverEvent } from "../dist/coordinator-runtime/agents/deliver-event.js";
import { startFakeModel } from "./fake-model.mjs";
import { agentx, editSettings, events, inboxEvents, onQueueFile, person, relayFor, scratch, sendEvent, until } from "./project.mjs";

let model;
before(async () => {
	model = await startFakeModel();
});
after(() => model.close());

/**
 * A fresh project (see `scratch`); `file` writes a file in its agent directory. What the agent sends itself, as its workflows' events and failure reports,
 * goes through the relay, so the test serves it as agentx serve does.
 */
async function setup(t) {
	const base = scratch(t, model.port);
	await relayFor(t, base.project.agent);
	return {
		...base,
		file: (path, text) => {
			mkdirSync(join(base.project.agent, path, ".."), { recursive: true });
			writeFileSync(join(base.project.agent, path), text);
		},
	};
}

/** The agent's router, from its directory. */
const routerFile = ".pi/knowledge/router/event_router.ts";

/** A router that answers `{ thread }` from a line of the event's content, `route: <thread>`; "throw" and "hang" make it fail, and "nothing" returns nothing. */
const testRouter = `
export default async function route(event) {
	const wanted = /route: (\\S+)/.exec(event.content)?.[1] ?? "main";
	if (wanted === "throw") { console.log("printed before throwing"); throw new Error("the router broke"); }
	if (wanted === "hang") for (;;);
	if (wanted === "nothing") return;
	return { thread: wanted };
}
`;

test("a new agent's router, from the template, sends an event without a thread to main", async (t) => {
	const { project, event, send, start, reach } = await setup(t);
	assert.match(readFileSync(join(project.agent, routerFile), "utf8"), /return \{ thread: "main" \};/);
	const first = await send("hello");
	// It waits in the inbox, and only the router loop adds it to the queue.
	assert.equal(event(first), undefined);
	assert.deepEqual(inboxEvents(project.agent).map((mail) => mail.id), [first]);
	start();
	await reach("done", first);
	assert.equal(event(first).threadId, "main");
	assert.equal(event(first).metadata["agentX-RouterError"], undefined);
});

test("a router that returns nothing leaves the event to main, and so does an agent without a router", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	file(routerFile, testRouter);
	start();
	const nothing = await send("route: nothing");
	await reach("done", nothing);
	rmSync(join(project.agent, routerFile));
	const none = await send("route: support");
	await reach("done", none);
	assert.deepEqual(
		[nothing, none].map((id) => [event(id).threadId, event(id).metadata["agentX-RouterError"]]),
		[
			["main", undefined],
			["main", undefined],
		],
	);
});

test("an event on the thread pass stays on the queue as passed and nothing runs it, whether its sender or a router named pass, and a router sees which schedule sent an event", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	// A router can drop a schedule's events, which carry agentX-Schedule.
	file(routerFile, `export default async function route(event) { if (event.metadata["agentX-Schedule"] === "weekly-digest") return { thread: "pass" }; }`);
	start();
	const named = await send("--thread-id", "pass", "dropped by its sender");
	const scheduled = deliverEvent(project.agent, { content: "Write the weekly digest." }, { facts: { "agentX-Schedule": "weekly-digest" } });
	await reach("passed", named, scheduled);
	assert.deepEqual([event(named).threadId, event(scheduled).threadId], ["pass", "pass"]);
	// An event after them runs, while they never do: no Pi thread of that name, and the model never saw them.
	const later = await send("--thread-id", "main", "after them");
	await reach("done", later);
	assert.ok(!existsSync(join(project.agent, "storage", "sessions", "pass")));
	assert.ok(!model.requests.flat().some((text) => /dropped by its sender|weekly digest/.test(text)), JSON.stringify(model.requests));
});

test("the router's answer puts the event on its thread, the router can import the project's packages, and an event that names a thread skips the router", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	// A package installed in the project's agentx/, which the router imports.
	const helper = join(project.agent, "..", "..", "node_modules", "route-helper");
	mkdirSync(helper);
	writeFileSync(join(helper, "package.json"), JSON.stringify({ name: "route-helper", type: "module", main: "index.js" }));
	writeFileSync(join(helper, "index.js"), 'export const helped = (thread) => thread === "helped" ? "support-2" : thread;');
	file(routerFile, `import { helped } from "route-helper";\n${testRouter.replace("return { thread: wanted };", "return { thread: helped(wanted) };")}`);
	file(".pi/knowledge/workflows/workflows.json", JSON.stringify({ w: { description: "Does nothing.", script: "w.ts" } }));
	file(".pi/knowledge/workflows/w.ts", "export default async function () {}");
	start();
	const routed = await send("route: support");
	const imported = await send("route: helped");
	// A workflow of the agent, by its thread.
	const listed = await send("route: workflow.w");
	// The router would throw, so this one did not go through it.
	const given = await send("--thread-id", "main", "route: throw");
	for (const id of [routed, imported, listed, given]) await reach("done", id);
	assert.deepEqual([routed, imported, listed, given].map((id) => event(id).threadId), ["support", "support-2", "workflow.w", "main"]);
	assert.equal(event(given).metadata["agentX-RouterError"], undefined);
});

test("a router that throws or names a missing workflow sends the event to main with agentX-RouterError, and the event keeps why", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	file(routerFile, testRouter);
	const [threw, missing, bad] = [await send("route: throw"), await send("route: workflow.nope"), await send("route: no/good")];
	start();
	for (const id of [threw, missing, bad]) await reach("done", id);
	assert.deepEqual(
		[threw, missing, bad].map((id) => [event(id).threadId, event(id).metadata["agentX-RouterError"].split(": ")[1]]),
		[
			["main", "failed"],
			["main", "unknown workflow"],
			["main", "bad answer"],
		],
	);
	// Why, in one line the model sees with the event.
	assert.equal(event(threw).metadata["agentX-RouterError"], `${routerFile}: failed: the router broke`);

	// No sender can name it, so a router failure cannot be faked.
	await assert.rejects(send("--meta", "agentX-RouterError=fake", "hello"), { message: /Invalid metadata name "agentX-RouterError"/ });
});

/** Workflows for the tests: `ok` prints, changes directory, sends an event to main, and returns what JSON cannot carry; `broken` throws; `slow` outlives its 1 s; `timed` notes when it ran, and `pair` too, two at once. */
function workflows(file, babysitterThread) {
	file(
		".pi/knowledge/workflows/workflows.json",
		JSON.stringify({
			ok: { description: "Sends a note to main.", script: "ok.ts" },
			broken: { description: "Always fails.", script: "broken.ts", ...(babysitterThread ? { babysitterThread } : {}) },
			slow: { description: "Takes too long.", script: "slow.ts", timeoutSeconds: 1 },
			timed: { description: "Notes when it ran.", script: "timed.ts" },
			pair: { description: "Notes when it ran, two at once.", script: "timed.ts", parallel: 2 },
		}),
	);
	file(
		".pi/knowledge/workflows/ok.ts",
		`export default async function (event, ctx) { console.log("params", event.content, event.metadata.month); process.chdir("/"); await ctx.service("relay", "send", { event: { content: "quiet note from ok", threadId: "quiet", isSilent: true } }); await ctx.service("relay", "send", { event: { content: "note from ok", threadId: "main" } }); const loop = {}; loop.self = loop; return loop; }`,
	);
	file(".pi/knowledge/workflows/broken.ts", `export default async function () { console.log("about to fail"); throw new Error("broken on purpose"); }`);
	file(".pi/knowledge/workflows/slow.ts", `import { setTimeout } from "node:timers/promises"; export default async function () { await setTimeout(30_000); }`);
	file(
		".pi/knowledge/workflows/timed.ts",
		`import { appendFileSync } from "node:fs"; import { setTimeout } from "node:timers/promises";
		export default async function (event) { appendFileSync("storage/workspace/timed", "start " + Date.now() + "\\n"); await setTimeout(1000); appendFileSync("storage/workspace/timed", "end " + Date.now() + "\\n"); }`,
	);
}

test("a workflow gets its event, with its content and metadata as parameters, logs its output, sends a silent event that starts no run, and is done without a report", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	workflows(file);
	const id = await send("--thread-id", "workflow.ok", "--meta", "month=january", '{"invoice": "4411"}');
	// With its parameters in metadata alone, as a schedule may give them.
	const bare = await send("--thread-id", "workflow.ok", "--meta", "month=march", "");
	start();
	await reach("done", id, bare);
	const log = (eventId) => readFileSync(join(project.agent, "storage", "workspace", "workflow-logs", "ok", `${eventId}.log`), "utf8");
	// Between agentx's own first and last lines, what the script printed.
	const stamp = "\\[agentx\\] \\w+day \\d{4}-\\d\\d-\\d\\d [\\d:]+ GMT\\S*";
	assert.match(log(id), new RegExp(`^${stamp} start: workflow ok, event ${id}\nparams \\{"invoice": "4411"\\} january\n${stamp} done after \\d+\\.\\d s\n$`));
	assert.match(log(bare), new RegExp(`^${stamp} start: workflow ok, event ${bare}\nparams  march\n${stamp} done after \\d+\\.\\d s\n$`));
	const note = await until(() => events(project.agent).find((found) => found.content === "note from ok"));
	// Delivered by the relay, as sent by the workflow from its babysitter thread, main, which the receiving thread would answer.
	assert.deepEqual(note.metadata, { "agentX-FromAgent": "main", "agentX-FromThread": "main", "agentX-FromWorkflow": "ok" });
	await reach("done", note.id);
	// Sent before the note, so it is on the queue by now, still waiting: a silent event starts no run.
	const quiet = events(project.agent).find((found) => found.content === "quiet note from ok");
	assert.deepEqual([quiet.threadId, quiet.isSilent, quiet.status], ["quiet", true, "queued"]);
	assert.equal(events(project.agent).length, 6, "no report");
});

test("a failed run is failed once and reported to main with its log, and a run past its time is killed", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	workflows(file);
	const broken = await send("--thread-id", "workflow.broken", "{}");
	const slow = await send("--thread-id", "workflow.slow", "{}");
	start();
	await reach("failed", broken);
	await reach("failed", slow);
	assert.deepEqual([event(broken).error, event(broken).attempts], ["broken on purpose", 1]);
	assert.match(event(slow).error, /^timeout: it took longer than 1 s/);
	const report = events(project.agent).find((found) => found.content.includes(`failed on event \`${broken}\``));
	assert.equal(report.threadId, "main");
	// A report waits for the thread's next run.
	assert.equal(report.doNotSteer, true);
	assert.equal(report.metadata.source, "workflow.broken");
	assert.match(report.content, new RegExp(`^Workflow \`broken\` failed on event \`${broken}\`: broken on purpose\n\nIts log: \`storage/workspace/workflow-logs/broken/${broken}\\.log\``));
	assert.match(readFileSync(join(project.agent, "storage", "workspace", "workflow-logs", "broken", `${broken}.log`), "utf8"), /start: workflow broken, [^]*about to fail\n[^]*broken on purpose[^]*\n\[agentx\] .+ failed after \d+\.\d s: broken on purpose\n$/);
	await until(() => events(project.agent).some((found) => found.content.includes(`failed on event \`${slow}\``)));
	await reach("done", report.id);
});

test("a failure report goes to the thread the workflow names, which is a thread of its own agent", async (t) => {
	const { project, send, start, reach, file } = await setup(t);
	workflows(file, "alerts");
	const broken = await send("--thread-id", "workflow.broken", "{}");
	start();
	await reach("failed", broken);
	const report = await until(() => events(project.agent).find((found) => found.content.includes(`failed on event \`${broken}\``)));
	assert.equal(report.threadId, "alerts");
});

test("the router adds an event sent again with its key once, asks no router for the copy, and keeps its folder", async (t) => {
	const { project, send, start, reach, file } = await setup(t);
	// Notes each event it is asked about, and leaves it to main.
	file(routerFile, `import { appendFileSync } from "node:fs";\nexport default async function route(event) { appendFileSync("storage/workspace/asked", event.id + "\\n"); }`);
	const first = await send("--key", "k", "1");
	start();
	await reach("done", first);
	assert.equal(await send("--key", "k", "2"), first);
	await until(() => inboxEvents(project.agent).length === 0);
	assert.deepEqual(events(project.agent).map((found) => found.content), ["1"]);
	assert.equal(readFileSync(join(project.agent, "storage", "workspace", "asked"), "utf8"), `${first}\n`);
	assert.ok(existsSync(join(project.agent, "storage", "workspace", "inbox", first, "event.json")), "the event's folder is kept");
});

test("events that one process sends in a row reach the queue in that order, also within one millisecond", async (t) => {
	const { project, start } = await setup(t);
	// Straight from this process, several in each millisecond; silent, so that no Pi starts.
	const sent = [];
	for (let n = 0; n < 20; n++) sent.push(await sendEvent(project.agent, { threadId: "main", content: String(n), isSilent: true }));
	start();
	await until(() => events(project.agent).length === sent.length);
	assert.deepEqual(events(project.agent).map((found) => found.id), sent);
});

test("an event the queue cannot hold is refused when it is sent, and one written into the inbox by hand is dropped without holding up the next", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	// As a workflow's call to the relay could pass it.
	await assert.rejects(sendEvent(project.agent, { threadId: "main", content: { text: "not text" } }), /Invalid event: its content must be text/);
	// First in the inbox, with no content.
	file("storage/workspace/inbox/badbadbadbad/event.json", JSON.stringify({ id: "badbadbadbad", sentAt: 1, event: { threadId: "main", key: "bad" }, facts: {} }));
	file("storage/workspace/inbox/.pending/000000000000001-badbadbadbad", "");
	const next = await send("--thread-id", "main", "after it");
	start();
	await reach("done", next);
	assert.equal(event("badbadbadbad"), undefined);
	// Its marker is gone, and its folder stays.
	assert.ok(!existsSync(join(project.agent, "storage", "workspace", "inbox", ".pending", "000000000000001-badbadbadbad")));
	assert.ok(existsSync(join(project.agent, "storage", "workspace", "inbox", "badbadbadbad", "event.json")));
});

test("a workflow runs one event at a time", async (t) => {
	const { project, send, start, reach, file } = await setup(t);
	workflows(file);
	const [first, second] = [await send("--thread-id", "workflow.timed", "1"), await send("--thread-id", "workflow.timed", "2")];
	start();
	for (const id of [first, second]) await reach("done", id);
	const [start1, end1, start2] = readFileSync(join(project.agent, "storage", "workspace", "timed"), "utf8").trim().split("\n").map((line) => Number(line.split(" ")[1]));
	assert.ok(end1 <= start2, "the second run started after the first ended");
	assert.ok(start1 < end1);
});

test("a workflow with parallel 2 runs two of its events at once and no more, and its runs end without a report", async (t) => {
	const { project, send, start, reach, file } = await setup(t);
	workflows(file);
	const ids = [await send("--thread-id", "workflow.pair", "1"), await send("--thread-id", "workflow.pair", "2"), await send("--thread-id", "workflow.pair", "3")];
	start();
	for (const id of ids) await reach("done", id);
	const marks = readFileSync(join(project.agent, "storage", "workspace", "timed"), "utf8").trim().split("\n").map((line) => line.split(" "));
	// The runs at once at each mark: never more than 2, and 2 at some point.
	let running = 0;
	let most = 0;
	for (const [what] of marks.sort((a, b) => Number(a[1]) - Number(b[1]) || (a[0] === "end" ? -1 : 1))) {
		running += what === "start" ? 1 : -1;
		most = Math.max(most, running);
	}
	assert.equal(most, 2);
	// No run was taken for one cut off, and none failed: main heard of none.
	assert.equal(events(project.agent).filter((found) => /failed on event/.test(found.content)).length, 0);
});

test("after the agent's process is killed during a run, the next one fails the event once and reports that the run was cut off", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	workflows(file);
	const id = await send("--thread-id", "workflow.slow", "{}");
	// The run is long enough to be cut off.
	file(".pi/knowledge/workflows/workflows.json", JSON.stringify({ slow: { description: "Takes long.", script: "slow.ts", timeoutSeconds: 60 } }));
	const first = start();
	await until(() => event(id)?.status === "in_flight");
	await first.stop();
	// As two minutes later: the dead process's lease on the workflow's thread has run out.
	onQueueFile(project.agent);
	start();
	await reach("failed", id);
	const reports = await until(() => {
		const found = events(project.agent).filter((other) => other.content.includes(`failed on event \`${id}\``));
		return found.length > 0 && found;
	});
	assert.equal(reports.length, 1);
	assert.match(reports[0].content, /cut off: the agent's process stopped during the run, so the workflow may still have been running/);
	assert.equal(event(id).attempts, 1);
});

test("told to drain, the agent's process lets a running thread finish and exits 0; one whose coordinator is gone stops", async (t) => {
	const { project, event, send, start, reach } = await setup(t);
	const id = await send("--thread-id", "main", "[sleep 2] finish me");
	const server = start();
	await until(() => event(id)?.entryId);
	assert.ok(Date.now() - Number(readFileSync(join(project.agent, "storage", "heartbeat"), "utf8")) < 15_000, "the heartbeat is fresh");
	assert.equal(await server.end(), 0);
	assert.equal(event(id).status, "done");

	// The coordinator writes control.json every few seconds: one written a minute ago means it is gone.
	const orphan = start();
	await until(() => /Running agent/.test(orphan.output()));
	writeFileSync(join(project.agent, "storage", "control.json"), JSON.stringify({ state: "run", at: Date.now() - 60_000 }));
	assert.equal(await orphan.exited, 0);
});

test("a loop that crashes ends the agent's process, which says why, and the next process takes the work up", async (t) => {
	const { project, event, send, start, reach, file } = await setup(t);
	// The inbox's markers cannot be listed while .pending is a file, so the router's loop crashes.
	file(routerFile, testRouter);
	const id = await send("route: throw");
	const markers = join(project.agent, "storage", "workspace", "inbox", ".pending");
	renameSync(markers, `${markers}-aside`);
	writeFileSync(markers, "");
	const crashed = start();
	assert.equal(await crashed.exited, 1);
	assert.match(crashed.output(), /router: the loop crashed/);
	// The coordinator starts the agent's process again.
	rmSync(markers);
	renameSync(`${markers}-aside`, markers);
	start();
	await reach("done", id);
	assert.equal(event(id).threadId, "main");
});
