// `agentx event deliver`: a person delivers an event to an agent. An agent sends through the coordinator's relay: the model with its `service` tool, a workflow with `ctx.service`.

import { parseArgs } from "node:util";
import type { NewEvent } from "../../agent-runtime/events/queue.js";
import { agentIn } from "../../agent-runtime/project-config.js";
import { ensureStorage } from "../../agent-runtime/storage.js";
import { deliverTo } from "../../coordinator-runtime/deliver-event.js";
import { projectAgentX } from "../project.js";

const usage = `usage:
  agentx event deliver --agent <name> [options] [--] <content>
                           a person delivers an event straight into the agent's inbox
    --agent <name>         the agent of the project it is for
    --thread-id <id>       the thread the event belongs to, or workflow.<name> (default: none, the agent's router picks it)
    --key <key>            sending again with the same key adds nothing
    --do-not-steer         wait for the thread's next run instead of joining the one in progress
    --silent               do not start a run for this event
    --meta <name>=<value>  a fact for the agent about the event, such as --meta from=ops; repeat it for more
    --file <path>          a file that goes with the event; repeat it for more`;

/**
 * Runs `agentx event deliver <args>` in the project whose root, `agentx/` or `agentx/agents/` is `cwd`: a person's delivery, straight into the agent's
 * inbox, as the coordinator delivers. Not the agent's, which would pass its canSendTo.
 */
export function deliver(cwd: string, [action, ...args]: string[]): void {
	if (action !== "deliver") throw new Error("usage: agentx event deliver --agent <name> [options] <content>");
	const agentX = projectAgentX(cwd);
	const { event, to, files, said } = parsed(args);
	// Its storage is made when it is missing, as after a fresh clone.
	const root = agentIn(agentX, to);
	if (root !== undefined) ensureStorage(root);
	const id = deliverTo(agentX, to, event, { files });
	console.log(`Delivered event ${id} ${said}.`);
}

// The event the arguments give, and how to say where it goes. Strict: an unknown or misspelt option is an error. What follows `--` is content, also when it starts with dashes.
function parsed(args: string[]): { event: NewEvent; to: string; files: string[]; said: string } {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			agent: { type: "string" },
			"thread-id": { type: "string" },
			key: { type: "string" },
			"do-not-steer": { type: "boolean", default: false },
			silent: { type: "boolean", default: false },
			meta: { type: "string", multiple: true, default: [] },
			file: { type: "string", multiple: true, default: [] },
		},
	});
	// Where the event comes from, unless the sender says.
	const metadata: Record<string, string> = { source: "cli" };
	for (const entry of values.meta) {
		const [name, value] = entry.split(/=(.*)/s);
		if (!name || value === undefined) throw new Error(`--meta ${entry} needs a name and a value, such as --meta from=ops.\n${usage}`);
		metadata[name] = value;
	}
	if (positionals.length === 0) throw new Error(`Nothing to send.\n${usage}`);
	if (values.agent === undefined) throw new Error(`Name the agent with --agent <name>.\n${usage}`);
	const threadId = values["thread-id"];
	const event = { threadId, key: values.key, content: positionals.join(" "), metadata, doNotSteer: values["do-not-steer"], isSilent: values.silent };
	const facts = Object.entries(metadata).map(([name, value]) => `${name}=${value}`);
	const where = threadId === undefined ? "for the router" : `on thread "${threadId}"`;
	return { event, to: values.agent, files: values.file, said: `${where} of agent "${values.agent}" with ${facts.join(", ")}` };
}
