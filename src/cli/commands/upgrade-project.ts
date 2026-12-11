// `agentx upgrade-project`: moves the project to the latest agentx, then brings the project and every agent up to that version's templates.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentFolders, configFile, projectConfig, saveProjectConfig } from "../../coordinator-runtime/project/project-config.js";
import { agentxDependency, agentxPackage, installedCli, projectAgentX, runCli } from "../project.js";
import { added, addConfigVariables, addMissingEnv, addMissingFile, addMissingKeys, addMissingLines, type Change, envFiles, printChanges, templateText, writeJson } from "../templates.js";

/**
 * Upgrades the project whose root, `agentx/` or `agentx/agents/` is `cwd`. When agentx/ pins a version other than the registry's latest, it installs
 * the latest and runs it to bring the files up to its own templates; otherwise it brings them up to this agentx's. Resolves to the exit status.
 */
export async function upgradeProject(cwd: string): Promise<number> {
	const agentX = projectAgentX(cwd);
	const pinned = String(agentxDependency(agentX));
	// A version from the registry, as init-project pins it, not a link to a checkout.
	const fromRegistry = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(pinned);
	const latest = fromRegistry ? pnpm(agentX, ["view", `${agentxPackage}@latest`, "version"]).trim() : pinned;
	if (latest !== pinned) {
		console.log(`Upgrading agentx ${pinned} to ${latest}.`);
		pnpm(agentX, ["add", "--save-exact", `${agentxPackage}@${latest}`], "inherit");
		// This copy has the old templates. The new one, now the latest, brings the files up to its own.
		return runCli(installedCli(agentX), ["upgrade-project"]);
	}
	console.log(fromRegistry ? `agentx ${pinned} is the latest.` : `agentx is pinned as ${pinned}, not a version from the registry: the files are brought up to the agentx installed.`);

	const config = projectConfig(agentX);
	// Not `models`: the template's would move every agent on another model to its default. A project without it runs each agent on its own.
	const { models: _, ...template } = JSON.parse(templateText("project/agentx/agentx.json")) as Record<string, unknown>;
	const keys = addMissingKeys(config, template);
	if (keys.length > 0) saveProjectConfig(agentX, config);
	const root = dirname(agentX);
	const gitignore = join(root, ".gitignore");
	const changes: Change[] = [
		...added(configFile(agentX), keys),
		...envFiles(agentX).flatMap((env) => [...added(env, addMissingEnv(env, templateText("project/agentx/env"))), ...added(env, addConfigVariables(env, config))]),
		...added(gitignore, addMissingLines(gitignore, templateText("project/gitignore"))),
		...addMissingFile(join(root, "pnpm-workspace.yaml"), "project/pnpm-workspace.yaml"),
		...addMissingFile(join(root, "web", "pnpm-workspace.yaml"), "project/web/pnpm-workspace.yaml"),
		...agentFolders(agentX).flatMap((name) => upgradeAgent(join(agentX, "agents", name))),
	];
	printChanges(cwd, changes);
	return 0;
}

/**
 * Brings the agent in `root` up to the agent template: adds to `.pi/settings.json` each `agentx` setting it lacks, with the template's value; moves each
 * Pi package it lists that the template pins too to the template's version; and adds to its `.env` each key the template has and it does not name.
 */
function upgradeAgent(root: string): Change[] {
	const file = join(root, ".pi", "settings.json");
	const settings = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
	const template = JSON.parse(templateText("agent/.pi/settings.json")) as { agentx: Record<string, unknown>; packages: string[] };
	// Only agentx's own settings come back: Pi's, such as which packages to load, are the developer's to keep or drop.
	const changes = added(file, addMissingKeys(settings, { agentx: template.agentx }));
	if (Array.isArray(settings.packages)) {
		settings.packages = settings.packages.map((source: unknown) => {
			const pinned = typeof source === "string" ? template.packages.find((other) => packageName(other) === packageName(source) && other !== source) : undefined;
			if (pinned === undefined) return source;
			changes.push([file, `${source} -> ${pinned}`]);
			return pinned;
		});
	}
	if (changes.length > 0) writeJson(file, settings);
	return changes;
}

// A Pi package source without its version: npm:@scope/name@1.2.3 -> npm:@scope/name, git:github.com/a/b@v1 -> git:github.com/a/b.
const packageName = (source: string) => source.replace(/@[^@/]*$/, "");

// Runs pnpm with `args` in `dir`, and returns what it printed; with `inherit`, it prints to this terminal. Throws why it failed.
function pnpm(dir: string, args: string[], output: "pipe" | "inherit" = "pipe"): string {
	const result = spawnSync("pnpm", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", output, output] });
	if (result.error !== undefined || result.status !== 0) {
		throw new Error(`pnpm ${args.join(" ")} failed in ${dir}${result.error ? `: ${result.error.message}` : result.stderr ? `:\n${result.stderr.trim()}` : "."}`);
	}
	return result.stdout ?? "";
}
