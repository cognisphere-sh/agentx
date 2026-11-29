// An agent's model login, for the commands that check it or make it: whether Pi has one for the agent's provider (`auth check`), and logging in
// (`auth login`), each with the project's Pi agent directory, as the agent runs Pi.

import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { piCli } from "../agent-runtime/pi/pi-runner.js";
import { agentXOf } from "../coordinator-runtime/project/project-config.js";

/**
 * The provider the agent's Pi starts with: `defaultProvider` in its .pi/settings.json, else in the project's agentx/.pi/settings.json; undefined when
 * neither names one. A file that cannot be read names none: Pi says what is wrong with it when the agent runs.
 */
export function modelProvider(agentRoot: string): string | undefined {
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

/** Whether Pi has a login or a key for `provider` where the agent runs. Pi refreshes an expired login on the way. */
export function hasModelLogin(agentRoot: string, provider: string): Promise<boolean> {
	return new Promise((resolve) => {
		const check = spawn(process.execPath, [piCli, "auth", "check", "--provider", provider], { cwd: agentRoot, env: { ...process.env, PI_CODING_AGENT_DIR: join(agentXOf(agentRoot), ".pi") }, stdio: "ignore" });
		check.on("error", () => resolve(false));
		check.on("exit", (code) => resolve(code === 0));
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
