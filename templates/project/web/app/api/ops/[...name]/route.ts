// POST /api/ops/<group>/<name>: runs the operation of operations.ts of that name for the agent that calls, through agentx's proxy service, which
// checked that it may. The body is the operation's input, as JSON, checked against its schema before it runs.
import { agentCaller } from "../../../../lib/agent-call.ts";
import { CheckFailed } from "../../../../lib/db.ts";
import { OperationError, operations, type Schema } from "../../../../operations.ts";

// Each type of the schema, in words, and its test.
const types: Record<NonNullable<Schema["type"]>, [string, (value: unknown) => boolean]> = {
	object: ["an object", (value) => typeof value === "object" && value !== null && !Array.isArray(value)],
	array: ["a list", Array.isArray],
	string: ["text", (value) => typeof value === "string"],
	number: ["a number", (value) => typeof value === "number"],
	integer: ["a whole number", Number.isInteger],
	boolean: ["true or false", (value) => typeof value === "boolean"],
	null: ["null", (value) => value === null],
};

// What is wrong with `value`, at `at`, by `schema`, such as "input.title is not text."; undefined when it fits.
function wrong(schema: Schema, value: unknown, at: string): string | undefined {
	if (schema.enum !== undefined && !schema.enum.includes(value)) return `${at} is not one of ${JSON.stringify(schema.enum)}.`;
	if (schema.type !== undefined && !types[schema.type][1](value)) return `${at} is not ${types[schema.type][0]}.`;
	if (Array.isArray(value)) {
		for (const [index, item] of value.entries()) {
			const why = schema.items && wrong(schema.items, item, `${at}[${index}]`);
			if (why !== undefined) return why;
		}
	} else if (typeof value === "object" && value !== null) {
		const missing = schema.required?.find((key) => !Object.hasOwn(value, key));
		if (missing !== undefined) return `${at}.${missing} is missing.`;
		for (const [key, property] of Object.entries(schema.properties ?? {})) {
			const why = Object.hasOwn(value, key) ? wrong(property, (value as Record<string, unknown>)[key], `${at}.${key}`) : undefined;
			if (why !== undefined) return why;
		}
	}
	return undefined;
}

function answer(status: number, error: string): Response {
	return Response.json({ error }, { status });
}

/** Answers run's value; 400 for an input its schema refuses, and 422 for the operation's refusal or a failed check of its transaction. */
export async function POST(request: Request, { params }: { params: Promise<{ name: string[] }> }): Promise<Response> {
	// The proxy does not see a path that ends in an extension, so the route checks the caller itself.
	const caller = agentCaller(request);
	if (!caller) return answer(403, "Only an agent calls an operation, through agentx's proxy service.");
	const name = (await params).name.join("/");
	// By its own key only, so no name such as "constructor" finds what every object has.
	if (!Object.hasOwn(operations, name)) return answer(404, `There is no operation "${name}": GET ops lists them.`);
	const operation = operations[name];
	let input: unknown;
	try {
		const text = await request.text();
		input = text === "" ? undefined : JSON.parse(text);
	} catch {
		return answer(400, "The body is the operation's input, as JSON.");
	}
	const why = wrong(operation.input, input, "input");
	if (why !== undefined) return answer(400, why);
	try {
		return Response.json((await operation.run(input, caller)) ?? null);
	} catch (error) {
		if (error instanceof OperationError || error instanceof CheckFailed) return answer(422, error.message);
		// The reason is for the developer, in the log.
		console.error(`/api/ops/${name}:`, error);
		return answer(500, "The operation failed: the web app's log says why.");
	}
}
