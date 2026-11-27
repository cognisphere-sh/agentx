// The Composio sessions of the project's agents, which only the coordinator makes and keeps: one per agent and thread, made for the agent's Composio
// user id with its policy, from its entry in agentx.json, with the project's key. A session's id is all that keeps one agent's connected accounts
// from another, so which agent a session belongs to is read from the coordinator's own file, never from what an agent says.

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ComposioAgent } from "./composio-agents.js";
import { composioBase, composioCall, refusal } from "./composio-api.js";
import { policy } from "./policy.js";

/** A session as the coordinator keeps it. */
export interface KeptSession {
	sessionId: string;
	/** The request that made it: a changed one, with the agent's entry or agentx's defaults, makes a new session. */
	request: string;
	/** The session's MCP address at Composio. */
	mcp: string;
}

// The part of Composio's answers that is used here.
interface Answer {
	session_id?: string;
	mcp?: { url?: string };
	result_type?: string;
	data?: Record<string, unknown>;
	message?: string;
	log_id?: string;
}

// Making or finding a session must not hold a thread's start.
const sessionTimeoutMs = 10_000;
// The longest a tool the model runs may take, so a Composio that never answers does not hold a request open for good.
const mcpTimeoutMs = 10 * 60_000;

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
	// The sessions Composio was seen to have since the coordinator started, so a workflow's every call does not ask again.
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

	/** The session of the agent's thread: the one kept, when the same request made it and Composio still has it, else a new one. Throws why there is none. */
	of(agent: string, thread: string, check = true): Promise<KeptSession> {
		const which = `${agent}/${thread}`;
		const running = this.finding.get(which);
		if (running !== undefined) return running;
		const found = this.find(agent, thread, check).finally(() => this.finding.delete(which));
		this.finding.set(which, found);
		return found;
	}

	private async find(agent: string, thread: string, check: boolean): Promise<KeptSession> {
		const entry = this.agents.get(agent);
		if (entry === undefined) throw new Error(`the agent has no Composio user id: services.composio.agents.${agent}.userId in agentx.json.`);
		const body = { ...policy(entry.session), user_id: entry.userId };
		const request = JSON.stringify(body);
		const { file } = this;
		const kept = load(file)[agent]?.[thread];
		if (kept?.request === request) {
			if (!check && this.seen.has(kept.sessionId)) return kept;
			const found = await composioCall<Answer>(this.key, "GET", `/api/v3.1/tool_router/session/${encodeURIComponent(kept.sessionId)}`, undefined, AbortSignal.timeout(sessionTimeoutMs));
			if (found.status !== 404) {
				if (!found.ok) throw new Error(refusal(found));
				this.seen.add(kept.sessionId);
				return kept;
			}
		}
		const made = await composioCall<Answer>(this.key, "POST", "/api/v3.1/tool_router/session", body, AbortSignal.timeout(sessionTimeoutMs));
		if (!made.ok) throw new Error(refusal(made));
		const { session_id: sessionId, mcp } = made.answer;
		const origin = new URL(composioBase()).origin;
		// The key goes only to Composio's own address, as Composio's SDK checks before it sends it.
		if (!sessionId || !mcp?.url || new URL(mcp.url).origin !== origin) throw new Error(`Composio gave no session with an MCP address on ${origin}.`);
		const session = { sessionId, request, mcp: mcp.url };
		const all = load(file);
		all[agent] = { ...all[agent], [thread]: session };
		writeFileSync(`${file}.new`, JSON.stringify(all, null, "\t"), { mode: 0o600 });
		renameSync(`${file}.new`, file);
		this.seen.add(sessionId);
		return session;
	}

	/** The session `sessionId` when it is one of the agent's own. */
	owned(agent: string, sessionId: string): KeptSession | undefined {
		return Object.values(load(this.file)[agent] ?? {}).find((session) => session.sessionId === sessionId);
	}

	/** Runs the tool `tool` with `args` in the session of the agent's thread, and resolves to the tool's data. Throws when Composio refuses, or the tool does not complete. */
	async execute(agent: string, thread: string, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
		const { sessionId } = await this.of(agent, thread, false);
		const executed = await composioCall<Answer>(this.key, "POST", `/api/v3.1/tool_router/session/${encodeURIComponent(sessionId)}/execute`, { tool_slug: tool, arguments: args });
		if (!executed.ok) throw new Error(refusal(executed));
		const { answer } = executed;
		// Only "completed" is success; a failed tool can come with no error text.
		if (answer.result_type === "completed") return answer.data ?? {};
		const why = (typeof answer.error === "string" ? answer.error : undefined) || answer.message || "Composio gave no reason";
		throw new Error(`Composio tool ${tool} ${answer.result_type ?? "did not run"}: ${why}${answer.log_id ? ` (log ${answer.log_id})` : ""}`);
	}

	/** Passes an MCP request on to the session's address at Composio, with the key, and resolves to Composio's answer as it gave it. */
	async mcp(session: KeptSession, headers: Record<string, string>, body: Buffer): Promise<{ status: number; type: string | undefined; text: string }> {
		const response = await fetch(session.mcp, { method: "POST", headers: { ...headers, "x-api-key": this.key }, body: new Uint8Array(body), redirect: "error", signal: AbortSignal.timeout(mcpTimeoutMs) });
		return { status: response.status, type: response.headers.get("content-type") ?? undefined, text: await response.text() };
	}
}
