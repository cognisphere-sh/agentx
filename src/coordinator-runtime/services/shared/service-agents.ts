// The agents a service's config names in "agents", each with its block for the service, agents.<agent>.services.<name> in agentx.json, such as the db
// service's grants and the pages service's agents. An agent the coordinator does not run is a mistake of the config, so the service is off and says so.

import { isObject } from "../../project/config-values.js";

/**
 * The entries of "agents" in `config`, the config of `service`, each with where it is in agentx.json, for an error about it. Throws when one names an
 * agent not in `running`, those agentx serve runs.
 */
export function agentEntries(service: string, config: unknown, running: string[]): { agent: string; entry: unknown; where: string }[] {
	// An object, as the coordinator gathers it, or none when "services" does not list the service.
	const { agents } = isObject(config) ? config : {};
	return Object.entries(isObject(agents) ? agents : {}).map(([agent, entry]) => {
		const where = `agents.${agent}.services.${service} in agentx.json`;
		if (!running.includes(agent)) throw new Error(`${where} names an agent agentx serve does not run.`);
		return { agent, entry, where };
	});
}
