// The Composio sessions of the project's agents, which only the coordinator makes and keeps: one per agent and thread, made for the agent's Composio
// user id with its policy, from its entry in agentx.json, with the project's key. A session's id is all that keeps one agent's connected accounts
// from another, so which agent a session belongs to is read from the coordinator's own file, never from what an agent says.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ownValue } from "../../project/config-values.js";
import type { ComposioAgent } from "./composio-agents.js";
import { composioCall, refusal } from "./composio-api.js";
import { policy } from "./policy.js";

/** A session as the coordinator keeps it. */
export interface KeptSession {
	sessionId: string;
	/** The request that made it: a changed one, with the agent's entry or agentx's defaults, makes a new session. */
	request: string;
}

// The part of Composio's answers that is used here.
interface Answer {
	session_id?: string;
	result_type?: string;
	data?: Record<string, unknown>;
	message?: string;
	log_id?: string;
}

// Making or finding a session must not hold up a tool's run for long.
const sessionTimeoutMs = 10_000;

// By agent, then by thread.
type Kept = Record<string, Record<string, KeptSession>>;

function load(file: string): Kept {
	try {
		return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Kept) : {};
	} catch {
		// Unreadable: every thread gets a new session.
		return {};
	}
}

/** Makes and finds the agents' sessions with the project's key `key`, for the agents' entries `agents`. */
export class ComposioSessions {
	// The sessions Composio was seen to have since the coordinator started, so a tool's every run does not ask again.
	private readonly seen = new Set<string>();

	// The lookups in progress, by agent and thread, so two calls at once for one thread make one session.
	private readonly finding = new Map<string, Promise<KeptSession>>();

	private readonly file: string;

	/** `storage` is the project's central storage folder, where the sessions' file is. */
	constructor(
		private readonly key: string,
		storage: string,
		private readonly agents: Map<string, ComposioAgent>,
	) {
		this.file = join(storage, ".composio-sessions.json");
	}

	/** The session of the agent's thread: the one kept, when the same request made it and Composio had it when last asked since the coordinator started, else a new one. Throws why there is none. */
	of(agent: string, thread: string): Promise<KeptSession> {
		const which = `${agent}/${thread}`;
		const running = this.finding.get(which);
		if (running !== undefined) return running;
		const found = this.find(agent, thread).finally(() => this.finding.delete(which));
		this.finding.set(which, found);
		return found;
	}

	private async find(agent: string, thread: string): Promise<KeptSession> {
		const entry = this.agents.get(agent);
		if (entry === undefined) throw new Error(`the agent has no Composio user id: agents.${agent}.services.composio.userId in agentx.json.`);
		const body = { ...policy(entry.session), user_id: entry.userId };
		const request = JSON.stringify(body);
		const { file } = this;
		const kept = ownValue(ownValue(load(file), agent), thread);
		if (kept?.request === request) {
			if (this.seen.has(kept.sessionId)) return kept;
			const found = await composioCall<Answer>(this.key, "GET", `/api/v3.1/tool_router/session/${encodeURIComponent(kept.sessionId)}`, undefined, AbortSignal.timeout(sessionTimeoutMs));
			if (found.status !== 404) {
				if (!found.ok) throw new Error(refusal(found));
				this.seen.add(kept.sessionId);
				return kept;
			}
		}
		const made = await composioCall<Answer>(this.key, "POST", "/api/v3.1/tool_router/session", body, AbortSignal.timeout(sessionTimeoutMs));
		if (!made.ok) throw new Error(refusal(made));
		const { session_id: sessionId } = made.answer;
		if (!sessionId) throw new Error("Composio gave no session.");
		const session = { sessionId, request };
		const all = load(file);
		all[agent] = { ...ownValue(all, agent), [thread]: session };
		writeFileSync(`${file}.new`, JSON.stringify(all, null, "\t"), { mode: 0o600 });
		renameSync(`${file}.new`, file);
		this.seen.add(sessionId);
		return session;
	}

	/** Runs the tool `tool` with `args` in the session of the agent's thread, a new one when Composio dropped it, and resolves to the tool's data. Throws when Composio refuses, or the tool does not complete. */
	async execute(agent: string, thread: string, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
		const run = (sessionId: string) => composioCall<Answer>(this.key, "POST", `/api/v3.1/tool_router/session/${encodeURIComponent(sessionId)}/execute`, { tool_slug: tool, arguments: args });
		const { sessionId } = await this.of(agent, thread);
		let executed = await run(sessionId);
		if (executed.status === 404) {
			// Composio may no longer have the session: it is asked, and when it has dropped it, the tool runs once more in a new one.
			this.seen.delete(sessionId);
			const now = await this.of(agent, thread);
			if (now.sessionId !== sessionId) executed = await run(now.sessionId);
		}
		// A refusal of the call itself, such as a tool that does not exist or an account to connect, is the tool's, so the model mends its call;
		// a refused key or Composio failing is Composio being unavailable.
		const own = executed.status >= 400 && executed.status < 500 && executed.status !== 401 && executed.status !== 403;
		if (!executed.ok) throw new Error(own ? `Composio tool ${tool} was refused: ${refusal(executed)}` : refusal(executed));
		const { answer } = executed;
		// Only "completed" is success; a failed tool can come with no error text.
		if (answer.result_type === "completed") return answer.data ?? {};
		const why = (typeof answer.error === "string" ? answer.error : undefined) || answer.message || "Composio gave no reason";
		throw new Error(`Composio tool ${tool} ${answer.result_type ?? "did not run"}: ${why}${answer.log_id ? ` (log ${answer.log_id})` : ""}`);
	}
}
