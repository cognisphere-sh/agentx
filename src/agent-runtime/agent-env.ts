// The environment of an agent's processes. Pi, the router and the workflows all run with it, so they see the same keys, the same `agentx` and the same
// time zone.

import { existsSync, readFileSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import { parseEnv } from "node:util";
import { agentTimeZone } from "./time-zone.js";

/**
 * The environment of the agent's processes: Pi, its router and its workflows. Its agent directory is the project's agent-x/.pi (agent-x/agents/<name> -> agent-x/.pi):
 * one login and one Pi state for all agents of the project. The agent's own gitignored .env adds its variables, none of them a secret; the project's
 * agent-x/.env is the coordinator's, which no agent reads. A variable already in the environment wins, as a deployment sets it. The project's
 * commands come first on the PATH, so `agentx` is the one it pins.
 * `AGENTX_AGENT` names the agent, so that a command knows it runs inside one: `agentx-browser` is the agent's own, and the commands for people refuse. `TZ` is the agent's time
 * zone, when its settings name one, so that what its processes and the commands they run say of the time is in it.
 */
export function agentEnv(agentRoot: string): NodeJS.ProcessEnv {
	const agentX = join(agentRoot, "..", "..");
	const env = withEnvFile(agentEnvFile(agentRoot));
	const timeZone = agentTimeZone(agentRoot);
	return {
		...env,
		PATH: [join(agentX, "node_modules", ".bin"), env.PATH].filter(Boolean).join(delimiter),
		PI_CODING_AGENT_DIR: join(agentX, ".pi"),
		AGENTX_AGENT: basename(agentRoot),
		...(timeZone ? { TZ: timeZone } : {}),
	};
}

/** The agent's own env file, its keys: the only env file its processes read. */
export const agentEnvFile = (agentRoot: string) => join(agentRoot, ".env");

/** The variables the env file `file` sets, empty ones too; none when it is missing. */
export const readEnvFile = (file: string): NodeJS.Dict<string> => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {});

/** This process's environment, with the variables of the env file `file` that it does not set: a variable already in the environment wins, as a deployment sets it. */
export function withEnvFile(file: string): NodeJS.ProcessEnv {
	return { ...readEnvFile(file), ...process.env };
}
