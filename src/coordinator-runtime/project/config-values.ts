// The values agentx.json names with "$NAME" in place of a value of its own: what differs from one deployment to the next, such as the project's
// address, and every secret, so that the checked-in file holds neither. Each comes from the coordinator's environment or agentx/.env, the first
// that has one; an empty one is none.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { type ProjectConfig, projectConfig, publicUrlVariable } from "./project-config.js";

/** The variable that the config value `value` names, `NAME` for "$NAME"; undefined for a value of its own. */
export const variableOf = (value: unknown): string | undefined => (typeof value === "string" ? /^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(value)?.[1] : undefined);

/** The variables the env file `file` sets, empty ones too; none when it is missing. */
export const readEnvFile = (file: string): NodeJS.Dict<string> => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {});

/** The values of the environment and of agentx/.env in `agentX`, which only the coordinator reads; the environment wins, and an empty one is none. */
export function envValues(agentX: string): Record<string, string> {
	return Object.fromEntries(Object.entries({ ...readEnvFile(join(agentX, ".env")), ...process.env }).filter((entry): entry is [string, string] => Boolean(entry[1])));
}

/** `config` with each "$NAME" in its objects and lists replaced by its value in `values`, and left out where it has none. */
export function resolved(config: unknown, values: Record<string, string>): unknown {
	const name = variableOf(config);
	if (name !== undefined) return values[name];
	if (Array.isArray(config)) return config.map((item) => resolved(item, values)).filter((item) => item !== undefined);
	if (!isObject(config)) return config;
	return Object.fromEntries(Object.entries(config).map(([key, value]) => [key, resolved(value, values)]).filter(([, value]) => value !== undefined));
}

/** Each variable that `config`, agentx.json or a part of it, names, once, with where, as a dotted path. */
export function configVariables(config: Partial<ProjectConfig>): { name: string; at: string }[] {
	const all = variablesIn(config, "");
	return all.filter(({ name }, at) => all.findIndex((other) => other.name === name) === at);
}

/**
 * The project's public address in `agentX`, without a slash at its end: `AGENTX_PUBLIC_URL` when the environment sets it, an empty one meaning none, as
 * `agentx dev` sets it to its tunnel's address; else `publicUrl` in agentx.json, with its "$NAME" from the environment or agentx/.env.
 */
export function publicUrl(agentX: string): string | undefined {
	const url = process.env[publicUrlVariable] ?? resolved(projectConfig(agentX).publicUrl, envValues(agentX));
	return typeof url === "string" && url !== "" ? url.replace(/\/$/, "") : undefined;
}

/**
 * The web app's database in `agentX`, a postgres:// URL: `database` in agentx.json, with its "$NAME" from `values`, by default the environment and
 * agentx/.env; undefined for the SQLite file.
 */
export function databaseUrl(agentX: string, values = envValues(agentX)): string | undefined {
	const url = resolved(projectConfig(agentX).database, values);
	return typeof url === "string" && url !== "" ? url : undefined;
}

// Each variable that `config` names in its objects and lists, with where, as a dotted path with each item's index, such as `chats[1]`.
function variablesIn(config: unknown, at: string): { name: string; at: string }[] {
	const name = variableOf(config);
	if (name !== undefined) return [{ name, at }];
	if (Array.isArray(config)) return config.flatMap((item, index) => variablesIn(item, `${at}[${index}]`));
	return isObject(config) ? Object.entries(config).flatMap(([key, value]) => variablesIn(value, at === "" ? key : `${at}.${key}`)) : [];
}

/** Whether `value` is a JSON object, not a list or null. */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The value of `key` in `value`, when that is an object with it as its own key: never one every object has, such as `constructor`, which an agent may be named. */
export function ownValue<Value>(value: Record<string, Value> | undefined, key: string): Value | undefined;
export function ownValue(value: unknown, key: string): unknown;
export function ownValue(value: unknown, key: string): unknown {
	return isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}
