// The ports of a project's two processes on 127.0.0.1, the agents (agentx serve) and the web app: "ports" in agentx.json, which the CLI reads and
// the coordinator does not. agentx serve listens on the agents' port, agentx dev and agentx server send to both, and the project's deploy scripts get them.

import { envValues, isObject, resolved, variableOf } from "../../coordinator-runtime/project/config-values.js";
import { projectConfig } from "../../coordinator-runtime/project/project-config.js";

/** The ports of the project's agents and web app. */
export interface Ports {
	/** agentx serve's, where the tunnel and the server's proxy send `/services/*`. */
	agents: number;
	/** The web app's, where the server's proxy sends everything else. */
	web: number;
}

/** The ports of a project whose agentx.json leaves them out: 3000 is Next's own. */
export const defaultPorts = { agents: 3100, web: 3000 } as const;

/**
 * The ports of the project in `agentX`, from "ports" in agentx.json with its values: each a number, or a "$NAME" whose value is one, and the default
 * when left out or when its "$NAME" has no value. Throws when one is not a port from 1 to 65535, or both are the same.
 */
export function projectPorts(agentX: string): Ports {
	const config = projectConfig(agentX).ports;
	if (config === undefined) return { ...defaultPorts };
	if (!isObject(config)) throw new Error(`ports in agentx.json is ${JSON.stringify(config)}: it must be an object, such as { "agents": 3100, "web": 3000 }.`);
	const values = envValues(agentX);
	const [agents, web] = (["agents", "web"] as const).map((key) => {
		const value = resolved(config[key], values);
		if (value === undefined) return defaultPorts[key];
		// A "$NAME"'s value is text; Number alone would take "", "1e3" and "0x10".
		const port = typeof value === "number" ? value : typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : Number.NaN;
		if (Number.isInteger(port) && port >= 1 && port <= 65535) return port;
		const name = variableOf(config[key]);
		throw new Error(`ports.${key} in agentx.json is ${JSON.stringify(value)}${name ? `, the value of ${name}` : ""}: it must be a port, a whole number from 1 to 65535, such as ${defaultPorts[key]}.`);
	});
	if (agents === web) throw new Error(`ports.agents and ports.web in agentx.json are both ${agents}: the agents and the web app each need a port of their own.`);
	return { agents, web };
}
