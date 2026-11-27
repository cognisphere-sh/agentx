// What a project lacks to run, which `agentx dev` and `agentx server` get from a person before they start it: each agent's model login, without which
// they start nothing, and the values the services' config in agentx.json names as "$NAME", such as a key. The coordinator's API token is made. Without
// a terminal, a missing login stops them, and the missing keys are listed.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { readEnvFile } from "../../agent-runtime/agent-env.js";
import { hasModelLogin, logInToModel, modelProvider } from "../../agent-runtime/pi/model-login.js";
import { projectConfig } from "../../agent-runtime/project-config.js";
import { configVariables, variableOf } from "../../coordinator-runtime/config-values.js";
import type { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { answer } from "../confirmed.js";
import { templateText, variables } from "../template-sync.js";

// A value agentx/.env lacks, and what it is for.
interface Key {
	variable: string;
	why: string;
}

/** Logs the project in `agentX` in for each agent `coordinator` runs that lacks a login, else throws, and asks for each key the services' config lacks, which it writes into agentx/.env. */
export async function askSetup(agentX: string, coordinator: Coordinator): Promise<void> {
	const terminal = process.stdin.isTTY === true;
	const shown = (file: string) => relative(dirname(agentX), file);
	for (const { agent, root } of coordinator.agents) {
		const provider = modelProvider(root);
		if (provider === undefined) console.error(`Agent "${agent}" names no model provider (defaultProvider in its .pi/settings.json), so its login is not checked.`);
		else if (!(await hasModelLogin(root, provider))) {
			const missing = `Agent "${agent}" has no ${provider} login, so it cannot think.`;
			// Agents share the project's login, so the next agent with this provider is ready once this one logs in. Over SSH, no browser opens here.
			if (terminal) {
				console.log(`${missing} Log in:`);
				logInToModel(agentX, provider, process.env.SSH_CONNECTION ? ["--no-browser"] : []);
			}
			if (!terminal || !(await hasModelLogin(root, provider))) throw new Error(`${missing} Log in with agentx login ${provider}. Stopped: nothing was started.`);
		}
	}

	// The API token is the coordinator's own, which no person needs to choose: made for the variable agentx.json's apiToken names.
	const projectEnv = join(agentX, ".env");
	const token = variableOf(projectConfig(agentX).apiToken);
	if (token !== undefined && !process.env[token] && !readEnvFile(projectEnv)[token]) {
		setEnv(projectEnv, token, randomBytes(32).toString("hex"));
		console.log(`Made ${token}, the token of agentx serve's API, in ${shown(projectEnv)}.`);
	}

	for (const { variable, why } of missingKeys(agentX, projectEnv)) {
		if (!terminal) {
			console.error(`${variable} is not set in ${shown(projectEnv)}: ${why}`);
			continue;
		}
		console.log(`\n${why}`);
		const value = await answer(`${variable}, for ${shown(projectEnv)} (empty to skip): `);
		if (value === undefined) throw new Error("Stopped: nothing was started.");
		setEnv(projectEnv, variable, value);
	}
}

// The values the services' config in agentx.json names that neither the environment nor the env file `file` answers. A value answered empty, as when
// a person skipped it, is not asked again; a commented-out line is no answer.
function missingKeys(agentX: string, file: string): Key[] {
	const template = templateText("project/agentx/env");
	return configVariables(projectConfig(agentX))
		.filter(({ name, at }) => at.startsWith("services.") && !process.env[name] && !Object.hasOwn(readEnvFile(file), name))
		.map(({ name, at }) => ({ variable: name, why: explanation(template, name) ?? `The value of ${at} in agentx.json.` }));
}

// What the env template `template` says of the variable `variable`: the comment of its paragraph, without the commented-out line that names it.
function explanation(template: string, variable: string): string | undefined {
	const paragraph = template.split(/\n\s*\n/).find((text) => variables(text).has(variable));
	if (paragraph === undefined) return undefined;
	return paragraph
		.split("\n")
		.filter((line) => variables(line).size === 0)
		.map((line) => line.replace(/^#\s?/, "").trim())
		.filter(Boolean)
		.join(" ");
}

// Sets `variable` to `value` in the env file `file`: on the line that sets it or names it in a comment, else on a new line at the end.
function setEnv(file: string, variable: string, value: string): void {
	const text = existsSync(file) ? readFileSync(file, "utf8") : "";
	const line = new RegExp(`^#?\\s*${variable}=.*$`, "m");
	const set = `${variable}=${value}`;
	writeFileSync(file, line.test(text) ? text.replace(line, () => set) : `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${set}\n`);
}
