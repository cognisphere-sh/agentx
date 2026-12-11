// An agent's model login, for the commands that check it or make it: whether Pi has one for the agent's provider (`auth check`), or for any provider
// when the agent names none (`--list-models`), and logging in (`auth login`), each with the project's Pi agent directory, as the agent runs Pi.

import { spawn, spawnSync } from "node:child_process";
import { ownModel, ownSettings, piCli } from "../agent-runtime/pi/pi-runner.js";
import { modelToRun, type ProjectModels, splitModel } from "../contract/agent-config.js";
import { piAgentDir } from "../coordinator-runtime/models/project-models.js";
import { agentXOf } from "../coordinator-runtime/project/project-config.js";
import { templateText } from "./templates.js";

/**
 * The provider the agent's Pi starts with. When the project sets its `models`, that of the model the agent runs on: its own when enabled, else the
 * default. Otherwise its own, as Pi takes it; undefined when it names none.
 */
export function modelProvider(agentRoot: string, models: ProjectModels | undefined): string | undefined {
	const piDir = piAgentDir(agentXOf(agentRoot));
	return models === undefined ? ownSettings(agentRoot, piDir).provider : splitModel(modelToRun(ownModel(agentRoot, piDir), models))?.provider;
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
		const check = spawn(process.execPath, [piCli, ...args], { cwd: agentRoot, env: { ...process.env, PI_CODING_AGENT_DIR: piAgentDir(agentXOf(agentRoot)) }, stdio: ["ignore", "pipe", "ignore"] });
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
	const env = { ...process.env, PI_CODING_AGENT_DIR: piAgentDir(agentX) };
	return spawnSync(process.execPath, [piCli, "auth", "login", provider, ...flags], { cwd: agentX, stdio: "inherit", env }).status ?? 1;
}
