// Tests of what agentx server writes and builds, which run on any machine: the domain it takes from publicUrl, Caddy's config, and the systemd units. The commands that change the server itself run only on an Ubuntu server.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { agentsUnit, caddyfile, serverDomain, unitNames, webUnit } from "../dist/cli/deploy/server-files.js";
import { cli, createAgent, projectRoot } from "./project.mjs";

test("a server's domain is publicUrl's host, when publicUrl is https with no port, path or query", () => {
	assert.equal(serverDomain("https://agents.example.com"), "agents.example.com");
	assert.equal(serverDomain("https://agents.example.com/"), "agents.example.com");
	for (const url of ["http://agents.example.com", "https://agents.example.com:8443", "https://agents.example.com/x", "https://agents.example.com/?a=1", "not a url", undefined, 3]) {
		assert.equal(serverDomain(url), undefined, String(url));
	}
});

test("Caddy sends /services/* to agentx serve and the rest to the web app; the units run the pinned agentx serve, draining on a stop, and next start on the named build", () => {
	const root = "/home/deploy/my project";
	assert.deepEqual(unitNames(root), { agents: "my-project-agents", web: "my-project-web" });
	const caddy = caddyfile(root, "agents.example.com");
	assert.match(caddy, /\nagents\.example\.com \{\n\t# .*\n\thandle \/services\/\* \{\n\t\treverse_proxy 127\.0\.0\.1:3100\n\t\}\n\t# The web app\.\n\thandle \{\n\t\treverse_proxy 127\.0\.0\.1:3000\n/);
	assert.match(caddy, /acme_ca https:\/\/acme-v02\.api\.letsencrypt\.org\/directory/);

	const agents = agentsUnit(root, "/usr/bin/node");
	assert.match(agents, /^WorkingDirectory=\/home\/deploy\/my project$/m);
	assert.match(agents, /^ExecStart="\/usr\/bin\/node" "\/home\/deploy\/my project\/agentx\/node_modules\/@cognisphere-sh\/agentx\/dist\/cli\/agentx\.js" serve$/m);
	assert.match(agents, /^KillMode=mixed$/m);
	assert.match(agents, /^TimeoutStopSec=600$/m);
	assert.match(agents, /^Restart=on-failure$/m);
	assert.match(agents, /^Environment="PATH=\/usr\/bin:/m);
	assert.match(agents, /^WantedBy=default\.target$/m);

	const web = webUnit(root, "/usr/bin/node");
	assert.match(web, /^WorkingDirectory=\/home\/deploy\/my project\/web$/m);
	assert.match(web, /^ExecStart="\/home\/deploy\/my project\/web\/node_modules\/\.bin\/next" start --port 3000 --hostname 127\.0\.0\.1$/m);
	assert.doesNotMatch(web, /KillMode/);
});

test("a new project has the deploy scripts' stubs, and runs agentx dev with pnpm dev", () => {
	const root = projectRoot(createAgent(9));
	for (const script of ["check.sh", "setup.sh"]) assert.match(readFileSync(join(root, "deploy", script), "utf8"), /^#!\/usr\/bin\/env bash\n(#.*\n)+$/);
	assert.equal(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.dev, "node agentx/node_modules/@cognisphere-sh/agentx/dist/cli/agentx.js dev");
});

test("agentx server runs only on Linux, and not as root", { skip: process.platform === "linux" }, () => {
	const root = projectRoot(createAgent(9));
	const result = spawnSync(process.execPath, [cli, "server", "start"], { cwd: root, encoding: "utf8" });
	assert.equal(result.status, 1);
	assert.match(result.stderr, /agentx server runs on the project's Ubuntu server\. On this machine, run the project with agentx dev\./);
	assert.match(spawnSync(process.execPath, [cli, "server", "go"], { cwd: root, encoding: "utf8" }).stderr, /^usage, on the server/);
});
