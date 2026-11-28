// The child process in which the workflow runner calls a workflow's script (workflow-runner.ts): it calls the script with the event and its one way
// out, the coordinator's services.

import { callService } from "../coordinator-call.js";
import type { Event } from "../events/event-router.js";
import { answerJob } from "../utils/child-call.js";
import type { WorkflowContext } from "./workflows.js";

// The agent directory: the runner starts this process in it, and the script may change directory.
const agentRoot = process.cwd();

answerJob<{ file: string; event: Event; workflow: string; babysitterThread: string }>(async ({ event, workflow, babysitterThread }, script) => {
	// The host says who calls, not the workflow: its babysitter thread, which gets the answers, and its name.
	const ctx: WorkflowContext = { service: (service, route, body) => callService(agentRoot, service, route, body, { thread: babysitterThread, workflow }) };
	await script(event, ctx);
	// A workflow's result is not used, and may not survive the trip: the channel carries JSON.
	return null;
});
