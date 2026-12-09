// Tests of what agentx server writes and builds, which run on any machine: the domain it takes from publicUrl, the ports in agentx.json, Caddy's config,
// the systemd units, the deploy scripts' variables, and the backups, against a fake S3. The commands that change the server itself run only on an Ubuntu
// server.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { create, list } from "tar";
import { backUp, backups, findBackup, listBackups, restoreBackup } from "../dist/cli/deploy/backup.js";
import { projectPorts } from "../dist/coordinator-runtime/project/ports.js";
import { databaseUrl } from "../dist/coordinator-runtime/project/config-values.js";
import { runProjectScript } from "../dist/cli/deploy/project-scripts.js";
import { agentsUnit, backupTimer, backupUnit, caddyfile, serverDomain, unitNames, webUnit } from "../dist/cli/deploy/server-files.js";
import { startFakeS3 } from "./fake-s3.mjs";
import { cli, createAgent, editConfig, projectRoot, readConfig } from "./project.mjs";

test("a server's domain is publicUrl's host, when publicUrl is https with no port, path or query", () => {
	assert.equal(serverDomain("https://agents.example.com"), "agents.example.com");
	assert.equal(serverDomain("https://agents.example.com/"), "agents.example.com");
	for (const url of ["http://agents.example.com", "https://agents.example.com:8443", "https://agents.example.com/x", "https://agents.example.com/?a=1", "not a url", undefined, 3]) {
		assert.equal(serverDomain(url), undefined, String(url));
	}
});

test("Caddy sends /agentx/* to agentx serve without /agentx, and the rest to the web app; the units run the pinned agentx serve, draining on a stop, and next start on the named build", () => {
	const root = "/home/deploy/my project";
	assert.deepEqual(unitNames(root), { agents: "my-project-agents", web: "my-project-web", backup: "my-project-backup" });
	const ports = { agents: 3100, web: 3000 };
	const caddy = caddyfile(root, "agents.example.com", ports);
	assert.match(caddy, /\nagents\.example\.com \{\n\t# .*\n\thandle_path \/agentx\/\* \{\n\t\treverse_proxy 127\.0\.0\.1:3100\n\t\}\n\t# The web app\.\n\thandle \{\n\t\treverse_proxy 127\.0\.0\.1:3000\n/);
	assert.match(caddy, /acme_ca https:\/\/acme-v02\.api\.letsencrypt\.org\/directory/);

	const agents = agentsUnit(root, "/usr/bin/node");
	assert.match(agents, /^WorkingDirectory=\/home\/deploy\/my project$/m);
	assert.match(agents, /^ExecStart="\/usr\/bin\/node" "\/home\/deploy\/my project\/agentx\/node_modules\/@cognisphere-sh\/agentx\/dist\/cli\/agentx\.js" serve$/m);
	assert.match(agents, /^KillMode=mixed$/m);
	assert.match(agents, /^TimeoutStopSec=600$/m);
	assert.match(agents, /^Restart=on-failure$/m);
	assert.match(agents, /^Environment="PATH=\/usr\/bin:/m);
	assert.match(agents, /^WantedBy=default\.target$/m);

	const web = webUnit(root, "/usr/bin/node", 3000);
	assert.match(web, /^WorkingDirectory=\/home\/deploy\/my project\/web$/m);
	assert.match(web, /^ExecStart="\/home\/deploy\/my project\/web\/node_modules\/\.bin\/next" start --port 3000 --hostname 127\.0\.0\.1$/m);
	assert.doesNotMatch(web, /KillMode/);
	assert.doesNotMatch(web, /AGENTX_DATABASE_URL/);
	// systemd would read %40 as a specifier and \" as the end of the value.
	const withDatabase = webUnit(root, "/usr/bin/node", 3000, 'postgresql://postgres:p%40ss"w\\d@db.example.com:5432/postgres');
	assert.match(withDatabase, /^Environment="AGENTX_DATABASE_URL=postgresql:\/\/postgres:p%%40ss\\"w\\\\d@db\.example\.com:5432\/postgres"$/m);
});

test("the web app's database is database in agentx.json, with its \"$NAME\" from agentx/.env; none for the SQLite file", () => {
	const url = "postgres://postgres:pw@127.0.0.1:5432/app";
	assert.equal(databaseUrl(agentXWith({ database: "$AGENTX_DATABASE_URL" }, `AGENTX_DATABASE_URL=${url}\n`)), url);
	for (const env of ["", "AGENTX_DATABASE_URL=\n"]) assert.equal(databaseUrl(agentXWith({ database: "$AGENTX_DATABASE_URL" }, env)), undefined);
	assert.equal(databaseUrl(agentXWith({})), undefined);
});

// A project's agentx/ with `config` as its agentx.json and `env` as its agentx/.env.
function agentXWith(config, env = "") {
	const agentX = mkdtempSync(join(tmpdir(), "agentx-ports-"));
	writeFileSync(join(agentX, "agentx.json"), JSON.stringify({ agents: {}, ...config }));
	writeFileSync(join(agentX, ".env"), env);
	return agentX;
}

test('the ports are 3100 for the agents and 3000 for the web app without "ports" in agentx.json; each a number, or a "$NAME" whose value is one, else its default; a wrong one is refused by its key, and the two must differ', (t) => {
	assert.deepEqual(projectPorts(agentXWith({})), { agents: 3100, web: 3000 });
	assert.deepEqual(projectPorts(agentXWith({ ports: {} })), { agents: 3100, web: 3000 });
	assert.deepEqual(projectPorts(agentXWith({ ports: { agents: 4100, web: 4000 } })), { agents: 4100, web: 4000 });
	assert.deepEqual(projectPorts(agentXWith({ ports: { web: "4000" } })), { agents: 3100, web: 4000 });
	// From agentx/.env, or the environment, which wins; one with no value is the default.
	const named = agentXWith({ ports: { agents: "$TEST_AGENTS_PORT", web: "$TEST_WEB_PORT" } }, "TEST_AGENTS_PORT=4100\nTEST_WEB_PORT=\n");
	assert.deepEqual(projectPorts(named), { agents: 4100, web: 3000 });
	process.env.TEST_AGENTS_PORT = "4200";
	t.after(() => delete process.env.TEST_AGENTS_PORT);
	assert.deepEqual(projectPorts(named), { agents: 4200, web: 3000 });

	for (const [ports, why, env] of [
		[[3100, 3000], /^Error: ports in agentx\.json is \[3100,3000\]: it must be an object, such as \{ "agents": 3100, "web": 3000 \}\.$/],
		[{ agents: 0 }, /^Error: ports\.agents in agentx\.json is 0: it must be a port, a whole number from 1 to 65535, such as 3100\.$/],
		[{ web: 65536 }, /^Error: ports\.web in agentx\.json is 65536: it must be a port, a whole number from 1 to 65535, such as 3000\.$/],
		[{ agents: 3100.5 }, /^Error: ports\.agents in agentx\.json is 3100\.5: /],
		[{ agents: null }, /^Error: ports\.agents in agentx\.json is null: /],
		[{ web: "1e3" }, /^Error: ports\.web in agentx\.json is "1e3": /],
		[{ web: "$TEST_WEB" }, /^Error: ports\.web in agentx\.json is "0x10", the value of TEST_WEB: it must be a port, a whole number from 1 to 65535, such as 3000\.$/, "TEST_WEB=0x10\n"],
		[{ agents: 3000 }, /^Error: ports\.agents and ports\.web in agentx\.json are both 3000: the agents and the web app each need a port of their own\.$/],
		[{ agents: 4000, web: "$TEST_WEB" }, /^Error: ports\.agents and ports\.web in agentx\.json are both 4000: /, "TEST_WEB=4000\n"],
	]) {
		assert.throws(() => projectPorts(agentXWith({ ports }, env)), why);
	}
});

test('with "ports" in agentx.json, Caddy sends to them, and the web app\'s unit runs next start on ports.web', () => {
	const root = "/home/deploy/my project";
	const ports = projectPorts(agentXWith({ ports: { agents: 4100, web: 4000 } }));
	const caddy = caddyfile(root, "agents.example.com", ports);
	assert.match(caddy, /\thandle_path \/agentx\/\* \{\n\t\treverse_proxy 127\.0\.0\.1:4100\n\t\}\n\t# The web app\.\n\thandle \{\n\t\treverse_proxy 127\.0\.0\.1:4000\n/);
	assert.match(webUnit(root, "/usr/bin/node", ports.web), /^ExecStart=".*\/next" start --port 4000 --hostname 127\.0\.0\.1$/m);
});

test("the project's deploy scripts run in its root; a missing one is skipped, and one that fails stops the command", () => {
	const root = mkdtempSync(join(tmpdir(), "agentx-scripts-"));
	runProjectScript(root, "setup");
	mkdirSync(join(root, "deploy"));
	writeFileSync(join(root, "deploy", "setup.sh"), 'echo "$PWD" > ran.txt');
	runProjectScript(root, "setup");
	assert.match(readFileSync(join(root, "ran.txt"), "utf8"), /^\S+\n$/);
	writeFileSync(join(root, "deploy", "check.sh"), "exit 3");
	assert.throws(() => runProjectScript(root, "check"), /^Error: deploy\/check\.sh failed with status 3\.$/);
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

test("backups are off until backup.url has a value; then they need the bucket's keys, and check how often and how many", () => {
	const project = createAgent(9);
	const agentX = join(projectRoot(project), "agentx");
	assert.equal(backups(agentX), undefined);
	const template = readConfig(project).backup;
	const url = "https://eu2.contabostorage.com/my-bucket/my-project";
	writeFileSync(join(agentX, ".env"), `AGENTX_BACKUP_URL=${url}\nAGENTX_S3_ACCESS_KEY=a\n`);
	assert.throws(() => backups(agentX), /^Error: backup\.secretKey in agentx\.json has no value: set AGENTX_S3_SECRET_KEY in agentx\/\.env\./);
	writeFileSync(join(agentX, ".env"), `AGENTX_BACKUP_URL=${url}/\nAGENTX_S3_ACCESS_KEY=a\nAGENTX_S3_SECRET_KEY=s\n`);
	assert.deepEqual(backups(agentX), {
		url,
		endpoint: "https://eu2.contabostorage.com",
		bucket: "my-bucket",
		path: "my-project",
		accessKey: "a",
		secretKey: "s",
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
	const settings = { url: "a bucket", endpoint: "http://127.0.0.1:9", bucket: "b", path: "p", accessKey: "a", secretKey: "s", everyHours: 24, keep: 1 };
	const lockFile = join(agentX, ".backup", "lock.db");
	mkdirSync(dirname(lockFile), { recursive: true });
	const running = new DatabaseSync(lockFile);
	running.exec("BEGIN EXCLUSIVE");
	await assert.rejects(backUp(agentX, settings), /^Error: A backup or a restore runs now/);
	await assert.rejects(restoreBackup(agentX, settings, { name: "x", key: "p/x", size: 0 }), /^Error: A backup or a restore runs now/);
	running.close();
	const killed = spawnSync(process.execPath, ["-e", `const { DatabaseSync } = require("node:sqlite"); new DatabaseSync(${JSON.stringify(lockFile)}).exec("BEGIN EXCLUSIVE"); process.kill(process.pid, "SIGKILL");`]);
	assert.equal(killed.signal, "SIGKILL");
	const next = new DatabaseSync(lockFile);
	next.exec("BEGIN EXCLUSIVE");
	next.close();
});

test("a backup is a snapshot in the bucket, which takes each SQLite file whole while another connection writes it, and keeps the last `keep`; a restore puts the storage back, keeping the one it replaced", async (t) => {
	const s3 = await startFakeS3("a");
	t.after(() => s3.close());
	const project = createAgent(9);
	const agentX = join(projectRoot(project), "agentx");
	const settings = { url: "the bucket", endpoint: s3.url, bucket: "b", path: "backups/my-project", accessKey: "a", secretKey: "s", everyHours: 24, keep: 2 };
	assert.deepEqual(await listBackups(settings), []);
	await assert.rejects(listBackups({ ...settings, accessKey: "another" }), /^Error: LIST backups\/my-project\/: the store answered 403 /);

	// The agent's queue, in WAL mode, as agents keep it, with a row only in its -wal file while the backups run; and a file of the agent's.
	const storage = join(agentX, "storage", "main");
	const queue = new DatabaseSync(join(storage, "event_queue.db"));
	queue.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (n); INSERT INTO t VALUES (1)");
	const notes = join(storage, "workspace", "notes.md");
	writeFileSync(notes, "first");
	// Links the agent made, such as a virtualenv's to its Python, come back as they were, wherever they lead.
	symlinkSync("/usr/bin/env", join(storage, "workspace", "absolute"));
	symlinkSync("../../../../elsewhere", join(storage, "workspace", "outside"));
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
	const snapshots = await listBackups(settings);
	assert.equal(snapshots.length, 2);
	assert.equal(s3.objects.size, 2);
	assert.match(snapshots[1].key, /^backups\/my-project\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z\.tar\.gz$/);
	const archive = join(mkdtempSync(join(tmpdir(), "agentx-snapshot-")), "snapshot.tar.gz");
	writeFileSync(archive, s3.objects.get(`b/${snapshots[1].key}`).body);
	const files = [];
	await list({ file: archive, onReadEntry: (entry) => files.push(entry.path) });
	assert.ok(files.includes("storage/main/workspace/notes.md"));
	assert.ok(files.includes(".backup/databases/main/event_queue.db"));
	assert.deepEqual(files.filter((file) => /^storage\/.*\.db(-wal|-shm)?$/.test(file)), []);
	assert.ok(files.includes("storage/main/workspace/browser/profile/Default/Cookies"));
	assert.deepEqual(files.filter((file) => file.includes("Cache")), []);
	assert.deepEqual(["databases", "snapshot.tar.gz"].filter((file) => existsSync(join(agentX, ".backup", file))), []);
	queue.exec("INSERT INTO t VALUES (3)");
	queue.close();

	await assert.rejects(findBackup(settings, "2020-01-01T00-00-00.000Z"), /^Error: the bucket has no backup 2020-01-01T00-00-00\.000Z: agentx server restore lists them\.$/);
	const latest = await findBackup(settings, "latest");
	assert.deepEqual(await findBackup(settings, `${latest.name}.tar.gz`), latest);
	const kept = await restoreBackup(agentX, settings, latest);
	assert.equal(readFileSync(notes, "utf8"), "second");
	assert.deepEqual(["event_queue.db-wal", "event_queue.db-shm"].filter((file) => existsSync(join(storage, file))), []);
	const restored = new DatabaseSync(join(storage, "event_queue.db"));
	assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
	assert.deepEqual(restored.prepare("SELECT n FROM t").all().map(({ n }) => n), [1, 2]);
	restored.close();
	const before = new DatabaseSync(join(kept, "main", "event_queue.db"));
	assert.deepEqual(before.prepare("SELECT n FROM t").all().map(({ n }) => n), [1, 2, 3]);
	before.close();
	assert.deepEqual(["restoring", "restore.tar.gz"].filter((file) => existsSync(join(agentX, ".backup", file))), []);
	assert.deepEqual(["absolute", "outside"].map((link) => readlinkSync(join(storage, "workspace", link))), ["/usr/bin/env", "../../../../elsewhere"]);

	// A .tar.gz at the path that agentx did not make, with no storage/, is refused, and the storage stays.
	const other = mkdtempSync(join(tmpdir(), "agentx-other-"));
	writeFileSync(join(other, "file"), "x");
	await create({ gzip: true, file: join(other, "other.tar.gz"), cwd: other }, ["file"]);
	s3.objects.set("b/backups/my-project/2020-01-01T00-00-00.000Z.tar.gz", { body: readFileSync(join(other, "other.tar.gz")), headers: {}, modified: new Date() });
	await assert.rejects(restoreBackup(agentX, settings, await findBackup(settings, "2020-01-01T00-00-00.000Z")), /^Error: 2020-01-01T00-00-00\.000Z holds no storage\/: it is no backup agentx made\. Nothing was restored\.$/);
	assert.equal(readFileSync(notes, "utf8"), "second");
});
