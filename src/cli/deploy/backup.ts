// Backups of a project's agentx/storage/ on its server, with restic, to an S3 bucket such as Contabo's Object Storage: the settings under "backup" in
// agentx.json, the repository, a backup, which agentx server's timer runs, and a restore. Agents write their SQLite files while a backup runs, so each
// is taken with SQLite's own backup into agentx/.backup/databases/, and the live files are left out.

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { envValues, isObject, resolved, variableOf } from "../../coordinator-runtime/project/config-values.js";
import { projectConfig } from "../../coordinator-runtime/project/project-config.js";

/** The project's backups: restic's variables for the repository, how often they run, and how many are kept. */
export interface Backups {
	url: string;
	env: Record<string, string>;
	everyHours: number;
	keep: number;
}

/** What agentx server says when the project has no backups. */
export const backupsOff = "Backups are off: backup.url in agentx.json has no value. Set it, and the variables backup names, in agentx/.env.";

// agentx/.backup/, gitignored: the lock of backups and restores, the databases a backup takes, a restore on its way, and the storage a restore replaced.
const backupFolder = (agentX: string) => join(agentX, ".backup");

// The secrets backup names, each a "$NAME" with its value in agentx/.env, and the restic variable it becomes.
const secrets = { accessKey: "AWS_ACCESS_KEY_ID", secretKey: "AWS_SECRET_ACCESS_KEY", password: "RESTIC_PASSWORD" } as const;

/**
 * The backups of the project in `agentX`, from "backup" in agentx.json with its values; undefined when backup.url has none, as on a laptop. Throws
 * when a setting is wrong.
 */
export function backups(agentX: string): Backups | undefined {
	const config = projectConfig(agentX).backup;
	if (!isObject(config)) return undefined;
	const settings = resolved(config, envValues(agentX)) as Record<string, unknown>;
	const { url, everyHours = 24, keep = 7 } = settings;
	if (url === undefined) return undefined;
	if (typeof url !== "string" || !/^https:\/\/[^/]+\/[^/]+\/[^/]+/.test(url)) {
		throw new Error(`backup.url in agentx.json is ${JSON.stringify(url)}: it must be https://<endpoint>/<bucket>/<path>, such as https://eu2.contabostorage.com/my-bucket/my-project.`);
	}
	const env: Record<string, string> = { RESTIC_REPOSITORY: `s3:${url.replace(/\/$/, "")}` };
	for (const [key, variable] of Object.entries(secrets)) {
		const value = settings[key];
		const name = variableOf(config[key]);
		if (typeof value !== "string") throw new Error(`backup.${key} in agentx.json has no value${name ? `: set ${name} in agentx/.env` : ""}. Backups need it once backup.url has one.`);
		env[variable] = value;
	}
	if (typeof everyHours !== "number" || !(everyHours > 0)) throw new Error("backup.everyHours in agentx.json must be a number of hours above 0, such as 24.");
	if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1) throw new Error("backup.keep in agentx.json must be a whole number of backups, at least 1, such as 7.");
	return { url, env, everyHours, keep };
}

/**
 * Checks that the repository of `settings` opens, and makes it when it does not, as on the first setup. restic 0.16, Ubuntu 24.04's, fails in the
 * same way whether there is no repository, or its keys or password are wrong; init refuses to make one where one is, so it is safe to try.
 */
export function openRepository(agentX: string, settings: Backups): void {
	const check = restic(agentX, settings, ["cat", "config"], "pipe", "pipe");
	if (check.status === 0) return console.log(`Backups: the repository at ${settings.url} opens.`);
	if (restic(agentX, settings, ["init"], "pipe", "pipe").status !== 0) {
		throw new Error(`The backups' repository at ${settings.url} neither opens nor can be made. restic said:\n${check.stderr.trim()}\nCheck backup.url, the bucket's keys, and that backup.password is the one the repository was made with.`);
	}
	console.log(`Backups: made the repository at ${settings.url}. Keep a copy of backup.password off this server: without it, no backup can be restored.`);
}

/** Backs up agentx/storage/ of the project in `agentX`, then forgets all but the last `keep` backups at the URL and removes what only they used. */
export async function backUp(agentX: string, settings: Backups): Promise<void> {
	const storage = join(agentX, "storage");
	// restic would keep the link, not what it leads to.
	if (lstatSync(storage).isSymbolicLink()) throw new Error("agentx/storage is a link: backups need it to be the folder itself.");
	const lock = lockBackups(agentX);
	const databases = join(backupFolder(agentX), "databases");
	try {
		// A lock left in the bucket by a run that was killed, as at a power cut, would stop every backup after it; unlock removes only such stale
		// locks. First, so a bucket that does not open fails before the databases are copied.
		mustRun(agentX, settings, ["unlock"]);
		await copyDatabases(storage, databases);
		// Relative paths, so a snapshot holds /storage and /.backup/databases, wherever the project is, and restores on another server. Excludes match
		// the full path, so the live files are matched under storage/ alone, never their copies; and the caches of the agents' Chrome, which change
		// all the time and are worth nothing restored, such as Cache, Code Cache and Service Worker/CacheStorage.
		const live = storage.replace(/[[*?\\]/g, "\\$&");
		const excludes = [...["db", "db-wal", "db-shm", "db-journal"].map((end) => `${live}/**/*.${end}`), `${live}/**/browser/profile/**/*Cache*`].flatMap((pattern) => ["--exclude", pattern]);
		// 3: the backup is saved without some files, which went while restic read the storage, as an agent's files do.
		const { status } = restic(agentX, settings, ["backup", "storage", relative(agentX, databases), ...excludes]);
		if (status === 3) console.error("The backup is saved without the files above, which restic could not read, as they went while it ran.");
		else if (status !== 0) throw new Error("restic backup failed, as it says above.");
		// One group, so `keep` counts every backup at the URL, also those of a server or a project folder before this one.
		mustRun(agentX, settings, ["forget", "--group-by", "", "--keep-last", String(settings.keep), "--prune"]);
	} finally {
		rmSync(databases, { recursive: true, force: true });
		lock.close();
	}
}

/** Prints the backups in the repository of `settings`, newest last. */
export const listBackups = (agentX: string, settings: Backups) => mustRun(agentX, settings, ["snapshots", "--compact"]);

/** The backup that `name`, its ID or `latest`, names in the repository of `settings`: its full ID, and `<id> of <time>, from <host>`. Throws when there is none. */
export function findBackup(agentX: string, settings: Backups, name: string): { id: string; about: string } {
	if (!/^([0-9a-f]{8,64}|latest)$/.test(name)) throw new Error(`"${name}" names no backup: give its ID, as agentx server restore lists them, or latest.`);
	const [snapshot] = JSON.parse(mustRun(agentX, settings, ["snapshots", "--json", name], "pipe")) as { id: string; short_id: string; time: string; hostname: string }[];
	if (snapshot === undefined) throw new Error(`The repository has no backup ${name}.`);
	return { id: snapshot.id, about: `${snapshot.short_id} of ${new Date(snapshot.time).toLocaleString()}, from ${snapshot.hostname}` };
}

/** Replaces agentx/storage/ of the project in `agentX` with the backup of the full ID `id`; returns where the storage it replaced is kept, if there was one. */
export function restoreBackup(agentX: string, settings: Backups, id: string): string | undefined {
	const lock = lockBackups(agentX);
	try {
		const restoring = join(backupFolder(agentX), "restoring");
		rmSync(restoring, { recursive: true, force: true });
		mustRun(agentX, settings, ["restore", `${id}:/storage`, "--target", restoring]);
		// Each database over the live one the backup left out, with no -wal or -shm file beside it.
		mustRun(agentX, settings, ["restore", `${id}:/.backup/databases`, "--target", restoring]);
		const storage = join(agentX, "storage");
		const kept = existsSync(storage) ? join(backupFolder(agentX), `storage-${new Date().toISOString().replace(/[:.]/g, "-")}`) : undefined;
		if (kept !== undefined) renameSync(storage, kept);
		renameSync(restoring, storage);
		return kept;
	} finally {
		lock.close();
	}
}

// Locks agentx/.backup/ for one backup or restore, as two at once would share its folders, or move away the storage one reads; throws when one runs.
// SQLite's lock goes with the process that holds it, so one that was killed leaves none.
function lockBackups(agentX: string): DatabaseSync {
	mkdirSync(backupFolder(agentX), { recursive: true });
	const lock = new DatabaseSync(join(backupFolder(agentX), "lock.db"));
	try {
		lock.exec("BEGIN EXCLUSIVE");
		return lock;
	} catch (error) {
		lock.close();
		if ((error as { errcode?: number }).errcode === busy) throw new Error("A backup or a restore runs now: try again once it is done, which agentx server status shows.");
		throw error;
	}
}

// SQLite's result code for a file another connection has locked.
const busy = 5;

// Copies each .db file under `storage` to the same path under `into`, with SQLite's backup, which takes it whole while agents write it. One that
// SQLite cannot take is copied as it is, as the other files are: one that is no database, or one another program holds alone, as Chrome its own.
async function copyDatabases(storage: string, into: string): Promise<void> {
	rmSync(into, { recursive: true, force: true });
	mkdirSync(into, { recursive: true });
	for (const file of readdirSync(storage, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".db"))) {
		const from = join(file.parentPath, file.name);
		const to = join(into, relative(storage, from));
		mkdirSync(dirname(to), { recursive: true });
		let db: DatabaseSync | undefined;
		try {
			// A reader of a WAL file waits for no writer, so a short wait is only for a file another program locks.
			db = new DatabaseSync(from, { readOnly: true, timeout: 2000 });
			// All pages in one step, so the copy is one moment of the file.
			await backup(db, to, { rate: -1 });
		} catch (error) {
			// One gone since the listing is left out.
			if (!existsSync(from)) rmSync(to, { force: true });
			else {
				copyFileSync(from, to);
				if ((error as { errcode?: number }).errcode !== notADatabase) console.error(`${relative(storage, from)} is copied as it is, as SQLite could not take it: ${(error as Error).message}`);
			}
		} finally {
			db?.close();
		}
	}
}

// SQLite's result code for a file that is no database.
const notADatabase = 26;

// Runs restic with `args` in `agentX`, with the repository's variables: its output and its errors in the terminal, or kept and returned with `pipe`.
// PWD is agentX, as restic takes its paths from PWD, and a shell's may reach the folder through a link, which the excludes would not match.
function restic(agentX: string, settings: Backups, args: string[], output: "pipe" | "inherit" = "inherit", errors: "pipe" | "inherit" = "inherit") {
	const result = spawnSync("restic", args, { cwd: agentX, env: { ...process.env, ...settings.env, PWD: agentX }, stdio: ["ignore", output, errors], encoding: "utf8" });
	if (result.error) throw (result.error as NodeJS.ErrnoException).code === "ENOENT" ? new Error("restic is not installed: run agentx server setup.") : result.error;
	return result;
}

// Runs restic as `restic` does, with its errors in the terminal, and throws when it fails; returns its output, kept with `pipe`.
function mustRun(agentX: string, settings: Backups, args: string[], output: "pipe" | "inherit" = "inherit"): string {
	const result = restic(agentX, settings, args, output);
	if (result.status !== 0) throw new Error(`restic ${args[0]} failed, as it says above.`);
	return result.stdout ?? "";
}
