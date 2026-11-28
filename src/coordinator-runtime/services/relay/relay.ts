// The relay: the events agents send. An agent's processes call its `send` route with an event, for another agent or for the agent
// itself; the relay checks it, delivers it into the receiver's inbox, as every event is delivered, and answers with its id, or with why it refuses.
// The agent's token names the sender; everything else in the call is the sender's word, and is checked as input from outside, as it is from a sandbox.
// Whom the sender may send to comes from the project's agentx.json, never from the call.

import { type AgentRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { agentFile } from "../../agent-file.js";
import { deliverEvent } from "../../deliver-event.js";
import { Service } from "../../service.js";
import { nameRule, type NewEvent } from "../../../agent-runtime/events/queue.js";
import { agentXOf } from "../../../agent-runtime/storage.js";
import { agentIn, canSendTo } from "../../project-config.js";
import { missingWorkflow } from "../../../agent-runtime/workflows/workflows.js";

// What an agent sends the relay: an event, the agent it is for, and its files.
interface Sending {
	/** The agent the event is for; the sender itself when left out. */
	to?: string;
	event: NewEvent;
	/** Files that go with the event, by their paths from the sender's directory. */
	files?: string[];
}

/** The relay: delivers each event an agent sends, while the agents run and drain. */
export class RelayService extends Service {
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "send",
			access: "agent",
			summary:
				'Sends an event: { to?, event: { content, threadId?, key?, metadata?, doNotSteer?, isSilent? }, files?: [path] }. "to" is another agent of the project; without it, the event is your own. "threadId" is a thread, or workflow.<name>; without it, the receiver\'s router picks. Sending again with the same "key" adds nothing. "files" are paths from your directory. Answers { id } once it is delivered. The receiver answers the thread you call from.',
			handle: (request) => this.send(request),
		},
	];

	// 200 with the event's id once it is in the receiver's inbox; 400 with why the event is refused.
	private send(request: AgentRequest): ApiResponse {
		try {
			return { status: 200, body: { id: relay(request) } };
		} catch (error) {
			return { status: 400, body: { error: `The event was not sent: ${(error as Error).message}` } };
		}
	}
}

/**
 * Delivers what the agent that calls sends, from the thread and workflow its call names, into the receiver's inbox, and returns the event's id; throws why it cannot. First what only an agent's
 * event must pass: the agent it names and the sender's canSendTo. Only the sender's own fields are kept, and the coordinator's facts name the sender.
 */
function relay({ agent: sender, thread, workflow, body }: AgentRequest): string {
	const { event, to = sender.name, files = [] } = (jsonBody(body) ?? {}) as Partial<Sending>;
	if (typeof to !== "string" || !nameRule.test(to)) throw new Error("it names no agent to send it to.");
	const receiver = agentIn(agentXOf(sender.root), to);
	if (receiver === undefined) throw new Error(`this project has no agent "${to}".`);
	const allowed = canSendTo(sender.root).map((agent) => agent.name);
	// An agent's events to itself come this way too, which canSendTo does not limit.
	if (to !== sender.name && !allowed.includes(to)) throw new Error(`this agent may send events only to ${allowed.length === 0 ? "no agent" : allowed.join(", ")}, by its canSendTo in agentx.json.`);
	if (typeof event !== "object" || event === null) throw new Error("it has no event.");
	if (!Array.isArray(files) || !files.every((file) => typeof file === "string")) throw new Error('"files" must be a list of paths.');
	// The thread that sent it, which gets the answers: the one the call comes from; main when that is none the sender has.
	const fromThread = missingWorkflow(sender.root, thread) === undefined ? thread : "main";
	const facts: Record<string, string> = { "agentX-FromAgent": sender.name, "agentX-FromThread": fromThread };
	if (workflow !== undefined) facts["agentX-FromWorkflow"] = workflow;
	const clean = { threadId: event.threadId, content: event.content, metadata: event.metadata, key: event.key, doNotSteer: event.doNotSteer === true, isSilent: event.isSilent === true };
	return deliverEvent(receiver, clean, { facts, files: files.map((file) => agentFile(sender, file)) });
}
