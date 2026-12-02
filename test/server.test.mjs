// Tests of what agentx server writes and builds, which run on any machine: the domain it takes from publicUrl, Caddy's config, the systemd units, and
// the backups, with restic where it is installed. The commands that change the server itself run only on an Ubuntu server.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { backUp, backups, findBackup, openRepository, restoreBackup } from "../dist/cli/deploy/backup.js";
import { agentsUnit, backupTimer, backupUnit, caddyfile, serverDomain, unitNames, webUnit } from "../dist/cli/deploy/server-files.js";
import { cli, createAgent, editConfig, projectRoot, readConfig } from "./project.mjs";

test("a server's domain is publicUrl's host, when publicUrl is https with no port, path or query", () => {
	assert.equal(serverDomain("https://agents.example.com"), "agents.example.com");
	assert.equal(serverDomain("https://agents.example.com/"), "agents.example.com");
	for (const url of ["http://agents.example.com", "https://agents.example.com:8443", "https://agents.example.com/x", "https://agents.example.com/?a=1", "not a url", undefined, 3]) {
		assert.equal(serverDomain(url), undefined, String(url));
	}
});

test("Caddy sends /services/* to agentx serve and the rest to the web app; the units run the pinned agentx serve, draining on a stop, and next start on the named build", () => {
	const root = "/home/deploy/my project";
	assert.deepEqual(unitNames(root), { agents: "my-project-agents", web: "my-project-web", backup: "my-project-backup" });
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

test("the backups' unit runs the pinned agentx server backup once, and their timer runs it every backup.everyHours, the first time at once", () => {
	const root = "/home/deploy/my project";
	const unit = backupUnit(root, "/usr/bin/node");
	assert.match(unit, /^Type=oneshot$/m);
	assert.match(unit, /^TimeoutStartSec=6h$/m);
	assert.match(unit, /^WorkingDirectory=\/home\/deploy\/my project$/m);
	assert.match(unit, /^ExecStart="\/usr\/bin\/node" "\/home\/deploy\/my project\/agentx\/node_modules\/@cognisphere-sh\/agentx\/dist\/cli\/agentx\.js" server backup$/m);
	assert.doesNotMatch(unit, /Restart=|\[Install\]/);
	const timer = backupTimer(root, 6);
	assert.match(timer, /^OnStartupSec=15min$/m);
	assert.match(timer, /^OnUnitActiveSec=360min$/m);
	assert.match(timer, /^WantedBy=timers\.target$/m);
	assert.match(backupTimer(root, 0.5), /^OnUnitActiveSec=30min$/m);
});

test("backups are off until backup.url has a value; then they need the bucket's keys and the password, and check how often and how many", () => {
	const project = createAgent(9);
	const agentX = join(projectRoot(project), "agentx");
	assert.equal(backups(agentX), undefined);
	const template = readConfig(project).backup;
	const url = "https://eu2.contabostorage.com/my-bucket/my-project";
	writeFileSync(join(agentX, ".env"), `AGENTX_BACKUP_URL=${url}\nAGENTX_BACKUP_ACCESS_KEY=a\n`);
	assert.throws(() => backups(agentX), /^Error: backup\.secretKey in agentx\.json has no value: set AGENTX_BACKUP_SECRET_KEY in agentx\/\.env\./);
	writeFileSync(join(agentX, ".env"), `AGENTX_BACKUP_URL=${url}/\nAGENTX_BACKUP_ACCESS_KEY=a\nAGENTX_BACKUP_SECRET_KEY=s\nAGENTX_BACKUP_PASSWORD=p\n`);
	assert.deepEqual(backups(agentX), {
		url: `${url}/`,
		env: { RESTIC_REPOSITORY: `s3:${url}`, AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "s", RESTIC_PASSWORD: "p" },
		everyHours: 24,
		keep: 7,
	});
	for (const [change, why] of [
		[{ url: "http://eu2.contabostorage.com/my-bucket" }, /backup\.url in agentx\.json is "http:\/\/eu2\.contabostorage\.com\/my-bucket": it must be https:\/\/<endpoint>\/<bucket>\/<path>/],
		[{ url: "https://eu2.contabostorage.com/my-bucket" }, /backup\.url in agentx\.json is/],
		[{ everyHours: 0 }, /backup\.everyHours in agentx\.json must be a number of hours above 0/],
		[{ keep: 1.5 }, /backup\.keep in agentx\.json must be a whole number of backups/],
	]) {
		editConfig(project, (config) => ({ ...config, backup: { ...template, ...change } }));
		assert.throws(() => backups(agentX), why);
	}
});

test("a backup or a restore refuses while another runs, and one that was killed leaves no lock", async () => {
	const agentX = join(projectRoot(createAgent(9)), "agentx");
	const settings = { url: "a folder", env: {}, everyHours: 24, keep: 1 };
	const lockFile = join(agentX, ".backup", "lock.db");
	mkdirSync(dirname(lockFile), { recursive: true });
	const running = new DatabaseSync(lockFile);
	running.exec("BEGIN EXCLUSIVE");
	await assert.rejects(backUp(agentX, settings), /^Error: A backup or a restore runs now/);
	assert.throws(() => restoreBackup(agentX, settings, "latest"), /^Error: A backup or a restore runs now/);
	running.close();
	const killed = spawnSync(process.execPath, ["-e", `const { DatabaseSync } = require("node:sqlite"); new DatabaseSync(${JSON.stringify(lockFile)}).exec("BEGIN EXCLUSIVE"); process.kill(process.pid, "SIGKILL");`]);
	assert.equal(killed.signal, "SIGKILL");
	const next = new DatabaseSync(lockFile);
	next.exec("BEGIN EXCLUSIVE");
	next.close();
});

const restic = spawnSync("restic", ["version"]).error === undefined;

test("a backup takes each SQLite file whole while another connection writes it, and keeps the last `keep`; a restore puts the storage back, keeping the one it replaced", { skip: !restic && "restic is not installed" }, async () => {
	const project = createAgent(9);
	const agentX = join(projectRoot(project), "agentx");
	const settings = { url: "a folder", env: { RESTIC_REPOSITORY: join(projectRoot(project), "..", "repository"), RESTIC_PASSWORD: "a password" }, everyHours: 24, keep: 2 };
	const resticOut = (...args) => spawnSync("restic", args, { env: { ...process.env, ...settings.env }, encoding: "utf8" }).stdout;
	openRepository(agentX, settings);
	openRepository(agentX, settings);
	assert.throws(() => openRepository(agentX, { ...settings, env: { ...settings.env, RESTIC_PASSWORD: "another" } }), /neither opens nor can be made\. restic said:\n.*wrong password/s);

	// The agent's queue, in WAL mode, as agents keep it, with a row only in its -wal file while the backups run; and a file of the agent's.
	const storage = join(agentX, "storage", "main");
	const queue = new DatabaseSync(join(storage, "event_queue.db"));
	queue.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (n); INSERT INTO t VALUES (1)");
	const notes = join(storage, "workspace", "notes.md");
	writeFileSync(notes, "first");
	// The agent's Chrome profile: its sign-ins are kept, its caches left out.
	for (const file of ["Default/Cookies", "Default/Cache/Cache_Data/data_0", "Default/Code Cache/js/index", "Default/Service Worker/CacheStorage/a/b"]) {
		const path = join(storage, "workspace", "browser", "profile", file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, "x");
	}
	await backUp(agentX, settings);
	queue.exec("INSERT INTO t VALUES (2)");
	writeFileSync(notes, "second");
	await backUp(agentX, settings);
	await backUp(agentX, settings);
	assert.equal(JSON.parse(resticOut("snapshots", "--json")).length, 2);
	const files = resticOut("ls", "latest");
	assert.match(files, /^\/storage\/main\/workspace\/notes\.md$/m);
	assert.match(files, /^\/\.backup\/databases\/main\/event_queue\.db$/m);
	assert.doesNotMatch(files, /^\/storage\/.*\.db(-wal|-shm)?$/m);
	assert.match(files, /^\/storage\/main\/workspace\/browser\/profile\/Default\/Cookies$/m);
	assert.doesNotMatch(files, /Cache/);
	assert.equal(existsSync(join(agentX, ".backup", "databases")), false);
	queue.exec("INSERT INTO t VALUES (3)");
	queue.close();

	assert.throws(() => findBackup(agentX, settings, "x:/y"), /"x:\/y" names no backup/);
	assert.throws(() => findBackup(agentX, settings, "deadbeef"), /The repository has no backup deadbeef\.|restic snapshots failed/);
	const latest = findBackup(agentX, settings, "latest");
	assert.match(latest.about, /^[0-9a-f]{8} of .+, from .+$/);
	const kept = restoreBackup(agentX, settings, latest.id);
	assert.equal(readFileSync(notes, "utf8"), "second");
	assert.deepEqual(["event_queue.db-wal", "event_queue.db-shm"].filter((file) => existsSync(join(storage, file))), []);
	const restored = new DatabaseSync(join(storage, "event_queue.db"));
	assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
	assert.deepEqual(restored.prepare("SELECT n FROM t").all().map(({ n }) => n), [1, 2]);
	restored.close();
	const before = new DatabaseSync(join(kept, "main", "event_queue.db"));
	assert.deepEqual(before.prepare("SELECT n FROM t").all().map(({ n }) => n), [1, 2, 3]);
	before.close();
});
