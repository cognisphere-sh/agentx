// A file a caller names in a call to a service, such as one an agent sends with an event or uploads. The coordinator can read every file of the host
// and the agent, in a sandbox, cannot: so a service takes only a file inside the caller's own folders, wherever a link on the way leads.

import { existsSync, realpathSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { ServiceAgent } from "../../agents/agent.js";

/** The real path of the file `path`, from the agent's directory, which `agent` names in a call. Throws when it is no file, or lies outside the agent's directory and storage. */
export const agentFile = (agent: ServiceAgent, path: string): string => fileIn([agent.root, agent.storage], path, "the agent's directory and storage");

/** The real path of the file `path`, from the first of `folders`. Throws when it is no file, or lies outside every one of `folders`, which `where` names. */
export function fileIn(folders: string[], path: string, where: string): string {
	let real: string;
	try {
		real = realpathSync(resolve(folders[0], path));
	} catch {
		throw new Error(`${path} is not a file.`);
	}
	if (!statSync(real).isFile()) throw new Error(`${path} is not a file.`);
	const inside = folders.some((folder) => existsSync(folder) && real.startsWith(realpathSync(folder) + sep));
	if (!inside) throw new Error(`${path} is outside ${where}, so a service does not read it.`);
	return real;
}
