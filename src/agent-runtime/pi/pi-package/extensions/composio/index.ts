// The Composio extension, loaded by Pi into every agent session: gives the model Composio's tools, which act in external services through the agent's own accounts.
// It registers with Pi the coordinator's MCP route, which finds the Composio session of the thread that calls: the coordinator's Composio service keeps the session and adds the project's key.

import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readAgentConfig } from "../../../../../contract/agent-config.js";
import { trimSearch } from "./trim.js";

/** Gives every session of the agent the tools of its thread's Composio session. */
export default function (pi: ExtensionAPI) {
	// No call of its own: Pi connects to the route, and its first run waits for that. When the route refuses, the session has no Composio tools,
	// and Pi's notice of it, with the route's reason, goes to the agent's log.
	pi.on("session_start", (_event, ctx) => {
		const { url, token } = readAgentConfig(ctx.cwd);
		pi.registerMcpServer("composio", {
			url: `${url}/services/composio/mcp`,
			// The thread is the name of the session's folder, and Pi sends these headers with every request, so the route knows the thread as it does for any call of the agent's.
			headers: { authorization: `Bearer ${token}`, "agentx-thread": basename(ctx.sessionManager.getSessionDir()) },
			// The model sees the meta tools as ordinary tools, instead of reaching them through codemode scripts.
			exposure: "direct",
		});
	});

	// Before the model reads the answer and before Pi saves it, so the session file keeps the answer as the model read it.
	pi.on("tool_result", (event) => {
		if (event.toolName !== "mcp__composio__COMPOSIO_SEARCH_TOOLS" || event.isError || event.content.length !== 1 || event.content[0].type !== "text") return;
		const text = trimSearch(event.content[0].text);
		return text === undefined ? undefined : { content: [{ type: "text", text }] };
	});
}
