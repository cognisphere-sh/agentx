// The child process in which the workflow runner calls a workflow's script (workflow-runner.ts): it calls the script with the event and its ways
// out, the coordinator's services and the outside APIs through the proxy.

import { callProxy, callService } from "../coordinator-call.js";
import type { Event } from "../events/event-router.js";
import { answerJob } from "../utils/child-call.js";
import type { WorkflowContext } from "./workflows.js";

// The agent directory: the runner starts this process in it, and the script may change directory.
const agentRoot = process.cwd();

answerJob<{ file: string; event: Event; workflow: string; babysitterThread: string }>(async ({ event, workflow, babysitterThread }, script) => {
	// The host says who calls, not the workflow: its babysitter thread, which gets the answers, and its name.
	const caller = { thread: babysitterThread, workflow };
	let answered = false;
	const ctx: WorkflowContext = {
		service: (service, route, body) => callService(agentRoot, service, route, body, caller),
		proxy: (api, path, init) => callProxy(agentRoot, api, path, init, caller),
		respond: async ({ status, body } = {}) => {
			if (event.metadata.respond !== "workflow") throw new Error("This event's webhook does not wait for an answer: its \"respond\" is not \"workflow\".");
			if (answered) throw new Error("The run has answered already: a caller gets one answer.");
			const { delivered } = (await callService(agentRoot, "webhooks", "respond", { event: event.id, status, body }, caller)) as { delivered: boolean };
			answered = true;
			return delivered;
		},
	};
	await script(event, ctx);
	// Whether it answered its webhook's caller, so the runner tells the caller only of a run that did not. The script's own result is not used, and
	// may not survive the trip: the channel carries JSON.
	return { answered };
});
