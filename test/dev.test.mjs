// Tests of `agentx dev`, which runs a project on a laptop, and of what it settles first: model logins and the API token. A fake
// ngrok on the PATH and a stand-in `next` in the project's web/ take the places of the real ones.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { modelProvider } from "../dist/cli/model-login.js";
import { addAgent, alive, background, createAgent, editConfig, editSettings, freePort, projectRoot, stub, until } from "./project.mjs";

test("an agent's model provider is its defaultProvider, else the project's; a settings file that is not JSON names none", () => {
	const agentX = mkdtempSync(join(tmpdir(), "agentx-provider-"));
	const agent = join(agentX, "agents", "main");
	mkdirSync(join(agent, ".pi"), { recursive: true });
	mkdirSync(join(agentX, ".pi"));
	writeFileSync(join(agentX, ".pi", "settings.json"), JSON.stringify({ defaultProvider: "anthropic" }));
	assert.equal(modelProvider(agent), "anthropic");
	writeFileSync(join(agent, ".pi", "settings.json"), JSON.stringify({ defaultProvider: "openai" }));
	assert.equal(modelProvider(agent), "openai");
	writeFileSync(join(agent, ".pi", "settings.json"), "{ not json");
	assert.equal(modelProvider(agent), "anthropic");
});

// The body of a stand-in that writes its pid to `pidFile`, prints `lines`, and stays until it is stopped.
const staying = (pidFile, lines) => `echo $$ > "${pidFile}"\n${lines.map((line) => `echo '${line}'`).join("\n")}\ntrap 'exit 0' INT TERM\nwhile :; do sleep 1; done`;

// A folder on the PATH with a stand-in `ngrok`, which writes its arguments to ngrok.args and its pid to ngrok.pid, and logs `log` as the real one
// does with --log=stdout, then stays.
function fakeNgrok(log) {
	const bin = mkdtempSync(join(tmpdir(), "agentx-bin-"));
	stub(join(bin, "ngrok"), `echo "$@" > "${join(bin, "ngrok.args")}"\n${staying(join(bin, "ngrok.pid"), log)}`);
	return bin;
}

// The project's web/ with a stand-in `next`, which writes its arguments to next.args and two variables to next.env, says it ran as next dev and writes its pid to
// next.pid, then stays.
function fakeNext(root) {
	const bin = join(root, "web", "node_modules", ".bin");
	mkdirSync(bin, { recursive: true });
	stub(join(bin, "next"), `echo "$@" > "${join(root, "next.args")}"\necho "$AGENTX_DATABASE_URL|$AGENTS_PORT" > "${join(root, "next.env")}"\n${staying(join(root, "next.pid"), ["next dev"])}`);
}

test("agentx dev opens a tunnel to its proxy, which sends /agentx/* to the agents and the rest to the web app, makes the API token, runs the project's check, the agents and next dev on the ports in agentx.json, with the database's URL alone of agentx/.env, and Ctrl-C stops them all", async (t) => {
	const project = createAgent(9);
	const root = projectRoot(project);
	// b names no provider, so any login of the project serves it: here the fake provider's key.
	editSettings(addAgent(project, "b"), ({ defaultProvider, defaultModel, ...settings }) => settings);
	const [agents, web] = [await freePort(), await freePort()];
	editConfig(project, (config) => ({ ...config, ports: { agents: "$AGENTS_PORT", web } }));
	const database = "postgres://postgres:pw@127.0.0.1:5432/app";
	writeFileSync(join(root, "agentx", ".env"), `AGENTS_PORT=${agents}\nAGENTX_DATABASE_URL=${database}\n`);
	mkdirSync(join(root, "deploy"), { recursive: true });
	writeFileSync(join(root, "deploy", "check.sh"), 'echo "check ran in $PWD"');
	fakeNext(root);
	const bin = fakeNgrok([`t=now lvl=info msg="started tunnel" obj=tunnels name=command_line addr=http://localhost:${agents} url=https://dev-tunnel.ngrok.app`]);

	const dev = background(root, { ...project.env, PATH: `${bin}${delimiter}${project.env.PATH}` }, ["dev"]);
	t.after(() => alive(dev.child.pid) && process.kill(-dev.child.pid, "SIGKILL"));
	await until(() => dev.output().includes("next dev"), 30_000);
	const output = dev.output();
	assert.match(output, new RegExp(`Tunnel: https://dev-tunnel\\.ngrok\\.app, the web app, and https://dev-tunnel\\.ngrok\\.app/agentx -> http://127\\.0\\.0\\.1:${agents}\\.`));
	assert.match(output, /Made AGENTX_API_TOKEN/);
	assert.match(readFileSync(join(root, "agentx", ".env"), "utf8"), /^AGENTX_API_TOKEN=[0-9a-f]{64}$/m);
	// A missing value is logged by the coordinator, and asked of nobody.
	assert.match(output, /services\.composio\.apiKey in agentx\.json has no value: COMPOSIO_API_KEY is not set/);
	// But not backup's, which only agentx server reads.
	assert.doesNotMatch(output, /backup\.url in agentx\.json has no value/);
	assert.doesNotMatch(output, /agents\/(main|b)\/\.env/);
	assert.doesNotMatch(output, /has no \w+ login/);
	assert.match(output, new RegExp(`check ran in .*${root.split("/").pop()}$`, "m"));
	assert.match(output, /agents\.b\.services\.telegram\.botToken in agentx\.json has no value: TELEGRAM_BOT_TOKEN_B is not set/);
	assert.match(output, new RegExp(`Agents b, main on http://127\\.0\\.0\\.1:${agents} with services relay, scheduler, composio, telegram, webhooks, api, db, pages\\.`));
	assert.equal((await fetch(`http://127.0.0.1:${agents}/health`)).status, 200);
	const [, proxy] = /^http (\d+) --log=stdout\n$/.exec(readFileSync(join(bin, "ngrok.args"), "utf8")) ?? [];
	assert.ok(proxy !== undefined && Number(proxy) !== agents && Number(proxy) !== web, proxy);
	assert.equal((await fetch(`http://127.0.0.1:${proxy}/agentx/health`)).status, 200);
	// The stand-in next serves nothing, so the web app's side answers as Caddy does then.
	assert.equal((await fetch(`http://127.0.0.1:${proxy}/health`)).status, 502);
	assert.equal(readFileSync(join(root, "next.args"), "utf8"), `dev --port ${web} --hostname 127.0.0.1\n`);
	assert.equal(readFileSync(join(root, "next.env"), "utf8"), `${database}|\n`);

	// As a terminal's Ctrl-C does: the whole group.
	process.kill(-dev.child.pid, "SIGINT");
	assert.equal(await dev.exited, 0);
	await until(() => !alive(Number(readFileSync(join(bin, "ngrok.pid"), "utf8"))) && !alive(Number(readFileSync(join(root, "next.pid"), "utf8"))));
});

test("agentx dev stops before anything starts when an agent has no model login and no terminal to log in from, and the tunnel ends with it", async (t) => {
	const project = createAgent(9);
	const root = projectRoot(project);
	editSettings(project.agent, (settings) => ({ ...settings, defaultProvider: "openai" }));
	mkdirSync(join(root, "deploy"), { recursive: true });
	writeFileSync(join(root, "deploy", "check.sh"), 'echo "check ran"');
	const bin = fakeNgrok(['t=now lvl=info msg="started tunnel" obj=tunnels name=command_line addr=http://localhost:3100 url=https://dev-tunnel.ngrok.app']);

	const dev = background(root, { ...project.env, PATH: `${bin}${delimiter}${project.env.PATH}` }, ["dev"]);
	t.after(() => alive(dev.child.pid) && process.kill(-dev.child.pid, "SIGKILL"));
	assert.equal(await dev.exited, 1);
	assert.match(dev.output(), /Agent "main" has no openai login, so it cannot think\. Log in with agentx login openai\. Stopped: nothing was started\./);
	assert.doesNotMatch(dev.output(), /check ran|Agents main on/);
	await until(() => !alive(Number(readFileSync(join(bin, "ngrok.pid"), "utf8"))));
});

test("agentx dev stops before anything starts when an agent names no provider and the project has no login at all", async (t) => {
	const project = createAgent(9);
	const root = projectRoot(project);
	editSettings(project.agent, ({ defaultProvider, defaultModel, ...settings }) => settings);
	// The fake provider's key is a login too.
	rmSync(join(root, "agentx", ".pi", "models.json"));
	const bin = fakeNgrok(['t=now lvl=info msg="started tunnel" obj=tunnels name=command_line addr=http://localhost:3100 url=https://dev-tunnel.ngrok.app']);

	const dev = background(root, { ...project.env, PATH: `${bin}${delimiter}${project.env.PATH}` }, ["dev"]);
	t.after(() => alive(dev.child.pid) && process.kill(-dev.child.pid, "SIGKILL"));
	assert.equal(await dev.exited, 1);
	// The login it names is the one a new agent starts with.
	assert.match(dev.output(), /Agent "main" has no model login, so it cannot think\. Log in with agentx login openai\. Stopped: nothing was started\./);
	assert.doesNotMatch(dev.output(), /Agents main on/);
});

test("agentx dev goes on without a tunnel when ngrok stops, and a failing deploy/check.sh stops it before anything starts", async (t) => {
	const project = createAgent(9);
	const root = projectRoot(project);
	mkdirSync(join(root, "deploy"), { recursive: true });
	writeFileSync(join(root, "deploy", "check.sh"), 'echo "MY_KEY is missing" >&2; exit 3');
	const bin = mkdtempSync(join(tmpdir(), "agentx-bin-"));
	stub(join(bin, "ngrok"), `echo 't=now lvl=eror msg="failed to start tunnel" err="authentication failed"'\nexit 1`);

	const dev = background(root, { ...project.env, PATH: `${bin}${delimiter}${project.env.PATH}` }, ["dev"]);
	t.after(() => alive(dev.child.pid) && process.kill(-dev.child.pid, "SIGKILL"));
	assert.equal(await dev.exited, 1);
	assert.match(dev.output(), /No tunnel, so outside services cannot reach the agents.*ngrok stopped:\n.*authentication failed/s);
	assert.match(dev.output(), /MY_KEY is missing\ndeploy\/check\.sh failed with status 3\./);
	assert.doesNotMatch(dev.output(), /Agents main on/);
});
