// The project's models: `models` in agentx.json, the models it enables and the default an agent falls back to (contract/agent-config.ts); and a model
// id a person adds for a provider whose list in Pi lacks it, in agentx/.pi/models.json, which every agent's Pi reads, as it is Pi's agent directory.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { isProjectModels, type ProjectModels } from "../../contract/agent-config.js";
import { isObject } from "../project/config-values.js";
import { writePrivate } from "../project/private-file.js";
import { configFile, projectConfig, saveProjectConfig } from "../project/project-config.js";


/** Pi's agent directory of the project whose `agentx/` is `agentX`: its logins, its added models, its device id. */
export const piAgentDir = (agentX: string) => join(agentX, ".pi");

/** Pi's models and logins as an agent of the project has them, read now: a login or a model added since is in it. */
export const piModels = (agentX: string) => ModelRuntime.create({ authPath: join(piAgentDir(agentX), "auth.json"), modelsPath: modelsFile(agentX) });

const modelsFile = (agentX: string) => join(piAgentDir(agentX), "models.json");

/** `models` in the agentx.json of the project in `agentX`; undefined when it sets none, or when it is not right, which is logged, so agents run on their own model. */
export function projectModels(agentX: string): ProjectModels | undefined {
	const { models } = projectConfig(agentX);
	if (models === undefined) return undefined;
	if (isProjectModels(models)) return { enabled: [...models.enabled], default: models.default };
	console.error(`${configFile(agentX)}: "models" must be { "enabled": ["<provider>/<model id>", ...], "default": one of them }; it is left out, so each agent runs on its own model.`);
	return undefined;
}

/** Writes `models` into the project's agentx.json, read again first, so the rest of it stays as it is in the file. */
export function saveProjectModels(agentX: string, models: ProjectModels): void {
	saveProjectConfig(agentX, { ...projectConfig(agentX), models });
}

/** Adds the model `id` to `provider` in agentx/.pi/models.json, with Pi's defaults for the rest. Throws when the file is there and is not a JSON object. */
export function addModelId(agentX: string, provider: string, id: string): void {
	const file = modelsFile(agentX);
	const config = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as unknown) : {};
	if (!isObject(config)) throw new Error(`${file} is not a JSON object.`);
	const providers = ((config as { providers?: Record<string, { models?: { id: string }[] }> }).providers ??= {});
	const entry = (providers[provider] ??= {});
	const models = (entry.models ??= []);
	if (!models.some((model) => model.id === id)) models.push({ id });
	// Written beside and moved over, as agents' Pi processes read it at any time.
	writePrivate(file, config);
}
