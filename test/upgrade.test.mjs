// Tests of agentx upgrade-project: it adds what the templates have and the project or an agent lacks, moves the agents' Pi packages
// to the template's versions, changes nothing else, and does nothing the second time. The registry is never reached: no network in tests.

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
	editSettings(project.agent, ({ agentx, ...settings }) => ({
		...settings,
		packages: ["npm:pi-web-access@0.1.0", "npm:@someone/pi-tools@1.0.0"],
		agentx: { ...agentx, memory: { compaction: { foldNudgeEvery: 0.5, own: true } } },
	}));
	writeFileSync(join(agentX, ".env"), "AGENTX_API_TOKEN=the-token\n");
	// A project from before .env.example.
	rmSync(join(agentX, ".env.example"));
	// An agentx.json of an older agentx: no Composio, API token or database.
	const shop = { baseUrl: "https://shop.example.com", auth: { type: "bearer", secret: "$API_SECRET_SHOP" } };
	const services = { telegram: {}, proxy: { shop } };
	const main = { description: "", services: { telegram: { botToken: "$TELEGRAM_BOT_TOKEN_MAIN", chats: [1] }, proxy: { shop: { paths: ["x"] } } } };
	// And a backup of 0.1.4, whose key is a variable the env template does not have.
	const backup = { url: "$AGENTX_BACKUP_URL", accessKey: "$AGENTX_BACKUP_ACCESS_KEY" };
	writeFileSync(join(agentX, "agentx.json"), JSON.stringify({ agents: { main }, services, publicUrl: "https://agents.example.com", backup }));
	const oldGitignore = template("project/gitignore").replace("agentx/agents/*/.pi/git/\n", "");
	writeFileSync(join(root, ".gitignore"), oldGitignore);
	// A project from before the pnpm-workspace.yaml files.
	const workspaceFiles = ["pnpm-workspace.yaml", "web/pnpm-workspace.yaml"];
	for (const file of workspaceFiles) rmSync(join(root, file));

	const first = run(root, project.env, "upgrade-project");
	assert.equal(first.status, 0, first.stderr);
	assert.match(first.stdout, /^agentx is pinned as link:/);
	assert.match(first.stdout, /^\.gitignore: added agentx\/agents\/\*\/\.pi\/git\/$/m);
	assert.match(first.stdout, /^agentx\/agents\/main\/\.pi\/settings\.json: npm:pi-web-access@0\.1\.0 -> npm:pi-web-access@/m);

	const config = JSON.parse(readFileSync(join(agentX, "agentx.json"), "utf8"));
	assert.deepEqual([config.agents.main, config.services.telegram], [main, services.telegram]);
	assert.deepEqual(config.services.composio, JSON.parse(template("project/agentx/agentx.json")).services.composio);
	assert.deepEqual([config.services.db, config.services.pages], [{}, {}]);
	// The web app's API joins the project's own.
	assert.deepEqual(config.services.proxy, { shop, web: {} });
	assert.equal(config.apiToken, "$AGENTX_API_TOKEN");
	assert.equal(config.database, "$AGENTX_DATABASE_URL");
	assert.equal(config.publicUrl, "https://agents.example.com");

	const settings = settingsOf(project.agent);
	// A setting inside a block the agent has is added, and its own value kept.
	assert.deepEqual(settings.agentx.memory, { compaction: { ...defaults.memory.compaction, foldNudgeEvery: 0.5, own: true } });
	assert.equal(settings.defaultModel, "fake-model");
	// Only the versions of the packages it uses: a package the template adds and the agent left out stays out.
	assert.deepEqual(settings.packages, [packages.find((source) => source.startsWith("npm:pi-web-access@")), "npm:@someone/pi-tools@1.0.0"]);
	const env = readFileSync(join(agentX, ".env"), "utf8");
	assert.match(env, /^AGENTX_API_TOKEN=the-token\n\n# The web app's database: .*\n(# .*\n)*# AGENTX_DATABASE_URL=\n\n# Deployment: the project's address from outside/);
	for (const name of ["AGENTX_DATABASE_URL", "AGENTX_PUBLIC_URL", "COMPOSIO_API_KEY", "TELEGRAM_BOT_TOKEN_MAIN", "API_SECRET_SHOP"]) assert.equal(env.split(`# ${name}=`).length, 2, name);
	assert.match(env, /\n# The value of services\.proxy\.shop\.auth\.secret in agentx\.json\.\n# API_SECRET_SHOP=\n/);
	assert.match(env, /\n# The value of agents\.main\.services\.telegram\.botToken in agentx\.json\.\n# TELEGRAM_BOT_TOKEN_MAIN=\n/);
	assert.ok(!env.includes("# AGENTX_API_TOKEN="));
	// The example is made from the template, with the same lines and no value.
	const example = readFileSync(join(agentX, ".env.example"), "utf8");
	for (const name of ["AGENTX_API_TOKEN", "AGENTX_PUBLIC_URL", "COMPOSIO_API_KEY", "TELEGRAM_BOT_TOKEN_MAIN", "API_SECRET_SHOP", "AGENTX_BACKUP_ACCESS_KEY"]) assert.equal(example.split(`# ${name}=\n`).length, 2, name);
	assert.ok(!example.includes("the-token"));
	assert.match(first.stdout, /^agentx\/\.env\.example: added API_SECRET_SHOP$/m);
	assert.equal(readFileSync(join(root, ".gitignore"), "utf8"), `${oldGitignore}agentx/agents/*/.pi/git/\n`);
	for (const file of workspaceFiles) {
		assert.equal(readFileSync(join(root, file), "utf8"), template(`project/${file}`));
		assert.match(first.stdout, new RegExp(`^${file.replaceAll(".", "\\.")}: created$`, "m"));
	}

	const files = () =>
		[join(project.agent, ".pi", "settings.json"), join(agentX, ".env"), join(agentX, ".env.example"), join(root, ".gitignore"), join(agentX, "agentx.json"), ...workspaceFiles.map((file) => join(root, file))].map((file) =>
			readFileSync(file, "utf8"),
		);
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
