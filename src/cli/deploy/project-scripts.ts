// The project's own deploy scripts, which its developer writes: deploy/check.sh, run before the project starts, and deploy/setup.sh, at the end of a
// server's setup. Each gets the project's ports, as AGENTX_AGENTS_PORT and AGENTX_WEB_PORT.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Ports } from "./ports.js";

/**
 * Runs `deploy/<name>.sh` of the project whose root is `root` with bash, in the root, when the file exists, with the project's `ports` in its
 * environment. Throws when it fails, which stops the command.
 */
export function runProjectScript(root: string, name: "check" | "setup", { agents, web }: Ports): void {
	const script = join("deploy", `${name}.sh`);
	if (!existsSync(join(root, script))) return;
	const env = { ...process.env, AGENTX_AGENTS_PORT: String(agents), AGENTX_WEB_PORT: String(web) };
	const result = spawnSync("bash", [script], { cwd: root, stdio: "inherit", env });
	if (result.status !== 0) throw new Error(`${script} failed${result.error ? ` (${result.error.message})` : ` with status ${result.status ?? result.signal}`}.`);
}
