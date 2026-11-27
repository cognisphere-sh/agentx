// Finds the project a command runs in and the agentx CLI it pins, and runs that CLI, so any `agentx` can hand over to it.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** agentx's npm package, which a project's agentx/ lists in its dependencies. */
export const agentxPackage = "@cognisphere-sh/agentx";

/** The CLI entry file of the agentx installed in the package `pinning`, such as a project's agentx/. */
export const installedCli = (pinning: string) => join(pinning, "node_modules", agentxPackage, "dist", "cli", "agentx.js");

// The `agentx/` directory, the package that pins agentx, of the project whose root, `agentx/` or `agentx/agents/` is `cwd`; undefined elsewhere.
const findAgentX = (cwd: string) => [join(cwd, "agentx"), cwd, ...(basename(cwd) === "agents" ? [dirname(cwd)] : [])].find((dir) => agentxDependency(dir) !== undefined);

/** The `agentx/` directory of the project whose root, `agentx/` or `agentx/agents/` is `cwd`. Throws otherwise, so that a command does not act on some other folder. */
export function projectAgentX(cwd: string): string {
	const agentX = findAgentX(cwd);
	if (!agentX) throw new Error(`${cwd} is not a project's root, its agentx/ or its agentx/agents/ directory. Run this in one of them.`);
	return agentX;
}

/** The CLI entry file of the agentx that the project `cwd` is in pins; undefined outside a project or if it is this copy. Throws if the project has not installed it. */
export function pinnedCli(cwd: string): string | undefined {
	const agentX = findAgentX(cwd);
	if (!agentX) return undefined;
	const cli = installedCli(agentX);
	// Running this copy instead would start another agentx version, with its own Pi.
	if (!existsSync(cli)) throw new Error(`agentx is not installed in ${agentX}, which pins it. Run pnpm install in the project root.`);
	return realpathSync(cli) === realpathSync(fileURLToPath(new URL("agentx.js", import.meta.url))) ? undefined : cli;
}

/** What the package in `dir` lists for agentx in its dependencies, such as `0.1.0` or `link:../agentx`; undefined when it lists nothing or has no package.json. */
export function agentxDependency(dir: string): string | undefined {
	const packagePath = join(dir, "package.json");
	const dependencies: Record<string, string> = existsSync(packagePath) ? (JSON.parse(readFileSync(packagePath, "utf8")).dependencies ?? {}) : {};
	return dependencies[agentxPackage];
}

/** Runs the agentx CLI `cli` with `args` in this terminal, and resolves to its exit status. */
export async function runCli(cli: string, args: string[]): Promise<number> {
	const copy = spawn(process.execPath, [cli, ...args], { stdio: "inherit" });
	// A terminal's Ctrl-C reaches the copy too, which decides what it means, as the agent's process lets running work finish.
	// Ignored here, this process waits for that copy instead of ending first.
	process.on("SIGINT", () => {});
	// A SIGTERM sent to this process alone, as by `kill` or a process manager, is passed on, so the copy never runs on by itself.
	process.on("SIGTERM", () => copy.kill("SIGTERM"));
	const [code] = await once(copy, "exit");
	return code ?? 1;
}
