// The agents a service's config names, services.<name>.agents in agentx.json, each with its entry, such as the db service's grants and the pages
// service's agents. An agent the coordinator does not run is a mistake of the config, so the service is off and says so.

import { isObject } from "../../project/config-values.js";

/**
 * The entries of services.`service`.agents in `config`, each with where it is in agentx.json, for an error about it. Throws when `agents` is not
 * `{ "<agent>": <shape> }`, or names an agent not in `running`, those agentx serve runs.
 */
export function agentEntries(service: string, config: unknown, running: string[], shape: string): { agent: string; entry: unknown; where: string }[] {
	const { agents = {} } = isObject(config) ? config : {};
	if (!isObject(agents)) throw new Error(`services.${service} needs "agents": { "<agent>": ${shape} }.`);
	return Object.entries(agents).map(([agent, entry]) => {
		const where = `services.${service}.agents.${agent} in agentx.json`;
		if (!running.includes(agent)) throw new Error(`${where} names an agent agentx serve does not run.`);
		return { agent, entry, where };
	});
}
