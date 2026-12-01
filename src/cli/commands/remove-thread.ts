// `agentx remove-thread <thread-id> --agent <name> [--yes]`: deletes one of an agent's Pi threads, its sessions in storage/sessions/<thread>/, and takes its episodes out
// of the agent's memory. Without --yes it says what it deletes and asks first.

import { existsSync, rmSync } from "node:fs";
import { parseArgs } from "node:util";
import { isThreadId } from "../../contract/event-and-inbox.js";
import { type Queue, withQueue } from "../../agent-runtime/events/queue.js";
import { threadFolder } from "../../agent-runtime/pi/pi-runner.js";
import { agentIn } from "../../coordinator-runtime/project/project-config.js";
import { forgetThread } from "../../agent-runtime/pi/pi-package/extensions/memory/index-db.js";
import { projectAgentX } from "../project.js";
import { confirmed } from "../confirmed.js";

/** Runs `agentx remove-thread <thread-id> --agent <name> [--yes]` in the project whose root, `agentx/` or `agentx/agents/` is `cwd`; without --yes, asks first. */
export async function removeThread(cwd: string, args: string[]): Promise<void> {
	const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { agent: { type: "string" }, yes: { type: "boolean", default: false } } });
	const [thread] = positionals;
	if (positionals.length !== 1 || !isThreadId(thread) || values.agent === undefined) throw new Error("usage: agentx remove-thread <thread-id> --agent <name> [--yes]");
	const agentRoot = agentIn(projectAgentX(cwd), values.agent);
	if (agentRoot === undefined) throw new Error(`This project has no agent "${values.agent}".`);
	const folder = threadFolder(agentRoot, thread);
	if (!existsSync(folder)) throw new Error(`Agent "${values.agent}" has no thread "${thread}".`);
	const what = `its sessions, ${folder}, and its episodes in the agent's memory`;
	const running = `Thread "${thread}" is running. Let it finish its events first.`;
	// Checked before the question and again after it, which may wait a long time.
	const refuseIfBusy = (queue: Queue) => {
		if (queue.heldElsewhere(thread)) throw new Error(running);
		// Events waiting for the thread would start it again.
		if (queue.hasWork(thread)) throw new Error(`Thread "${thread}" has events waiting. Remove it once they are done.`);
	};
	if (!values.yes) {
		withQueue(agentRoot, refuseIfBusy);
		console.log(`Removing thread "${thread}" deletes ${what}.`);
		if (!(await confirmed("Delete them? [y/N] "))) {
			console.log("Nothing deleted.");
			return;
		}
	}
	withQueue(agentRoot, (queue) => {
		refuseIfBusy(queue);
		// Holding the thread keeps the agent's process from starting it meanwhile.
		if (!queue.acquire(thread)) throw new Error(running);
		try {
			// The index first: one that cannot be written leaves the thread whole, so the command can run again.
			forgetThread(agentRoot, thread);
			rmSync(folder, { recursive: true, force: true });
		} finally {
			queue.release(thread);
		}
	});
	console.log(`Removed thread "${thread}": ${what}.`);
}
