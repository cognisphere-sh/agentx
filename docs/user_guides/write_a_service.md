# Write a service

A service is a part of `agentx serve` besides the agents, such as a webhook that puts events into an agent's inbox, or a poller. agentx ships some, such as Composio's webhook and Telegram ([the coordinator](../architecture/coordinator-runtime/README.md#services)). Write your own in `agentx/services/<name>/index.ts`. It is checked in, and runs in the coordinator's process, beside agentx's.

## A webhook

```ts
// agentx/services/github/index.ts
import { createHmac, timingSafeEqual } from "node:crypto";
import type { ApiRequest, ApiResponse, Route, ServiceContext, ServiceDefinition } from "@cognisphere-sh/agentx";

export default class GitHub implements ServiceDefinition {
	routes: Route[] = [{ method: "POST", path: "webhook", access: "public", summary: "GitHub's events, signed.", handle: (request) => this.receive(request) }];
	private context!: ServiceContext;
	private agent = "main";
	private secret = "";

	onStart(context: ServiceContext): void {
		const { agent, secret } = context.config as { agent?: string; secret?: string };
		if (!secret) throw new Error("services.github.secret has no value.");
		if (agent !== undefined) this.agent = agent;
		this.secret = secret;
		this.context = context;
	}

	private receive({ headers, body }: ApiRequest): ApiResponse {
		const expected = `sha256=${createHmac("sha256", this.secret).update(body).digest("hex")}`;
		const given = String(headers["x-hub-signature-256"] ?? "");
		if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return { status: 401 };
		const event = JSON.parse(body.toString("utf8"));
		const id = this.context.deliver(this.agent, {
			key: `github:${headers["x-github-delivery"]}`,
			content: `GitHub: ${headers["x-github-event"]} on ${event.repository?.full_name}.`,
			metadata: { source: "github", event: headers["x-github-event"] },
		});
		return { status: 200, body: { event: id } };
	}
}
```

Turn it on in `agentx/agentx.json`, with its config, `{}` when it has none. A secret, or a value that differs from one machine to the next, is `"$NAME"`, the variable that holds it:

```json
"services": { "github": { "agent": "main", "secret": "$GITHUB_WEBHOOK_SECRET" } }
```

Put its value in `agentx/.env`, which no agent reads, as `GITHUB_WEBHOOK_SECRET=...`, and start `agentx serve` again; `agentx dev` and `agentx server` ask for it while it has none. GitHub then sends to `<publicUrl>/services/github/webhook`.

Config for one agent goes under `agents`, by the agent's name, as Telegram's does: `"agents": { "main": { "token": "$GITHUB_TOKEN_MAIN" } }`. Take an agent's entry out when you remove the agent: `agentx remove-agent` takes out only its Telegram entry.

## The contract

The default export is a class; each member may be left out.

| Member | What it is |
|---|---|
| `routes` | Its API, served under `/services/<name>/`: each route's `method` (`GET` or `POST`), `path` (`:param` for a parameter), `access` and `summary`, and `handle(request)`, which gets `params`, `query` (the URL's, as `URLSearchParams`), `headers` and `body`, and returns `{ status, body }`, sent as JSON; with `type`, a content type such as `text/html; charset=utf-8`, the body is text sent as it is, such as a page. `private`, the default, needs the API token, `apiToken` in `agentx.json`; a `public` one must check its caller itself, as above; an `agent` one is for the project's agents ([below](#a-route-for-the-agents)). |
| `onStart(context)` | Sets it up, before the API server and the agents start. A throw leaves it off, and says why in the log. |
| `onStop()` | Its last work, after the agents have stopped. |

`context` gives:

- `config`: `services.<name>` in `agentx.json`, with the value of each `"$NAME"` in it, from the coordinator's environment or `agentx/.env`. A key whose value is missing is left out. A service lists no `secrets`: one that does is refused;
- `agents`: each agent's `name`, `root` and `storage`;
- `publicUrl`, from `agentx.json` and the variable it names, or the tunnel's under `agentx dev`;
- `stopping()`;
- `deliver(agent, event, files)`, which puts an event into an agent's inbox with `agentX-Service: <name>`. Its `key` is your id for what you deliver, such as the webhook's delivery id, so a retry adds nothing. Each file is a path, which is copied, or a name with its content, such as `{ name: "payload.json", content: body }`, which is written into the event's folder, so you need no temporary file. The type is `EventFile`, from `@cognisphere-sh/agentx`. It throws when there is no such agent, or the event is refused.
- `every(ms, work)`, which runs `work` every `ms` until the service stops. Runs never overlap, and a failure is logged. Poll with it, not with a timer of your own.

The types come with the `@cognisphere-sh/agentx` package. The file is TypeScript that Node runs by stripping its types, unchecked. So `enum`, `namespace` and constructor parameter properties are refused, and a relative import names its `.ts` file, such as `./signature.ts`. Check the types yourself with `tsc`.

## A route for the agents

A route with `access: "agent"` is one the project's agents call, such as to reach a system whose key the service holds, so no agent has it. `agentx serve` gives each agent a token of its own, and the handler gets an `AgentRequest`, with the calling agent as `request.agent`: its `name`, `root` and `storage`, which no agent can set:

```ts
routes: Route[] = [
	{
		method: "POST",
		path: "orders",
		access: "agent",
		summary: 'The open orders of a customer: { "customer": "<id>" }.',
		handle: async ({ agent, body }) => {
			if (agent.name !== "support") return { status: 403, body: { error: "Only support reads orders." } };
			const { customer } = JSON.parse(body.toString("utf8"));
			return { status: 200, body: { orders: await this.orders(customer) } };
		},
	},
];
```

The agent's model calls it with its `service` tool, service `shop`, route `orders`, body `{"customer": "c_42"}`, and a workflow with `await ctx.service("shop", "orders", { customer })`; both get the body, or the `error` of an answer that is not 2xx. The agent's prompt lists the route with its summary, so say there what the body is. Make an agent route a `POST`. The handler also gets `request.thread`, the agent's thread the call comes from, and `request.workflow`, when a workflow calls; both are what the agent says, so use them to answer the right thread, not to decide what the agent may do. While the service is off, a call to an agent route answers 503 with why. For an outside API that only needs its authentication added, the [api service](run_on_a_server.md#outside-apis) needs no code.

## What to know

- **Names** are letters, digits and dashes, and cannot be one of agentx's services, such as `relay` or `composio`.
- **npm packages** go in `agentx/package.json`, with `pnpm add` in `agentx/`.
- **Off, alone.** A service that fails to import, has no class as its default export, has the wrong shape, or throws in `onStart` is off until `agentx serve` starts again. The agents and the other services run all the same.
- **Tell the agent** what your events are: in its system prompt or its router, such as by their `source`. The harness prompt knows only agentx's services.
- **Trust.** A service runs in the coordinator's process. It can read the whole environment and every file, and an error it throws outside its hooks, routes and `every` ends `agentx serve` and every agent with it.
