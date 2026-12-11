// An agent's model login, for the commands that check it or make it: whether Pi has one for the agent's provider (`auth check`), or for any provider
// when the agent names none (`--list-models`), and logging in (`auth login`), each with the project's Pi agent directory, as the agent runs Pi.

import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ownModel, piCli } from "../agent-runtime/pi/pi-runner.js";
import { modelToRun, splitModel } from "../contract/agent-config.js";
import { projectModels } from "../coordinator-runtime/models/project-models.js";
import { agentXOf } from "../coordinator-runtime/project/project-config.js";
import { templateText } from "./templates.js";

/**
 * The provider the agent's Pi starts with. When the project sets its models, that of the model the agent runs on: its own when enabled, else the
 * default. Otherwise `defaultProvider` in its .pi/settings.json, else in the project's agentx/.pi/settings.json; undefined when neither names one.
 * A file that cannot be read names none: Pi says what is wrong with it when the agent runs.
 */
export function modelProvider(agentRoot: string): string | undefined {
	let models;
	try {
		models = projectModels(agentXOf(agentRoot));
	} catch {
		// No agentx.json to read: the agent's own settings say.
	}
	if (models !== undefined) return splitModel(modelToRun(ownModel(agentRoot), models) ?? "")?.provider;
	for (const file of [join(agentRoot, ".pi", "settings.json"), join(agentXOf(agentRoot), ".pi", "settings.json")]) {
		const provider = settingOf(file);
		if (typeof provider === "string" && provider !== "") return provider;
	}
	return undefined;
}

// `defaultProvider` in the Pi settings file `file`; undefined when it is missing or is not JSON.
function settingOf(file: string): unknown {
	try {
		return (JSON.parse(readFileSync(file, "utf8")) as { defaultProvider?: unknown } | null)?.defaultProvider;
	} catch {
		return undefined;
	}
}

/** The provider the agent template names, which a new agent starts with: the one to log in to when an agent names none and the project has no login. */
export const templateProvider = (): string => (JSON.parse(templateText("agent/.pi/settings.json")) as { defaultProvider: string }).defaultProvider;

/**
 * Whether Pi has a login or a key for `provider` where the agent runs, or for any provider when the agent names none, as it then runs on any.
 * Pi refreshes an expired login on the way.
 */
export function hasModelLogin(agentRoot: string, provider: string | undefined): Promise<boolean> {
	return new Promise((resolve) => {
		// Pi has no check for any provider. It lists the models it has a login for, and with none says so on stdout, with status 0 either way.
		const args = provider === undefined ? ["--list-models"] : ["auth", "check", "--provider", provider];
		const check = spawn(process.execPath, [piCli, ...args], { cwd: agentRoot, env: { ...process.env, PI_CODING_AGENT_DIR: join(agentXOf(agentRoot), ".pi") }, stdio: ["ignore", "pipe", "ignore"] });
		let output = "";
		check.stdout.on("data", (chunk: Buffer) => (output += chunk));
		check.on("error", () => resolve(false));
		check.on("close", (code) => resolve(code === 0 && !output.startsWith("No models available")));
	});
}

/**
 * Logs the project whose `agentx/` is `agentX` in to `provider` with Pi's own `auth login`, in this terminal, and returns Pi's exit status. The login
 * is kept in the project's agentx/.pi, which every agent of it uses. `flags` are Pi's own: `--api-key`, to save a key, and `--no-browser`.
 */
export function logInToModel(agentX: string, provider: string, flags: string[]): number {
	const env = { ...process.env, PI_CODING_AGENT_DIR: join(agentX, ".pi") };
	return spawnSync(process.execPath, [piCli, "auth", "login", provider, ...flags], { cwd: agentX, stdio: "inherit", env }).status ?? 1;
}
