// `agentx server setup|start|stop|status|logs|backup|restore`: runs a project on an Ubuntu server. Its two processes, the agents (agentx serve) and the
// web app (next start), run as systemd user services, so they start at boot, restart after a crash and log to the journal; Caddy brings HTTPS to them.
// A systemd timer backs up agentx/storage/ to a bucket.

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { databaseUrl, publicUrl } from "../../coordinator-runtime/project/config-values.js";
import { webDatabaseVariable } from "../../coordinator-runtime/project/project-config.js";
import { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { confirmed } from "../confirmed.js";
import { projectAgentX } from "../project.js";
import { askSetup } from "../deploy/ask-setup.js";
import { type Backups, backUp, backups, backupsOff, findBackup, listBackups, megabytes, restoreBackup } from "../deploy/backup.js";
import { projectPorts } from "../../coordinator-runtime/project/ports.js";
import { runProjectScript } from "../deploy/project-scripts.js";
import { agentsUnit, backupTimer, backupUnit, nextCli, serverDomain, servesDomain, unitNames, webUnit } from "../deploy/server-files.js";
import { caddyConfig, setUpServer } from "../deploy/server-setup.js";
import { output, run } from "../deploy/system.js";

const usage = `usage, on the server, in the project's root, agentx/ or agentx/agents/:
  agentx server setup      set this Ubuntu server up: Caddy with HTTPS for publicUrl, Chrome, the backups' bucket, the model logins, then deploy/setup.sh
  agentx server start      build the web app, then start it and the agents, again when they run, and the backups, and at every boot from now on
  agentx server stop [--force]
                           stop both and the backups, the agents once their running work is done, or now with --force, and keep them stopped
  agentx server status     whether each runs, with its latest log lines
  agentx server logs [journalctl options]
                           follow the logs, such as with --since today
  agentx server backup     back up agentx/storage now, as the backups do every backup.everyHours
  agentx server restore [<backup>] [--yes]
                           list the backups, or replace agentx/storage with one while the agents and the web app are stopped; asks first, unless --yes`;

/** Runs `agentx server <action> ...` for the project whose root, agentx/ or agentx/agents/ is `cwd`. */
export async function server(cwd: string, args: string[]): Promise<void> {
	const [action = "", ...rest] = args;
	// The one flag of stop and of restore; restore also takes a backup, and logs passes its arguments to journalctl.
	const words = rest.filter((arg) => arg !== (action === "stop" ? "--force" : action === "restore" ? "--yes" : undefined));
	if (!["setup", "start", "stop", "status", "logs", "backup", "restore"].includes(action) || (action !== "logs" && words.length > (action === "restore" ? 1 : 0))) throw new Error(usage);
	if (process.platform !== "linux") throw new Error("agentx server runs on the project's Ubuntu server. On this machine, run the project with agentx dev.");
	if (process.getuid?.() === 0) throw new Error("Run agentx server as the user who runs the project, without sudo: it asks for the sudo password when it needs it.");
	const agentX = projectAgentX(cwd);
	const root = dirname(agentX);
	const { agents, web, backup } = unitNames(root);
	const timer = `${backup}.timer`;
	// Whether agentx server start wrote the backups' timer.
	const timed = existsSync(unitFile(timer));
	if (action === "setup") await setUpServer(agentX);
	else if (action === "start") await start(agentX, agents, web, backup, timer, timed);
	else if (action === "stop") {
		const force = rest.includes("--force");
		console.log(force ? "Stopping the web app and the agents now." : "Stopping the web app, and the agents once their running work is done (up to 10 minutes).");
		// agentx serve takes a SIGINT as a stop now, when it runs; the stop that follows is its SIGTERM, which then finds nothing left to finish.
		if (force) run("systemctl", ["--user", "kill", "--signal=SIGINT", "--kill-whom=main", agents], true);
		systemctl("disable", "--now", web, agents, ...(timed ? [timer] : []));
	} else if (action === "status") systemctl("status", "--no-pager", "--lines=20", web, agents, ...(timed ? [timer, backup] : []));
	else if (action === "backup" || action === "restore") {
		const settings = backups(agentX);
		if (settings === undefined) throw new Error(backupsOff);
		if (action === "backup") await backUp(agentX, settings);
		else await restore(agentX, settings, words[0], rest.includes("--yes"), [agents, web], timer);
	} else run("journalctl", ["--user", `--unit=${web}`, `--unit=${agents}`, `--unit=${backup}`, "--follow", "--lines=100", ...rest]);
}

// Lists the backups, or replaces agentx/storage/ with the backup `name`, once the `units`, the agents and the web app, and the backups' `timer` have
// stopped; asks first, unless `yes`.
async function restore(agentX: string, settings: Backups, name: string | undefined, yes: boolean, units: string[], timer: string): Promise<void> {
	if (name === undefined) {
		const snapshots = await listBackups(settings);
		if (snapshots.length === 0) return console.log(`No backup at ${settings.url} yet.`);
		for (const { name, size } of snapshots) console.log(`${name}  ${megabytes(size)}`);
		return console.log("Restore one with agentx server restore <backup>, or latest, once the agents and the web app are stopped with agentx server stop.");
	}
	// The agents, and the web app with its database, would go on writing the storage the restore moves away, and the timer's backup would fail on the
	// restore's lock.
	for (const unit of [...units.map((name) => `${name}.service`), timer]) {
		if (runs(unit)) throw new Error(`${unit} runs: stop the agents, the web app and the backups with agentx server stop, then restore, then start them again with agentx server start.`);
	}
	// Found once, so the backup restored is the one asked about, though a backup is made in between.
	const snapshot = await findBackup(settings, name);
	const about = `${snapshot.name}, ${megabytes(snapshot.size)}`;
	console.log(`Restoring backup ${about} replaces agentx/storage/. The storage it replaces is kept in agentx/.backup/.`);
	if (!yes && !(await confirmed("Restore it? [y/N] "))) return console.log("Nothing restored.");
	const kept = await restoreBackup(agentX, settings, snapshot);
	console.log(`Restored backup ${about}.${kept === undefined ? "" : ` The storage it replaced is in ${kept}.`} Start the project with agentx server start.`);
}

// Builds the web app, writes the units `agents` and `web` when they changed, and starts both, again when they run; and starts the backups' unit
// `backup` by its `timer`, or removes both, when the timer is there as `timed` and the project has no backups.
async function start(agentX: string, agents: string, web: string, backup: string, timer: string, timed: boolean): Promise<void> {
	const root = dirname(agentX);
	const ports = projectPorts(agentX);
	const domain = serverDomain(publicUrl(agentX));
	if (domain === undefined || !(existsSync(caddyConfig) && servesDomain(readFileSync(caddyConfig, "utf8"), domain))) {
		throw new Error("Caddy does not serve the project's publicUrl: set it to https://<domain>, in agentx/.env as the variable agentx.json's publicUrl names, then run agentx server setup.");
	}
	const settings = backups(agentX);
	await askSetup(agentX, new Coordinator(agentX));
	runProjectScript(root, "check");
	if (!existsSync(nextCli(root))) throw new Error("web/ is not installed: run pnpm install in the project's root.");
	const database = databaseUrl(agentX);
	// Into web/.next, which the running app serves: its pages may fail until it starts again on the new build. With the database the app
	// starts with, as the build loads its code; an empty one is the SQLite file.
	const env = { ...process.env, [webDatabaseVariable]: database ?? "" };
	if (spawnSync(nextCli(root), ["build"], { cwd: join(root, "web"), env, stdio: "inherit" }).status !== 0) throw new Error("The web app's build failed: nothing was started again.");
	mkdirSync(dirname(unitFile(agents)), { recursive: true });
	const units: [string, string][] = [
		[`${agents}.service`, agentsUnit(root, process.execPath)],
		[`${web}.service`, webUnit(root, process.execPath, ports.web, database)],
	];
	if (settings !== undefined) units.push([`${backup}.service`, backupUnit(root, process.execPath)], [timer, backupTimer(root, settings.everyHours)]);
	const removed = settings === undefined && timed;
	if (removed) {
		systemctl("disable", "--now", timer);
		for (const name of [timer, `${backup}.service`]) rmSync(unitFile(name), { force: true });
		console.log(`${backupsOff} Their timer is removed.`);
	}
	const changed = units.filter(([name, text]) => !(existsSync(unitFile(name)) && readFileSync(unitFile(name), "utf8") === text));
	// Readable by the project's user alone, as the web app's unit holds the database's password.
	for (const [name, text] of changed) {
		writeFileSync(unitFile(name), text, { mode: 0o600 });
		chmodSync(unitFile(name), 0o600);
	}
	if (changed.length > 0 || removed) systemctl("daemon-reload");
	systemctl("enable", "--quiet", web, agents);
	systemctl("restart", web);
	console.log("Starting the agents, once their running work is done when they run (up to 10 minutes).");
	systemctl("restart", agents);
	if (settings !== undefined) {
		// A timer that starts backs up at once, then every backup.everyHours. One that runs is started again only when it changed.
		systemctl("enable", "--quiet", timer);
		systemctl(changed.some(([name]) => name === timer) ? "restart" : "start", timer);
		console.log(`Backups: of agentx/storage every ${settings.everyHours} hours, to ${settings.url}, keeping the last ${settings.keep}.`);
	}
	systemctl("status", "--no-pager", "--lines=5", web, agents, ...(settings === undefined ? [] : [timer]));
}

// Whether the user unit `unit` runs, or still stops, as the agents finish their work.
const runs = (unit: string) => ["active", "activating", "deactivating"].includes(output("systemctl", ["--user", "show", "--property=ActiveState", "--value", unit]) ?? "");

// The file of the systemd user unit `name`, such as `<project>-web.service`.
const unitFile = (name: string) => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user", name);

// Runs `systemctl --user` with `args`. `status` fails when a unit is not running, which it shows itself.
function systemctl(...args: string[]): void {
	run("systemctl", ["--user", ...args], args[0] === "status");
}
