// End-to-end tests of the memory extension: real Pi sessions under the agent's process, on two threads, and the fake model, which can call any tool.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { Queue } from "../dist/agent-runtime/events/queue.js";
import { startFakeModel } from "./fake-model.mjs";
import { agentx, alive, asAgent, editSettings, episodeOf, holder, person, scratch, send, sessions, text, until } from "./project.mjs";

let model;
before(async () => {
	model = await startFakeModel();
});
after(() => model.close());

// The entries of a thread's one session.
const entriesOf = (project, thread) => sessions(project).find((session) => session.thread === thread)?.entries ?? [];
const lastResult = (project, thread) => text(entriesOf(project, thread).findLast((entry) => entry.type === "message" && entry.message.role === "toolResult"));
const custom = (project, thread, customType) => entriesOf(project, thread).filter((entry) => entry.type === "custom_message" && entry.customType === customType);
// Waits until no Pi process holds the thread: what it wrote is in its session file only.
const ended = (project, thread) => until(() => !alive(holder(project.agent, thread)));
// The agent's memory index, read as it is on disk; closed when the test ends. It waits for agentx's writes, as agentx's own connections do.
function indexOf(t, project) {
	const db = new DatabaseSync(join(project.agent, "storage", "memory", "index.db"), { readOnly: true, timeout: 5000 });
	t.after(() => db.close());
	return db;
}

/** A fresh project (see `scratch`) with the agent's process started as `server`, and `run(thread, content)`, which queues an event and resolves to the id of its
 * episode, once that episode's end message is written. */
function setup(t, settings = {}) {
	const base = scratch(t, model.port);
	editSettings(base.project.agent, (current) => ({ ...current, ...settings, agentx: { ...current.agentx, ...settings.agentx } }));
	const queue = new Queue(base.project.agent);
	t.after(() => queue.close());
	const server = base.start();
	const run = async (thread, content) => {
		const id = queue.enqueue({ threadId: thread, content });
		await base.reach("done", id);
		let episode;
		await until(() => (episode = episodeOf(base.project, base.event(id).entryId)));
		return episode;
	};
	return { ...base, server, run };
}

test("episode_search finds the episodes of every thread by keyword, best first, without the one in progress; episode_read gives one back with those around it, without its end message and fold nudges", async (t) => {
	const { project, run } = setup(t, { agentx: { memory: { compaction: { foldNudgeEvery: 0.00001 } } } });
	const other = await run("other", "[bash echo zebra-crossing]");
	await ended(project, "other");
	const first = await run("main", "the first task, on giraffes");
	const search = await run("main", '[tool episode_search {"query":"zebra crossings giraffe"}]');
	const found = lastResult(project, "main");
	assert.match(found, /^2 episodes found, best first\./);
	assert.deepEqual(
		[...found.matchAll(/^## Episode (\S+)\n\nThread `(\S+)`, from .+ to .+\.$/gm)].map((match) => [match[1], match[2]]),
		[
			[other, "other"],
			[first, "main"],
		],
	);
	assert.match(found, /\*\*zebra\*\*-\*\*crossing\*\*/);

	// The episode's end brought a fold nudge, which the agent answered without folding.
	await until(() => custom(project, "main", "agentx-fold-nudge").length === 1 && entriesOf(project, "main").at(-1).type === "context_edit");
	await run("main", `[tool episode_read ${JSON.stringify({ episode: search, before: 1 })}]`);
	const read = lastResult(project, "main");
	assert.match(read, new RegExp(`^## Episode ${first}\\n\\nThread \`main\`, from .+\\.\\n\\n<agentX-metadata id="[\\w-]+" n="[\\w-]+">\\n[^]*\\nthe first task, on giraffes\\n\\n### You\\n\\nreply \\d+\\n\\n## Episode ${search}\\n\\n`));
	assert.match(read, /\n### Tool call: episode_search\n\n```json\n\{\n {2}"query": "zebra crossings giraffe"\n\}\n```\n\n### Result\n\n````\n2 episodes found/);
	assert.match(read, /\n### You\n\nreply \d+$/);
	assert.ok(!/ended\.|Fold the earlier episodes/.test(read), read);

	// Only one thread's episodes.
	const only = async (thread) => {
		await run("main", `[tool episode_search ${JSON.stringify({ query: "zebra giraffes", thread })}]`);
		return [...lastResult(project, "main").matchAll(/^## Episode (\S+)$/gm)].map((match) => match[1]);
	};
	assert.deepEqual(await only("other"), [other]);
	assert.deepEqual(await only("nowhere"), []);
	assert.equal(lastResult(project, "main"), "No episode found.");
});

test("the index is storage/memory/index.db; each session indexes its own file only, so a deleted index gets a thread's episodes back when a run of the thread settles", async (t) => {
	const { project, run } = setup(t);
	const other = await run("other", "[bash echo zebra-crossing]");
	const index = join(project.agent, "storage", "memory");
	assert.ok(existsSync(join(index, "index.db")));
	await ended(project, "other");
	rmSync(index, { recursive: true });
	await run("main", `[tool episode_read ${JSON.stringify({ episode: other })}]`);
	assert.equal(lastResult(project, "main"), `There is no episode ${other}.`);
	await run("other", "the giraffe task");
	await ended(project, "other");
	await run("main", `[tool episode_read ${JSON.stringify({ episode: other })}]`);
	assert.match(lastResult(project, "main"), new RegExp(`^## Episode ${other}\\n\\nThread \`other\`[^]*\\n### Tool call: bash\\n[^]*\\nzebra-crossing\\n`));
});

test("a run's episode is in the index once the run settles, with no search, its whole text in one row; indexed again, it takes the place of what the index held of it", async (t) => {
	const { project, run } = setup(t);
	// Three turns: a call with about 2,400 characters of result, one with 5,400, and the reply.
	model.answerWhen("giraffe giraffe", "[bash printf 'zebra%.0s ' $(seq 900)]");
	const episode = await run("other", "[bash printf 'giraffe%.0s ' $(seq 300)]");
	await ended(project, "other");
	const index = indexOf(t, project);
	// Every text with its episode, oldest first; a text without an episode would show with no id.
	const texts = () => index.prepare("SELECT id, thread, text FROM episodes_text LEFT JOIN episodes ON episodes.rowid = episodes_text.rowid ORDER BY started_at").all();
	const whole = /giraffe \n```\n\n### Tool call: bash\n[^]*zebra \n```\n\n### You\n\nreply \d+$/;
	assert.deepEqual(
		texts().map((row) => [row.id, row.thread]),
		[[episode, "other"]],
	);
	assert.match(texts()[0].text, whole);

	// The index forgets how far it read the session file, so the thread's next run indexes the file from its start, and with it the episode that the
	// index holds, here under values that are not its own.
	const writer = new DatabaseSync(join(project.agent, "storage", "memory", "index.db"), { timeout: 5000 });
	writer.exec("DELETE FROM sessions; UPDATE episodes SET thread = 'stale'; UPDATE episodes_text SET text = 'stale okapi'");
	writer.close();
	const next = await run("other", "the next task");
	await ended(project, "other");
	assert.deepEqual(
		texts().map((row) => [row.id, row.thread]),
		[
			[episode, "other"],
			[next, "other"],
		],
	);
	assert.match(texts()[0].text, whole);
	assert.equal(index.prepare("SELECT count(*) AS n FROM episodes").get().n, 2);
	await run("main", '[tool episode_search {"query":"zebra okapi"}]');
	assert.match(lastResult(project, "main"), new RegExp(`^1 episode found, best first\\.\\n\\n## Episode ${episode}\\n`));
});

test("episode_read gives a long answer in pages and says which is the last, and refuses a page past it and a count below 0", async (t) => {
	// No fold nudges: a share this large is never reached.
	const { project, run } = setup(t, { agentx: { memory: { compaction: { foldNudgeEvery: 1000 } } } });
	await run("other", "the giraffe task");
	// About 42,000 characters: two pages.
	const long = await run("other", "[bash printf 'zebra%.0s ' $(seq 7000)]");
	await ended(project, "other");
	const read = async (args) => {
		await run("main", `[tool episode_read ${JSON.stringify({ episode: long, ...args })}]`);
		return lastResult(project, "main");
	};
	// SQLite would take a LIMIT of -1 for none, and give every episode before it.
	assert.match(await read({ before: -1 }), /before: expected >= 0/);
	assert.match(await read({ after: -1 }), /after: expected >= 0/);
	assert.match(await read({}), /\n\n\[Page 1 of 2\. Call episode_read with page 2 for more\.\]$/);
	assert.match(await read({ page: 2 }), /\n\n\[Page 2 of 2, the last\.\]$/);
	assert.equal(await read({ page: 3 }), "There is no page 3: the answer has 2 pages.");
});

test("episode_search gives the 10 best episodes at most", async (t) => {
	const { project, run } = setup(t, { agentx: { memory: { compaction: { foldNudgeEvery: 1000 } } } });
	for (let n = 0; n < 11; n++) await run("other", `zebra job ${n}`);
	await ended(project, "other");
	await run("main", '[tool episode_search {"query":"zebra"}]');
	assert.equal(lastResult(project, "main").match(/^## Episode /gm).length, 10);
});

test("an index that cannot be updated is reported, and the run goes on", async (t) => {
	const { project, server, run } = setup(t);
	// A folder where the index's file goes: SQLite cannot open it.
	mkdirSync(join(project.agent, "storage", "memory", "index.db"), { recursive: true });
	await run("main", "the giraffe task");
	// Pi reports the handler's throw, and the agent's process logs it.
	await until(() => /^main: agent_settled in .*\/memory\/index\.[jt]s: /m.test(server.output()));
});

test("agentx remove-thread deletes a thread's sessions and its episodes in the index; only a person runs it, and not while the thread runs", async (t) => {
	const { project, run } = setup(t);
	const other = await run("other", "[bash echo zebra-crossing]");
	const kept = await run("main", "the giraffe task");
	await ended(project, "other");
	assert.match((await person(asAgent(project), ["remove-thread", "other", "--yes"])).stderr, /^agentx is for people/);
	assert.match((await person(project, ["remove-thread", "nowhere", "--yes"])).stderr, /^Agent "main" has no thread "nowhere"\./);
	await send(project, "--thread-id", "busy", "[sleep 5]");
	await until(() => alive(holder(project.agent, "busy")));
	assert.match((await person(project, ["remove-thread", "busy", "--yes"])).stderr, /^Thread "busy" is running\./);

	const removed = await person(project, ["remove-thread", "other", "--yes"]);
	assert.equal(removed.status, 0, removed.stderr);
	assert.ok(!existsSync(join(project.agent, "storage", "sessions", "other")));
	// Only `other` left: `busy` may have indexed its own file meanwhile.
	const index = indexOf(t, project);
	assert.equal(index.prepare("SELECT count(*) AS n FROM episodes WHERE thread = 'other' OR id = ?").get(other).n, 0);
	// Its text went with it: no word of it is found, and no text is left without its episode.
	assert.equal(index.prepare("SELECT count(*) AS n FROM episodes_text WHERE episodes_text MATCH 'zebra'").get().n, 0);
	assert.equal(index.prepare("SELECT count(*) AS n FROM episodes_text WHERE rowid NOT IN (SELECT rowid FROM episodes)").get().n, 0);
	assert.equal(index.prepare("SELECT count(*) AS n FROM sessions WHERE path LIKE 'other/%'").get().n, 0);
	assert.equal(index.prepare("SELECT thread FROM episodes WHERE id = ?").get(kept).thread, "main");
	assert.equal(index.prepare("SELECT count(*) AS n FROM episodes_text WHERE rowid = (SELECT rowid FROM episodes WHERE id = ?)").get(kept).n, 1);
	await run("main", `[tool episode_read ${JSON.stringify({ episode: other })}]`);
	assert.equal(lastResult(project, "main"), `There is no episode ${other}.`);
});
