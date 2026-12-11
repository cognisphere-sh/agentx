// The coordinator's API token, which `agentx dev` and `agentx server` make before they start a project that has none. They ask for no model
// login: the project starts without one, an admin signs it in from the web app, and agentx serve says which agent lacks one.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { projectConfig } from "../../coordinator-runtime/project/project-config.js";
import { readEnvFile, variableOf } from "../../coordinator-runtime/project/config-values.js";

/** Makes the API token in agentx/.env of the project in `agentX` when it has none. */
export function makeApiToken(agentX: string): void {
	const shown = (file: string) => relative(dirname(agentX), file);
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
