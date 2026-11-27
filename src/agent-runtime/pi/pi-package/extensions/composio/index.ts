// The Composio extension, loaded by Pi into every agent session: gives the model Composio's tools, which act in external services through the agent's own accounts.
// Each thread gets a Composio session of its own, which the coordinator's Composio service makes and keeps, for the agent's Composio user id
// (`agentx.composio.userId`) with the policy in its settings (`agentx.composio.session`). The agent holds no Composio key: the session's MCP server,
// registered with Pi, is a route of the coordinator, called with the agent's token, and the coordinator passes each request on with the project's key.
// When anything is missing or fails, such as agentx serve not running, the session starts without Composio tools and the system prompt says why.
// A search's answer reaches the model trimmed (trim.ts).

import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { callService, connectionOf } from "../../../../coordinator-call.js";
import { knownTimeZone } from "../../../../time-zone.js";
import { trimSearch } from "./trim.js";

// The system prompt section that says why Composio is unavailable.
const section = "composio";
// The variable Pi fills into the MCP server's header: the agent's token for the coordinator.
const tokenVariable = "AGENTX_COORDINATOR_TOKEN";

interface Settings {
	agentx?: { timezone?: string | null };
}

/** Gives every session of the agent the tools of its thread's Composio session. */
export default function (pi: ExtensionAPI) {
	// Why this session has no Composio tools, if it has none.
	let unavailable: string | undefined;

	// Registers the thread's Composio session with Pi: the coordinator makes or finds it, and its MCP address is the coordinator's, which adds the
	// project's key. Throws why it could not.
	const connect = async (ctx: ExtensionContext): Promise<void> => {
		const agentRoot = process.cwd();
		const { sessionId } = (await callService(agentRoot, "composio", "session", {}, { thread: basename(ctx.sessionManager.getSessionDir()) })) as { sessionId: string };
		const { url, token } = connectionOf(agentRoot);
		// The header names the variable, so the token is not in the server's config, which every extension can read. Pi fills it in when it connects.
		process.env[tokenVariable] = token;
		// "direct": the model sees the meta tools as ordinary tools, instead of reaching them through codemode scripts.
		pi.registerMcpServer("composio", { url: `${url}/services/composio/mcp/${sessionId}`, headers: { authorization: `Bearer \${${tokenVariable}}` }, exposure: "direct" });
	};

	// Awaited: the event queue extension starts runs only after every session_start handler has finished, and Pi waits for direct servers
	// only when the first run starts, so the server must be registered by then.
	pi.on("session_start", async (_event, ctx) => {
		unavailable = await connect(ctx).then(
			() => undefined,
			(error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Composio is not available: /, ""),
		);
	});

	pi.on("before_agent_start", (event) => {
		// In the system prompt, not a message: a thread that starts many times without Composio does not collect the same note in its conversation.
		// Pi gives each run fresh sections, so a session with Composio sets none.
		if (unavailable) event.systemPromptOptions.sections[section] = `Composio tools are unavailable in this session: ${unavailable}`;
	});

	// Before the model reads the answer and before Pi saves it, so the session file keeps the answer as the model read it.
	pi.on("tool_result", (event) => {
		if (event.toolName !== "mcp__composio__COMPOSIO_SEARCH_TOOLS" || event.isError || event.content.length !== 1 || event.content[0].type !== "text") return;
		const text = trimSearch(event.content[0].text, knownTimeZone((pi.getSettings() as Settings).agentx?.timezone));
		return text === undefined ? undefined : { content: [{ type: "text", text }] };
	});
}
