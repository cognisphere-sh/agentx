// A service's config as the coordinator gives it: its entry in "services" of agentx.json, what is the project's, with "agents", each agent's own
// block for the service, agents.<agent>.services.<service>. So one entry of "agents" holds all of an agent, and a service finds all its agents in
// its config. The api service's are per API: each API under services.api gets "agents" from agents.<agent>.services.api.<api>.

import { isObject } from "./config-values.js";
import type { ProjectConfig } from "./project-config.js";

/**
 * The config of `service` in `config`: services.<service>, with "agents" gathered from the agents' blocks; for api, each API's; `{}` when "services"
 * does not list it. Throws, so the service is off, when agentx.json lists its agents under "services", where they no longer go.
 */
export function serviceConfig(config: ProjectConfig, service: string): unknown {
	const services = servicesOf(config);
	if (!Object.hasOwn(services, service)) return {};
	const own = services[service] ?? {};
	if (!isObject(own)) return own;
	if (service !== "api") {
		if (Object.hasOwn(own, "agents")) throw new Error(moved(`services.${service}`));
		return { ...own, agents: blocksFor(config, (blocks) => ownValue(blocks, service)) };
	}
	return Object.fromEntries(
		Object.entries(own).map(([api, entry]) => {
			if (!isObject(entry)) return [api, entry];
			if (Object.hasOwn(entry, "agents")) throw new Error(moved(`services.api.${api}`));
			return [api, { ...entry, agents: blocksFor(config, (blocks) => ownValue(ownValue(blocks, "api"), api)) }];
		}),
	);
}

/**
 * Why each block of an agent in `config` that no service reads is not read: one for a service of agentx's that keeps nothing for an agent, one for a
 * service "services" does not list, or one for an API services.api does not.
 */
export function blocksNotRead(config: ProjectConfig): string[] {
	const services = servicesOf(config);
	return Object.entries(config.agents).flatMap(([agent, entry]) => {
		const blocks = ownValue(entry, "services");
		const at = `agents.${agent}.services`;
		if (blocks === undefined) return [];
		if (!isObject(blocks)) return [`${at} in agentx.json is not read: it is { "<service>": <the agent's block for it> }.`];
		return Object.entries(blocks).flatMap(([service, block]) => {
			if (noAgentSettings.includes(service)) return [`${at}.${service} in agentx.json is not read: the ${service} service has no settings of an agent.`];
			if (!Object.hasOwn(services, service)) return [`${at}.${service} in agentx.json is not read: "services" does not list "${service}"; list it there, as "${service}": {}.`];
			if (service !== "api") return [];
			if (!isObject(block)) return [`${at}.api in agentx.json is not read: it is { "<api>": { "paths"?, "methods"? } }.`];
			return Object.keys(block).flatMap((api) => (ownValue(services.api, api) === undefined ? [`${at}.api.${api} in agentx.json is not read: services.api lists no API "${api}".`] : []));
		});
	});
}

// agentx's services that keep nothing for one agent, so no block for one is read, whether "services" lists it or not. A project's own service
// cannot take their names.
const noAgentSettings = ["relay", "scheduler", "webhooks", "bucket"];

// "services" of `config`, or none when it is not an object, which the coordinator logs.
const servicesOf = (config: ProjectConfig) => (isObject(config.services) ? config.services : {});

// The value of `key` in `value`, when that is an object with it as its own key, and not one its prototype has, such as "constructor".
const ownValue = (value: unknown, key: string): unknown => (isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined);

// The block `blockOf` takes from each agent's blocks in `config`, by agent, for the agents that have one.
function blocksFor(config: ProjectConfig, blockOf: (blocks: unknown) => unknown): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(config.agents).flatMap(([agent, entry]) => {
			const block = blockOf(ownValue(entry, "services"));
			return block === undefined ? [] : [[agent, block]];
		}),
	);
}

// Why the agents listed at `at` in agentx.json, such as services.db, are not read, and where they go.
const moved = (at: string) => `${at}.agents in agentx.json is no longer read: move each agent's entry to its own block, agents.<agent>.${at}, then delete ${at}.agents.`;
