// Backups of a project's agentx/storage/ on its server, to an S3 bucket such as Contabo's Object Storage: the settings under "backup" in agentx.json, a
// backup, which agentx server's timer runs, and a restore. A backup is one snapshot, <path>/<time>.tar.gz in the bucket, unencrypted. Agents write
// their SQLite files while it is taken, so each is taken with SQLite's own backup into agentx/.backup/databases/, and the live files are left out.

import { copyFileSync, cpSync, type Dirent, existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { create, extract } from "tar";
import { envValues, isObject, resolved, variableOf } from "../../coordinator-runtime/project/config-values.js";
import { projectConfig } from "../../coordinator-runtime/project/project-config.js";
import { abortUploads, deleteObject, getFile, list, putFile, type S3Bucket } from "../../coordinator-runtime/services/shared/s3.js";

/** The project's backups: the bucket and its keys, `url` as agentx.json gives it and the folder in the bucket, how often they run, and how many are kept. */
export interface Backups extends S3Bucket {
	url: string;
	path: string;
	everyHours: number;
	keep: number;
}

/** A backup in the bucket: its name, which is its time, its key and its size in bytes. */
export interface Snapshot {
	name: string;
	key: string;
	size: number;
}

/** What agentx server says when the project has no backups. */
export const backupsOff = "Backups are off: backup.url in agentx.json has no value. Set it, and the variables backup names, in agentx/.env.";

// agentx/.backup/, gitignored: the lock of backups and restores, the databases and the snapshot a backup takes, a restore on its way, and the storage
// a restore replaced.
const backupFolder = (agentX: string) => join(agentX, ".backup");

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
	const parts = typeof url === "string" ? /^(https:\/\/[^/]+)\/([^/]+)\/(.+?)\/?$/.exec(url) : null;
	if (typeof url !== "string" || parts === null) throw new Error(`backup.url in agentx.json is ${JSON.stringify(url)}: it must be https://<endpoint>/<bucket>/<path>, such as https://eu2.contabostorage.com/my-bucket/my-project.`);
	const [accessKey, secretKey] = (["accessKey", "secretKey"] as const).map((key) => {
		const value = settings[key];
		const name = variableOf(config[key]);
		if (typeof value !== "string") throw new Error(`backup.${key} in agentx.json has no value${name ? `: set ${name} in agentx/.env` : ""}. Backups need it once backup.url has one.`);
		return value;
	});
	if (typeof everyHours !== "number" || !(everyHours > 0)) throw new Error("backup.everyHours in agentx.json must be a number of hours above 0, such as 24.");
	if (typeof keep !== "number" || !Number.isInteger(keep) || keep < 1) throw new Error("backup.keep in agentx.json must be a whole number of backups, at least 1, such as 7.");
	const [, endpoint, bucket, path] = parts;
	return { url, endpoint, bucket, path, accessKey, secretKey, everyHours, keep };
}

/** Checks that the bucket of `settings` opens with its keys, as `agentx server setup` does before the first backup. */
export async function checkBucket(settings: Backups): Promise<void> {
	try {
		await list(settings, `${settings.path}/`, 1);
	} catch (error) {
		throw new Error(`The backups' bucket at ${settings.url} does not open: ${(error as Error).message}. Check backup.url and the bucket's keys.`);
	}
	console.log(`Backups: the bucket at ${settings.url} opens.`);
}

/** Backs up agentx/storage/ of the project in `agentX` as a snapshot in the bucket, then deletes all but the last `keep` snapshots there. */
export async function backUp(agentX: string, settings: Backups): Promise<void> {
	const storage = join(agentX, "storage");
	// tar would keep the link, not what it leads to.
	if (lstatSync(storage).isSymbolicLink()) throw new Error("agentx/storage is a link: backups need it to be the folder itself.");
	const lock = lockBackups(agentX);
	const databases = join(backupFolder(agentX), "databases");
	const archive = join(backupFolder(agentX), "snapshot.tar.gz");
	try {
		await copyDatabases(storage, databases);
		await pack(agentX, archive, ["storage", relative(agentX, databases)]);
		// The parts a killed backup left in the bucket, which it keeps, unseen, until they are aborted.
		await abortUploads(settings, `${settings.path}/`);
		const key = `${settings.path}/${new Date().toISOString().replaceAll(":", "-")}.tar.gz`;
		await putFile(settings, key, archive, "application/gzip");
		console.log(`Backed up agentx/storage to ${settings.url}/${key.slice(settings.path.length + 1)}, ${megabytes(statSync(archive).size)}.`);
		const old = (await listBackups(settings)).slice(0, -settings.keep);
		for (const { key } of old) await deleteObject(settings, key);
		if (old.length > 0) console.log(`Deleted ${old.length} older backup${old.length === 1 ? "" : "s"}, keeping the last ${settings.keep}.`);
	} finally {
		rmSync(databases, { recursive: true, force: true });
		rmSync(archive, { force: true });
		lock.close();
	}
}

// Packs `paths` of `agentX` into `archive`, with relative paths, so a snapshot holds storage/ and .backup/databases/, wherever the project is, and
// restores on another server. An agent writes its files while tar reads them: one that is gone before tar gets to it is left out, and the log says so;
// one that grows, shrinks or goes while tar reads it fails the pack, which is tried again, three times in all.
async function pack(agentX: string, archive: string, paths: string[]): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await create({ gzip: true, portable: true, file: archive, cwd: agentX, filter: (path) => !leftOut(path), onwarn: (_code, message, data) => console.error(`Left out of the backup: ${data.path ?? ""} ${message}`) }, paths);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (attempt === 3 || (code !== "EOF" && code !== "ENOENT")) throw error;
		}
	}
}

// What a backup leaves out of agentx/storage/: the live databases, as it holds their copies, and the caches of the agents' Chrome, which change all the
// time and are worth nothing restored, such as Cache, Code Cache and Service Worker/CacheStorage.
const leftOut = (path: string) => /^storage\/.*\.db(-wal|-shm|-journal)?$/.test(path) || /^storage\/.*\/browser\/profile\/.*Cache/.test(path);

/** The snapshots in the bucket of `settings`, oldest first. */
export async function listBackups(settings: Backups): Promise<Snapshot[]> {
	return (await list(settings, `${settings.path}/`)).flatMap(({ key, size }) => {
		const name = key.slice(settings.path.length + 1).match(/^(\d{4}-\d{2}-\d{2}T[\d-]+\.\d+Z)\.tar\.gz$/)?.[1];
		return name === undefined ? [] : [{ name, key, size }];
	});
}

/** The snapshot `name`, as listBackups names it, or `latest`, in the bucket of `settings`. Throws when there is none. */
export async function findBackup(settings: Backups, name: string): Promise<Snapshot> {
	const snapshots = await listBackups(settings);
	const snapshot = name === "latest" ? snapshots.at(-1) : snapshots.find((one) => one.name === name.replace(/\.tar\.gz$/, ""));
	if (snapshot === undefined) throw new Error(`${settings.url} has no backup ${name}: agentx server restore lists them.`);
	return snapshot;
}

/** `bytes` in megabytes, as agentx server prints a snapshot's size. */
export const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

/** Replaces agentx/storage/ of the project in `agentX` with the snapshot `snapshot`; returns where the storage it replaced is kept, if there was one. */
export async function restoreBackup(agentX: string, settings: Backups, snapshot: Snapshot): Promise<string | undefined> {
	const lock = lockBackups(agentX);
	const archive = join(backupFolder(agentX), "restore.tar.gz");
	const restoring = join(backupFolder(agentX), "restoring");
	try {
		rmSync(restoring, { recursive: true, force: true });
		mkdirSync(restoring);
		await getFile(settings, snapshot.key, archive);
		// Paths as they were packed, links to anywhere among them, as a snapshot holds only what a backup wrote.
		await extract({ file: archive, cwd: restoring, preservePaths: true, onwarn: (_code, message, data) => console.error(`Not restored as it was: ${data.path ?? ""} ${message}`) });
		if (!existsSync(join(restoring, "storage"))) throw new Error(`${snapshot.name} holds no storage/: it is no backup agentx made. Nothing was restored.`);
		// Each database over the live one the backup left out, with no -wal or -shm file beside it.
		const copies = join(restoring, ".backup", "databases");
		if (existsSync(copies)) cpSync(copies, join(restoring, "storage"), { recursive: true });
		const storage = join(agentX, "storage");
		const kept = existsSync(storage) ? join(backupFolder(agentX), `storage-${new Date().toISOString().replace(/[:.]/g, "-")}`) : undefined;
		if (kept !== undefined) renameSync(storage, kept);
		renameSync(join(restoring, "storage"), storage);
		return kept;
	} finally {
		rmSync(archive, { force: true });
		rmSync(restoring, { recursive: true, force: true });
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
	for (const from of databaseFiles(storage)) {
		const to = join(into, relative(storage, from));
		mkdirSync(dirname(to), { recursive: true });
		let db: DatabaseSync | undefined;
		try {
			// A reader of a WAL file waits for no writer, so a short wait is only for a file another program locks.
			db = new DatabaseSync(from, { readOnly: true, timeout: 2000 });
			// All pages in one step, so the copy is one moment of the file: the largest rate Node takes, as newer ones refuse -1.
			await backup(db, to, { rate: 2_147_483_647 });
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

// The .db files under `folder`, not through a link, as one may lead out of the storage or round in a loop; a folder that goes meanwhile is skipped.
function databaseFiles(folder: string): string[] {
	let entries: Dirent[];
	try {
		entries = readdirSync(folder, { withFileTypes: true });
	} catch {
		return [];
	}
	return entries.flatMap((entry) => (entry.isDirectory() ? databaseFiles(join(folder, entry.name)) : entry.isFile() && entry.name.endsWith(".db") ? [join(folder, entry.name)] : []));
}

// SQLite's result code for a file that is no database.
const notADatabase = 26;
