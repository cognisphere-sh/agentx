// A file an agent names in a call to a service, such as one to send with an event or to upload. The coordinator can read every file of the host and
// the agent, in a sandbox, cannot: so a service takes only a file inside the agent's own directory or storage, wherever a link on the way leads.

import { realpathSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { ServiceAgent } from "../../agents/agent.js";

/** The real path of the file `path`, from the agent's directory, which `agent` names in a call. Throws when it is no file, or lies outside the agent's directory and storage. */
export function agentFile(agent: ServiceAgent, path: string): string {
	let real: string;
	try {
		real = realpathSync(resolve(agent.root, path));
	} catch {
		throw new Error(`${path} is not a file.`);
	}
	if (!statSync(real).isFile()) throw new Error(`${path} is not a file.`);
	const inside = [agent.root, agent.storage].some((folder) => real.startsWith(realpathSync(folder) + sep));
	if (!inside) throw new Error(`${path} is outside the agent's directory and storage, so a service does not read it.`);
	return real;
}
