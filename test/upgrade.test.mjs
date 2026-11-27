// Tests of agentx upgrade-project and agentx upgrade-agent: they add what the templates have and the project or agent lacks, move the agent's Pi packages
// to the template's versions and an earlier agent's Composio settings to agentx.json, change nothing else, and do nothing the second time. The registry is never reached: no network in tests.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cli, createAgent, editSettings, projectRoot } from "./project.mjs";

const checkout = fileURLToPath(new URL("..", import.meta.url));
const template = (path) => readFileSync(join(checkout, "templates", path), "utf8");
const settingsOf = (dir) => JSON.parse(readFileSync(join(dir, ".pi", "settings.json"), "utf8"));
/** Runs `agentx <args>` in `cwd` to the end. */
const run = (cwd, env, ...args) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });

test("upgrade-project adds what the templates have and the project and its agents lack, bumps the agents' Pi packages, keeps every value, and is done once", () => {
	// No model is asked.
	const project = createAgent(1);
	const root = projectRoot(project);
	const agentX = join(root, "agentx");
	// A checkout linked in, as when developing agentx, is not looked up in the registry.
	const packageFile = join(agentX, "package.json");
	writeFileSync(packageFile, JSON.stringify({ ...JSON.parse(readFileSync(packageFile, "utf8")), dependencies: { "@cognisphere-sh/agentx": `link:${checkout}` } }));
	// An agent made by an older agentx, and changed by its developer.
	const { agentx: defaults, packages } = JSON.parse(template("agent/.pi/settings.json"));
	editSettings(project.agent, ({ agentx: { memory, ...agentx }, ...settings }) => ({
		...settings,
		packages: ["npm:pi-web-access@0.1.0", "npm:@someone/pi-tools@1.0.0"],
		// Its Composio user id and policy, where an older agentx kept them.
		agentx: { ...agentx, systemPrompt: [], runner: { maxThreads: 8 }, composio: { userId: "main@old-name", session: { toolkits: { enable: ["gmail"] } } } },
	}));
	rmSync(join(project.agent, ".env"));
	// The secret of Composio's webhook, which an earlier agentx read from agentx/.env.
	writeFileSync(join(agentX, ".env"), "AGENTX_API_TOKEN=the-token\n\n# Composio's webhook: the signing secret of the Composio project's webhook subscription.\nCOMPOSIO_WEBHOOK_SECRET=old-secret\n");
	// An agentx.json of an older agentx: its secrets by their variables' names alone, and no Composio or API token.
	const shop = { baseUrl: "https://shop.example.com", auth: { type: "bearer", secret: "API_SECRET_SHOP" }, agents: { main: { paths: ["x"] } } };
	const services = { composio: { webhookSecret: "$COMPOSIO_WEBHOOK_SECRET" }, telegram: { agents: { main: { chats: [1] } } }, api: { shop } };
	writeFileSync(join(agentX, "agentx.json"), JSON.stringify({ agents: { main: { description: "" } }, services, publicUrl: "https://agents.example.com" }));
	const oldGitignore = template("project/gitignore").replace("agentx/agents/*/.env\n", "");
	writeFileSync(join(root, ".gitignore"), oldGitignore);

	const first = run(root, project.env, "upgrade-project");
	assert.equal(first.status, 0, first.stderr);
	assert.match(first.stdout, /^agentx is pinned as link:/);
	assert.match(first.stdout, /^\.gitignore: added agentx\/agents\/\*\/\.env$/m);
	assert.match(first.stdout, /^agentx\/agents\/main\/\.pi\/settings\.json: npm:pi-web-access@0\.1\.0 -> npm:pi-web-access@/m);
	assert.match(first.stdout, /^agentx\/agentx\.json: named the variable of services\.telegram\.agents\.main\.botToken with "\$"$/m);
	assert.match(first.stdout, /^agentx\/agents\/main\/\.pi\/settings\.json: moved agentx\.composio to services\.composio\.agents\.main in agentx\.json$/m);
	assert.match(first.stdout, /^agentx\/agentx\.json: removed services\.composio\.webhookSecret: the Composio service takes the webhook's secret from Composio$/m);
	assert.match(first.stdout, /^agentx\/\.env: removed COMPOSIO_WEBHOOK_SECRET$/m);

	const config = JSON.parse(readFileSync(join(agentX, "agentx.json"), "utf8"));
	assert.deepEqual(config.services.telegram.agents.main, { chats: [1], botToken: "$TELEGRAM_BOT_TOKEN_MAIN" });
	assert.equal(config.services.api.shop.auth.secret, "$API_SECRET_SHOP");
	// The user id as it was, so the agent keeps its connected accounts.
	const composio = { ...JSON.parse(template("project/agentx/agentx.json")).services.composio, agents: { main: { userId: "main@old-name", session: { toolkits: { enable: ["gmail"] } }, triggers: false } } };
	assert.deepEqual(config.services.composio, composio);
	assert.equal(config.apiToken, "$AGENTX_API_TOKEN");
	assert.equal(config.publicUrl, "https://agents.example.com");

	const settings = settingsOf(project.agent);
	assert.deepEqual(settings.agentx.memory, defaults.memory);
	assert.deepEqual(settings.agentx.runner, { ...defaults.runner, maxThreads: 8 });
	assert.deepEqual(settings.agentx.systemPrompt, []);
	assert.equal(settings.agentx.composio, undefined);
	assert.equal(settings.defaultModel, "fake-model");
	// Only the versions of the packages it uses: a package the template adds and the agent left out stays out.
	assert.deepEqual(settings.packages, [packages.find((source) => source.startsWith("npm:pi-web-access@")), "npm:@someone/pi-tools@1.0.0"]);
	assert.equal(readFileSync(join(project.agent, ".env"), "utf8"), template("agent/env"));
	const env = readFileSync(join(agentX, ".env"), "utf8");
	assert.match(env, /^AGENTX_API_TOKEN=the-token\n\n# Deployment: the project's address from outside/);
	assert.ok(!env.includes("COMPOSIO_WEBHOOK_SECRET"));
	for (const name of ["AGENTX_PUBLIC_URL", "COMPOSIO_API_KEY", "TELEGRAM_BOT_TOKEN_MAIN", "API_SECRET_SHOP"]) assert.equal(env.split(`# ${name}=`).length, 2, name);
	assert.match(env, /\n# The value of services\.api\.shop\.auth\.secret in agentx\.json\.\n# API_SECRET_SHOP=\n/);
	assert.ok(!env.includes("# AGENTX_API_TOKEN="));
	assert.equal(readFileSync(join(root, ".gitignore"), "utf8"), `${oldGitignore}agentx/agents/*/.env\n`);

	const files = () => [join(project.agent, ".pi", "settings.json"), join(project.agent, ".env"), join(agentX, ".env"), join(root, ".gitignore"), join(agentX, "agentx.json")].map((file) => readFileSync(file, "utf8"));
	const before = files();
	const second = run(root, project.env, "upgrade-project");
	assert.equal(second.status, 0, second.stderr);
	assert.match(second.stdout, /^Nothing to add: the files are up to date\.$/m);
	assert.deepEqual(files(), before);
});

test("upgrade-project looks a version up in the registry, and installs the latest, which brings the files up to its own templates", () => {
	const project = createAgent(1);
	const root = projectRoot(project);
	const offline = run(root, { ...project.env, PATH: "" }, "upgrade-project");
	assert.equal(offline.status, 1);
	assert.match(offline.stderr, /^pnpm view @cognisphere-sh\/agentx@latest version failed in .*agentx: .*ENOENT/);

	// A stand-in pnpm: the registry's latest is 9.9.9, and adding it pins it, as pnpm add does. The project's agentx stays this checkout, linked in.
	const bin = mkdtempSync(join(tmpdir(), "agentx-pnpm-"));
	const log = join(bin, "calls");
	writeFileSync(
		join(bin, "pnpm"),
		`#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
if (args[0] === "view") console.log("9.9.9");
if (args[0] === "add") {
	const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
	pkg.dependencies["@cognisphere-sh/agentx"] = "9.9.9";
	fs.writeFileSync("package.json", JSON.stringify(pkg));
}
`,
	);
	chmodSync(join(bin, "pnpm"), 0o755);
	// An env file from before the template named the Composio project's key.
	const envFile = join(root, "agentx", ".env");
	writeFileSync(envFile, readFileSync(envFile, "utf8").replace(/\n# Composio: the Composio project's API key.*\n.*\n# COMPOSIO_API_KEY=\n/, ""));

	const result = run(root, { ...project.env, PATH: `${bin}${delimiter}${project.env.PATH}` }, "upgrade-project");
	assert.equal(result.status, 0, result.stderr);
	const { version } = JSON.parse(readFileSync(join(checkout, "package.json"), "utf8"));
	// Each copy prints its own lines.
	assert.deepEqual(result.stdout.trimEnd().split("\n").sort(), [`Upgrading agentx ${version} to 9.9.9.`, "agentx 9.9.9 is the latest.", "agentx/.env: added COMPOSIO_API_KEY"].sort());
	// The second copy looked the latest up again, and installed nothing.
	assert.equal(readFileSync(log, "utf8"), "view @cognisphere-sh/agentx@latest version\nadd --save-exact @cognisphere-sh/agentx@9.9.9\nview @cognisphere-sh/agentx@latest version\n");
	assert.equal(JSON.parse(readFileSync(join(root, "agentx", "package.json"), "utf8")).dependencies["@cognisphere-sh/agentx"], "9.9.9");
});

test("upgrade-agent upgrades one agent, named from the project's root, agentx/ or agentx/agents/", () => {
	const project = createAgent(1);
	const agents = join(projectRoot(project), "agentx", "agents");
	editSettings(project.agent, ({ agentx: { timezone, ...agentx }, ...settings }) => ({ ...settings, agentx }));

	const result = run(agents, project.env, "upgrade-agent", "main");
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout, "main/.pi/settings.json: added agentx.timezone\n");
	assert.equal(settingsOf(project.agent).agentx.timezone, null);

	const missing = run(agents, project.env, "upgrade-agent", "nobody");
	assert.equal(missing.status, 1);
	assert.match(missing.stderr, /^The project has no agent "nobody"/);
});
