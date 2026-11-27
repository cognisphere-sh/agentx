// `agentx upgrade-project`: moves the project to the latest agentx, then brings the project and every agent up to that version's templates.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentFolders, configFile, type ProjectConfig, projectConfig, saveProjectConfig } from "../../agent-runtime/project-config.js";
import { projectAgentX } from "../agent-root.js";
import { writeJson } from "../copy-template.js";
import { agentxDependency, agentxPackage, installedCli, runCli } from "../pinned-cli.js";
import { added, addConfigVariables, addMissingEnv, addMissingKeys, addMissingLines, type Change, printChanges, templateText } from "../template-sync.js";
import { telegramToken } from "./init-agent.js";
import { upgradeAgentFiles } from "./upgrade-agent.js";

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
	const named = nameSecrets(config);
	const keys = addMissingKeys(config, JSON.parse(templateText("project/agentx/agentx.json")));
	const moved = moveComposioSettings(agentX, config);
	const env = join(agentX, ".env");
	const dropped = dropComposioWebhookSecret(agentX, config, env);
	if (named.length + keys.length + moved.length + dropped.length > 0) saveProjectConfig(agentX, config);
	const gitignore = join(dirname(agentX), ".gitignore");
	const changes: Change[] = [
		...named.map((path): Change => [configFile(agentX), `named the variable of ${path} with "$"`]),
		...added(configFile(agentX), keys),
		...moved,
		...dropped,
		...added(env, addMissingEnv(env, templateText("project/agentx/env"))),
		...added(env, addConfigVariables(env, config)),
		...added(gitignore, addMissingLines(gitignore, templateText("project/gitignore"))),
		...agentFolders(agentX).flatMap((name) => upgradeAgentFiles(join(agentX, "agents", name))),
	];
	printChanges(cwd, changes);
	return 0;
}

// Names with "$NAME" the secrets that an agentx.json of an earlier agentx gives by a variable's name alone, so they keep their values: each Telegram
// bot's token, TELEGRAM_BOT_TOKEN_<AGENT>, and each API's `auth.secret`, an API_SECRET_ variable. Returns the paths it changed.
function nameSecrets(config: ProjectConfig): string[] {
	const changed: string[] = [];
	const { telegram, api } = (config.services ?? {}) as { telegram?: { agents?: Record<string, unknown> }; api?: Record<string, { auth?: { secret?: unknown } }> };
	for (const [agent, entry] of Object.entries(telegram?.agents ?? {})) {
		if (typeof entry !== "object" || entry === null || Object.hasOwn(entry, "botToken")) continue;
		(entry as Record<string, unknown>).botToken = telegramToken(agent);
		changed.push(`services.telegram.agents.${agent}.botToken`);
	}
	for (const [name, entry] of Object.entries(api ?? {})) {
		const auth = entry?.auth;
		if (auth === undefined || typeof auth.secret !== "string" || !/^API_SECRET_\w+$/.test(auth.secret)) continue;
		auth.secret = `$${auth.secret}`;
		changed.push(`services.api.${name}.auth.secret`);
	}
	return changed;
}

// Moves each listed agent's Composio settings of an earlier agentx, `agentx.composio` in its .pi/settings.json, to its entry in agentx.json, where the
// Composio service reads them; a value the entry has stays. The user id must move as it is: another one would lose the agent's connected accounts.
// Settings without one gave the agent no Composio, and an entry needs one, so they stay. Runs after the template's keys are added, its
// services.composio.agents among them.
function moveComposioSettings(agentX: string, config: ProjectConfig): Change[] {
	const changes: Change[] = [];
	const { agents } = (config.services as { composio: { agents: Record<string, object> } }).composio;
	for (const name of agentFolders(agentX).filter((folder) => Object.hasOwn(config.agents, folder))) {
		const file = join(agentX, "agents", name, ".pi", "settings.json");
		const settings = JSON.parse(readFileSync(file, "utf8")) as { agentx?: { composio?: { userId?: unknown; session?: unknown } } };
		const old = settings.agentx?.composio;
		if (typeof old?.userId !== "string") continue;
		agents[name] = { userId: old.userId, triggers: false, session: old.session, ...agents[name] };
		delete settings.agentx?.composio;
		writeJson(file, settings);
		changes.push([file, `moved agentx.composio to services.composio.agents.${name} in agentx.json`]);
	}
	return changes;
}

// Takes out what an earlier agentx read the secret of Composio's webhook from, services.composio.webhookSecret and its paragraph in agentx/.env
// `env`: the Composio service takes the secret from Composio. Returns what it changed.
function dropComposioWebhookSecret(agentX: string, config: ProjectConfig, env: string): Change[] {
	const changes: Change[] = [];
	const composio = config.services?.composio as Record<string, unknown> | undefined;
	if (composio !== undefined && Object.hasOwn(composio, "webhookSecret")) {
		delete composio.webhookSecret;
		changes.push([configFile(agentX), "removed services.composio.webhookSecret: the Composio service takes the webhook's secret from Composio"]);
	}
	const text = existsSync(env) ? readFileSync(env, "utf8") : "";
	// The variable's line, set or not, with the template's line about it and the blank line before them.
	const kept = text.replace(/(^|\n)\n?(?:# Composio's webhook:.*\n)?#? ?COMPOSIO_WEBHOOK_SECRET=.*\n?/, "$1");
	if (kept !== text) {
		writeFileSync(env, kept);
		changes.push([env, "removed COMPOSIO_WEBHOOK_SECRET"]);
	}
	return changes;
}

// Runs pnpm with `args` in `dir`, and returns what it printed; with `inherit`, it prints to this terminal. Throws why it failed.
function pnpm(dir: string, args: string[], output: "pipe" | "inherit" = "pipe"): string {
	const result = spawnSync("pnpm", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", output, output] });
	if (result.error !== undefined || result.status !== 0) {
		throw new Error(`pnpm ${args.join(" ")} failed in ${dir}${result.error ? `: ${result.error.message}` : result.stderr ? `:\n${result.stderr.trim()}` : "."}`);
	}
	return result.stdout ?? "";
}
