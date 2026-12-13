// GET /api/ops: the operations of operations.ts, each with its description and its input, for an agent, through agentx's proxy service. It
// lists them all: agentx.json says which ones each agent may run, and the proxy service checks that when one is called.
import { agentCaller } from "../../../lib/agent-call.ts";
import { operations } from "../../../operations.ts";

/** Answers { operations: [{ name, description, input }] }, to an agent only. */
export function GET(request: Request): Response {
	if (!agentCaller(request)) return Response.json({ error: "Only an agent calls the operations, through agentx's proxy service." }, { status: 403 });
	return Response.json({ operations: Object.entries(operations).map(([name, { description, input }]) => ({ name, description, input })) });
}
