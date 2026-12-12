// The @cognisphere-sh/agentx package, for the code a project writes for agentx: the types of event routers, workflows and services, and two values,
// `callService` and `callProxy`, with which a script of an agent's own calls the coordinator's services, and an outside API through the proxy, as the agent.

export { callProxy, callService } from "./agent-runtime/coordinator-call.js";
export type { Event, Router, RouteResult } from "./agent-runtime/events/event-router.js";
export type { Workflow, WorkflowContext } from "./agent-runtime/workflows/workflows.js";
export type { EventFile } from "./coordinator-runtime/agents/deliver-event.js";
export type { AgentRequest, AgentStream, ApiRequest, ApiResponse, Route } from "./coordinator-runtime/api-server.js";
export type { ServiceAgent } from "./coordinator-runtime/agents/agent.js";
export type { ServiceContext, ServiceDefinition } from "./coordinator-runtime/services/service.js";
