// `agentx init-project <name>`: creates a project with a Next.js app in web/ and agents in agentx/agents/.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { agentxPackage } from "../project.js";
import { copyTemplate, harnessRoot, writeJson } from "../templates.js";

// Sets `fields` in the package.json of `dir`.
function setPackageFields(dir: string, fields: Record<string, unknown>): void {
	const file = join(dir, "package.json");
	writeJson(file, { ...JSON.parse(readFileSync(file, "utf8")), ...fields });
}

/** Runs `agentx init-project [name]`: creates `<cwd>/<name>`, or fills `cwd` itself, from templates/project, pins this harness as a dependency of its agentx/ and makes it a git repo. */
export function initProject(cwd: string, [name = "."]: string[]): void {
	const root = resolve(cwd, name);
	const projectName = basename(root);
	copyTemplate("project", root);
	setPackageFields(root, { name: projectName });
	// The version of this harness, pinned exactly. A dependency, not a dev dependency: a production install of agentx/ must keep it.
	const { version } = JSON.parse(readFileSync(join(harnessRoot, "package.json"), "utf8"));
	setPackageFields(join(root, "agentx"), {
		name: `${projectName}-agentx`,
		dependencies: { [agentxPackage]: version },
	});
	// Pi loads `.agents/skills` from an agent and its parent directories up to the git root.
	// The project's own git root keeps skills of directories above the project out.
	const git = spawnSync("git", ["init", "-q"], { cwd: root, stdio: "inherit" });
	if (git.status !== 0) throw new Error(`Created ${root}, but git init failed${git.error ? ` (${git.error.message})` : ""}. Run git init in it: without a repository, Pi loads skills from the folders above the project.`);
	console.log(`Created ${root}

Next:${name === "." ? "" : `
  cd ${name}`}
  pnpm install                             # installs agentx/ and web/
  agentx init-agent main
  pnpm dev                                 # the agents and the app, on this machine
  agentx event deliver --agent main "<text>"    # gives the agent an event`);
}
