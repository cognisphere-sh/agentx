// Tests of the agent's browser: its processes run the agent-browser agentx pins, on the one profile in the agent's storage. None of them starts Chrome.

import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startFakeModel } from "./fake-model.mjs";
import { createAgent, work } from "./project.mjs";

let model;
before(async () => {
	model = await startFakeModel();
});
after(() => model.close());

test("the model's bash runs the pinned agent-browser on the agent's profile", async () => {
	const project = createAgent(model.port);
	const out = join(project.agent, "storage", "workspace", "out.txt");
	// The guide is the pinned agent-browser's own, so it matches its version.
	assert.equal((await work(project, `[bash (echo $AGENT_BROWSER_SESSION $AGENT_BROWSER_PROFILE; agent-browser skills get core) > ${out}]`)).status, "done");
	const [first, ...guide] = readFileSync(out, "utf8").split("\n");
	assert.equal(first, `default ${join(realpathSync(project.agent), "storage", "workspace", "browser", "profile")}`);
	assert.match(guide.join("\n"), /^---\nname: core\n/);
});
