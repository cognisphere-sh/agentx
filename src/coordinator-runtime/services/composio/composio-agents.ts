// Each agent's entry in the Composio service's config, `services.composio.agents.<agent>` in agentx.json, which only the project's developer writes:
// the agent's Composio user id, whether it may make triggers, and its sessions' policy. Never what an agent says: a user id is all that keeps one
// agent's connected accounts from another's.

import { fields } from "../shared/auth.js";
import type { ServiceAgent } from "../../agents/agent.js";

/** What the Composio service gives an agent. */
export interface ComposioAgent {
	/** The agent it is for. */
	agent: ServiceAgent;
	/** Its identity in Composio, under which its connected accounts are kept. */
	userId: string;
	/** Whether it may make, list and delete its triggers. */
	triggers: boolean;
	/** Its sessions' policy, over agentx's defaults (`policy.ts`). */
	session: Record<string, unknown>;
}

/** The entries of `agents`, the config's `agents`, each for one of the agents `running`. Throws what is wrong. */
export function composioAgents(agents: unknown, running: ServiceAgent[]): Map<string, ComposioAgent> {
	if (typeof agents !== "object" || agents === null || Array.isArray(agents)) throw new Error('services.composio needs "agents": { "<agent>": { "userId", "triggers"?, "session"? } }.');
	const entries = new Map<string, ComposioAgent>();
	for (const [agent, entry] of Object.entries(agents)) {
		const where = `services.composio.agents.${agent}`;
		const served = running.find((candidate) => candidate.name === agent);
		if (served === undefined) throw new Error(`${where} names an agent that agentx serve does not run.`);
		const { userId, triggers = false, session = {} } = fields(entry);
		if (typeof userId !== "string" || userId === "") throw new Error(`${where} needs "userId", the agent's Composio user id.`);
		const sharing = [...entries].find(([, other]) => other.userId === userId);
		if (sharing !== undefined) throw new Error(`agents "${sharing[0]}" and "${agent}" have the same Composio user id; each agent needs its own.`);
		if (typeof triggers !== "boolean") throw new Error(`${where}.triggers must be true or false: whether the agent may make Composio triggers.`);
		if (typeof session !== "object" || session === null || Array.isArray(session)) throw new Error(`${where}.session must be an object, the policy of the agent's Composio sessions.`);
		entries.set(agent, { agent: served, userId, triggers, session: session as Record<string, unknown> });
	}
	return entries;
}
