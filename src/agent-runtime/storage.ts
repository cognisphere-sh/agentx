// Where an agent's runtime state is: its sessions, queue, working files and the like, never what it keeps for later, which is in its checked-in .pi/knowledge/.
// It lives in the project's central folder, agentx/storage/<agent>/, and the agent reaches it as storage/ in its own directory: a link, and in a sandbox a mount.
// So everything inside the agent says storage/, and the coordinator uses the central folder.

import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

/** The `agentx/` directory of the agent in `agentRoot`, which is agentx/agents/<name>. */
export const agentXOf = (agentRoot: string) => dirname(dirname(agentRoot));

/** The agent's state as the agent sees it: `storage/` in its directory. */
export const storageOf = (agentRoot: string) => join(agentRoot, "storage");

/** The agent's folder in the project's central storage, `agentx/storage/<agent>/`, which the coordinator uses. */
export const centralStorage = (agentRoot: string) => join(agentXOf(agentRoot), "storage", basename(agentRoot));

/** The agent's inbox folder, from its storage folder: `storageOf` inside the agent, `centralStorage` in the coordinator. */
export const inbox = (storage: string) => join(storage, "workspace", "inbox");

/**
 * Makes the agent's storage when it is missing, as in a new agent or a fresh clone: the central folder, and `storage/` linking to it.
 * A `storage/` already there, a link or a folder, is used as it is: in a sandbox it is the mount. Never moves or deletes one.
 */
export function ensureStorage(agentRoot: string): void {
	const storage = storageOf(agentRoot);
	if (existsSync(storage)) return;
	const central = centralStorage(agentRoot);
	// Its working files. A folder already there, when only the link was missing, is kept.
	mkdirSync(join(central, "workspace"), { recursive: true });
	// A link whose folder was missing now leads to it.
	if (!lstatSync(storage, { throwIfNoEntry: false })?.isSymbolicLink()) symlinkSync(relative(agentRoot, central), storage, "junction");
}

/**
 * Why the host cannot reach the agent's state, or undefined when it can: its `storage/` is the central folder, or is not there yet.
 * A `storage/` that is a folder of its own, as a sandbox's mount is, holds state the host does not see.
 */
export function storageProblem(agentRoot: string): string | undefined {
	const storage = storageOf(agentRoot);
	const central = centralStorage(agentRoot);
	if (!existsSync(storage) || (existsSync(central) && realpathSync(storage) === realpathSync(central))) return undefined;
	return `${storage} is not a link to ${central}, so the host cannot reach the agent's state. Move its contents there and remove it: agentx makes the link.`;
}

/** How often the agent's process writes its heartbeat. */
export const heartbeatMs = 10_000;

/** The agent's heartbeat file, in its storage folder `storage`: the agent's process writes the time to it while all its loops work. */
export const heartbeatFile = (storage: string) => join(storage, "heartbeat");

/** When the agent whose storage folder is `storage` last wrote its heartbeat, in milliseconds since 1970; 0 when it never did. */
export function lastBeat(storage: string): number {
	try {
		return Number(readFileSync(heartbeatFile(storage), "utf8"));
	} catch {
		return 0;
	}
}

/** What the coordinator tells a running agent, in its storage: go on, finish the running work and stop, or stop now; and when it last said so. */
export interface Control {
	state: "run" | "drain" | "stop";
	at: number;
}

/** How long an agent goes on without hearing from the coordinator, which writes the control file every few seconds: after that the coordinator is gone, and the agent stops. */
export const goneMs = 30_000;

const controlFile = (storage: string) => join(storage, "control.json");

/** Tells the agent whose storage folder is `storage` its `state`, now. Written beside and renamed, so the agent never reads half of it. */
export function writeControl(storage: string, state: Control["state"]): void {
	const file = controlFile(storage);
	writeFileSync(`${file}.new`, JSON.stringify({ state, at: Date.now() } satisfies Control));
	renameSync(`${file}.new`, file);
}

/** What the agent whose storage folder is `storage` is to do now: what the coordinator last said, or `stop` when it said nothing for `goneMs`, or never. */
export function control(storage: string): Control["state"] {
	try {
		const { state, at } = JSON.parse(readFileSync(controlFile(storage), "utf8")) as Control;
		return Date.now() - at > goneMs ? "stop" : state;
	} catch {
		return "stop";
	}
}
