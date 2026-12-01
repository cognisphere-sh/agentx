// What a project lacks to run, which `agentx dev` and `agentx server` settle before they start it: each agent's model login, without which they start
// nothing, and the coordinator's API token, which they make. Without a terminal, a missing login stops them.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { hasModelLogin, logInToModel, modelProvider, templateProvider } from "../model-login.js";
import { projectConfig } from "../../coordinator-runtime/project/project-config.js";
import { readEnvFile, variableOf } from "../../coordinator-runtime/project/config-values.js";
import type { Coordinator } from "../../coordinator-runtime/coordinator.js";

/** Logs the project in `agentX` in for each agent `coordinator` runs that lacks a login, else throws, and makes the API token in agentx/.env when it has none. */
export async function askSetup(agentX: string, coordinator: Coordinator): Promise<void> {
	const terminal = process.stdin.isTTY === true;
	const shown = (file: string) => relative(dirname(agentX), file);
	const agents = coordinator.agents.map(({ agent, root }) => ({ agent, root, provider: modelProvider(root) }));
	// The agents that name a provider come first: one that names none runs on any login, also the one made for them.
	agents.sort((a, b) => Number(a.provider === undefined) - Number(b.provider === undefined));
	for (const { agent, root, provider } of agents) {
		if (await hasModelLogin(root, provider)) continue;
		// With no provider named and no login at all, the login is to the provider a new agent names.
		const login = provider ?? templateProvider();
		const missing = `Agent "${agent}" has no ${provider ?? "model"} login, so it cannot think.`;
		// Agents share the project's login, so the next agent with this provider is ready once this one logs in. Over SSH, no browser opens here.
		if (terminal) {
			console.log(`${missing} Log in:`);
			logInToModel(agentX, login, process.env.SSH_CONNECTION ? ["--no-browser"] : []);
		}
		if (!terminal || !(await hasModelLogin(root, provider))) throw new Error(`${missing} Log in with agentx login ${login}. Stopped: nothing was started.`);
	}

	// The API token is the coordinator's own, which no person needs to choose: made for the variable agentx.json's apiToken names.
	const projectEnv = join(agentX, ".env");
	const token = variableOf(projectConfig(agentX).apiToken);
	if (token !== undefined && !process.env[token] && !readEnvFile(projectEnv)[token]) {
		setEnv(projectEnv, token, randomBytes(32).toString("hex"));
		console.log(`Made ${token}, the token of agentx serve's API, in ${shown(projectEnv)}.`);
	}
}

// Sets `variable` to `value` in the env file `file`: on the line that sets it or names it in a comment, else on a new line at the end.
function setEnv(file: string, variable: string, value: string): void {
	const text = existsSync(file) ? readFileSync(file, "utf8") : "";
	const line = new RegExp(`^#?\\s*${variable}=.*$`, "m");
	const set = `${variable}=${value}`;
	writeFileSync(file, line.test(text) ? text.replace(line, () => set) : `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${set}\n`);
}
