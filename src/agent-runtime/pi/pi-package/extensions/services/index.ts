// The services extension, loaded by Pi into every agent session: the model's way to the coordinator's services, such as sending an event, Telegram,
// the agent's webhooks and outside APIs. It registers one tool, `service`, which calls a route of a service as the agent, from the session's thread,
// and on every run lists the routes the agent may call in the system prompt, each with what it does, so a service that came on since shows.
// The coordinator knows the caller by the agent's token and the service adds its credentials, so the session holds none.

import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { routesPath } from "../../../../../contract/service-call.js";
import { callCoordinator, callService } from "../../../../coordinator-call.js";

// The system prompt section that lists the services.
const section = "agentx-services";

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
	if (routes.length === 0) return `${intro}\n\nNo service has a route for you.`;
	const services = [...new Set(routes.map((route) => route.service))];
	const part = (service: string) => [`## ${service}`, "", ...routes.filter((route) => route.service === service).map(({ route, summary }) => `- \`${route}\`: ${summary}`)].join("\n");
	return [intro, ...services.map(part)].join("\n\n");
}

/** Gives every session of the agent the `service` tool and the list of the routes it may call. */
export default function (pi: ExtensionAPI) {
	pi.on("before_agent_start", async (event) => {
		const options = event.systemPromptOptions;
		options.sections[section] = await callCoordinator(options.cwd, "GET", routesPath).then(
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
			return { content: [{ type: "text" as const, text: JSON.stringify(answer, null, "\t") }], details: undefined };
		},
	});
}
