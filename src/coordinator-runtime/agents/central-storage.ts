// The project's central storage, agentx/storage/<agent>/, where every agent's state is, and the link through which an agent reaches its own as
// storage/ in its directory. The coordinator makes both and uses the central folder; in a sandbox the agent's storage/ is a mount of it.

import { existsSync, mkdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { storageOf } from "../../contract/agent-config.js";
import { agentXOf } from "../project/project-config.js";

/** The storage of the agent in `agentRoot` as the coordinator sees it: `agentx/storage/<agent>/`. */
export const centralStorage = (agentRoot: string) => join(agentXOf(agentRoot), "storage", basename(agentRoot));

/** Makes the agent's storage when it is missing, as for a new agent or a fresh clone: the central folder, and `storage/` linking to it. One already there is used as it is. */
export function ensureStorage(agentRoot: string): void {
	const storage = storageOf(agentRoot);
	if (existsSync(storage)) return;
	const central = centralStorage(agentRoot);
	mkdirSync(join(central, "workspace"), { recursive: true });
	// A link that leads nowhere, as after the agent's folder and its central folder were both renamed, is made again.
	rmSync(storage, { force: true });
	symlinkSync(relative(agentRoot, central), storage);
}

/**
 * Makes the agent's storage when it is missing, and whether its storage/ is the central folder the coordinator reads. One that is a folder of its
 * own holds state the coordinator does not see: it is reported, and the agent not run, as the coordinator would never see its heartbeat.
 */
export function usesCentralStorage(agentRoot: string): boolean {
	ensureStorage(agentRoot);
	const storage = storageOf(agentRoot);
	const central = centralStorage(agentRoot);
	if (existsSync(central) && realpathSync(storage) === realpathSync(central)) return true;
	console.error(`${storage} is not a link to ${central}, so the host cannot reach the agent's state. Move its contents there and remove it: agentx makes the link. The agent is not run.`);
	return false;
}
