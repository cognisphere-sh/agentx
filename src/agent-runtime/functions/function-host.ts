// The child process in which the agent's process calls code the agent or its developer wrote (function-call.ts): it imports the module and calls its default export with the event.
// The job arrives and the outcome leaves over the IPC channel. When the agent's process is gone, the channel closes and this process ends with it.

import { pathToFileURL } from "node:url";
import type { RouterContext, WorkflowContext } from "./contracts.js";
import type { Job, Outcome } from "./function-call.js";
import { callService } from "../coordinator-call.js";

// The agent directory: function-call.ts starts this process in it, and the code may change directory.
const agentRoot = process.cwd();

process.once("disconnect", () => process.exit(1));

process.once("message", async (job: Job) => {
	let outcome: Outcome;
	try {
		const module = await import(pathToFileURL(job.file).href);
		if (typeof module.default !== "function") throw new Error(`${job.file} has no default export function.`);
		const ctx: RouterContext | WorkflowContext =
			job.kind === "router"
				? { workflows: job.workflows }
				: {
						workflow: job.workflow,
						// The host says who calls, not the workflow: its babysitter thread, which gets the answers, and its name.
						service: (service, route, body) => callService(agentRoot, service, route, body, { thread: job.babysitterThread, workflow: job.workflow }),
					};
		const result = await module.default(job.event, ctx);
		// Only the router's answer is used, and a workflow's may not survive the trip: the channel carries JSON.
		outcome = { result: job.kind === "router" ? (result ?? null) : null };
	} catch (error) {
		// The stack goes to the output, which the caller keeps.
		console.error(error);
		outcome = { error: error instanceof Error ? error.message : String(error), kind: "threw" };
	}
	process.send?.(outcome, () => process.exit(0));
});
