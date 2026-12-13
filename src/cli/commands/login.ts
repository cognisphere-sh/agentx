// `agentx login [<provider>] [--api-key] [--no-browser]`: logs the project in to a model provider, with Pi's own login, for all its agents.

import { join } from "node:path";
import { logInToModel, modelProvider } from "../model-login.js";
import { projectModels } from "../../coordinator-runtime/models/project-models.js";
import { agentFolders } from "../../coordinator-runtime/project/project-config.js";
import { projectAgentX } from "../project.js";

/**
 * Logs the project whose root, `agentx/` or `agentx/agents/` is `cwd` in to the provider `args` names, or to each provider its agents start with,
 * in this terminal; returns Pi's last exit status that is not 0, else 0.
 */
export function login(cwd: string, args: string[]): number {
	const agentX = projectAgentX(cwd);
	const flags = args.filter((arg) => arg.startsWith("-"));
	const named = args.filter((arg) => !arg.startsWith("-"));
	const models = named.length > 0 ? undefined : projectModels(agentX);
	const providers = named.length > 0 ? named : [...new Set(agentFolders(agentX).flatMap((agent) => modelProvider(join(agentX, "agents", agent), models) ?? []))];
	if (providers.length === 0 || named.length > 1 || flags.some((flag) => flag !== "--api-key" && flag !== "--no-browser")) {
		throw new Error("usage: agentx login [<provider>] [--api-key] [--no-browser]; without a provider, the provider each agent runs on");
	}
	return providers.map((provider) => logInToModel(agentX, provider, flags)).find((status) => status !== 0) ?? 0;
}
