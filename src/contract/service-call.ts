// A call from an agent's process to the coordinator: an HTTP request to the `url` of the agent's agent.json, with its token as `Authorization: Bearer`,
// a JSON body, and two headers that say who in the agent calls. The answer is JSON; a refusal has a status of 400 or more and the body `{ error }`.

/** The headers that name the thread a call comes from, and the workflow when one calls, so a route can answer that thread. */
export const threadHeader = "agentx-thread";
export const workflowHeader = "agentx-workflow";

/** The path of the route `route` of the service `service`. */
export const servicePath = (service: string, route: string) => `services/${service}/${route}`;

/** The path that answers the routes the calling agent may call. */
export const routesPath = "agent/routes";
