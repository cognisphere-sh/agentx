// The services extension, loaded by Pi into every agent: the `service` tool, which calls a route of one of the coordinator's services as the agent,
// and a section of the system prompt that lists the routes it may call, written on every run. The service adds its credentials, so the session holds none.

import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { callCoordinator, callService } from "../../../../coordinator-call.js";

interface Route {
	service: string;
	route: string;
	summary: string;
}

const intro = [
	"# Services",
	"",
	"The project's services act for you outside your own files, and hold the keys they need: you hold none. Call a route with the `service` tool: its",
	"`service`, its `route` and a `body`, as the route's line below says. A call that fails says why and what to do. Each service, then its routes:",
].join("\n");

// The section's text: each service with its routes, as `GET /agent/routes` gives them, in its order.
function listed(routes: Route[]): string {
	const services = [...new Set(routes.map((route) => route.service))];
	const part = (service: string) => [`## ${service}`, "", ...routes.filter((route) => route.service === service).map(({ route, summary }) => `- \`${route}\`: ${summary}`)].join("\n");
	return [intro, ...services.map(part)].join("\n\n");
}

/** Gives every session of the agent the `service` tool and the list of the routes it may call. */
export default function (pi: ExtensionAPI) {
	pi.on("before_agent_start", async (event) => {
		const options = event.systemPromptOptions;
		options.sections["agentx-services"] = await callCoordinator(options.cwd, "GET", "agent/routes").then(
			(answer) => listed((answer as { routes: Route[] }).routes),
			(error: unknown) => `${intro}\n\nThe services cannot be listed now: ${error instanceof Error ? error.message : String(error)}`,
		);
	});

	pi.registerTool({
		name: "service",
		label: "Call a service",
		description: "Calls a route of one of the project's services, as the `agentx-services` section of your prompt lists them, and gives back its answer as JSON. It fails with the route's own reason.",
		parameters: {
			type: "object",
			properties: {
				service: { type: "string", description: "The service, such as relay." },
				route: { type: "string", description: "The route, such as send, or bot/sendMessage with the part a route leaves open filled in." },
				body: { type: "object", description: "The route's body; empty when left out." },
			},
			required: ["service", "route"],
		},
		async execute(_id, params, _signal, _update, ctx) {
			const { service, route, body = {} } = params as { service: string; route: string; body?: unknown };
			// The thread is the folder that holds the session, so a route can answer it, and an event the call sends comes from it.
			const answer = await callService(ctx.cwd, service, route, body, { thread: basename(ctx.sessionManager.getSessionDir()) });
			// Compact: a route's answer can be large, such as a Composio search, and the model reads JSON as well without indents.
			return { content: [{ type: "text" as const, text: JSON.stringify(answer) }], details: undefined };
		},
	});
}
