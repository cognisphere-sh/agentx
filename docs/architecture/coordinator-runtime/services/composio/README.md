# Composio

A [service](../../README.md#services) of the coordinator, with two parts: the agents' way to Composio, and Composio's webhook. An agent holds no Composio key: the service makes each thread's session, runs a workflow's tools in it, and passes the model's MCP requests on, with the project's key ([D122](#d122)). The webhook brings each event of a Composio trigger, such as a new email, to the agent whose Composio user id the trigger was made for ([D71](#d71)).

```
src/coordinator-runtime/services/composio/
  composio.ts           class ComposioService: the agent routes and the webhook
  composio-sessions.ts  class ComposioSessions: makes, finds and keeps the agents' sessions, runs a tool, passes an MCP request on
  composio-user-id.ts   an agent's Composio user id, from its checked-in settings
```

## Setup

- **Config**, in `agentx.json`, a new project's ([values](../../README.md#config-and-values)):

  ```json
  "composio": { "apiKey": "$COMPOSIO_API_KEY", "webhookSecret": "$COMPOSIO_WEBHOOK_SECRET" }
  ```

- **`apiKey`**, the Composio project's key, in the coordinator's environment or `agentx/.env`. `agentx dev` and `agentx server` ask for it. Without it the agent routes answer 503 and say so, and the agents have no Composio tools.
- **`webhookSecret`**, the webhook subscription's signing secret. Without it the webhook answers 404.
- **`COMPOSIO_BASE_URL`**, in the coordinator's process environment, points the service at another address than Composio's, as the tests do.

The service is on without either value, and each part works when its own value is set; the coordinator logs each one that is missing.

## The agents' sessions

All agents of an agentx project share one Composio project, each with its own user id ([D38](../../../agent-runtime/pi/pi-package/composio/README.md#d38)). A session's id is then all that keeps one agent's connected accounts from another, so only the coordinator makes sessions, and it keeps which agent each belongs to in a file of its own, `agentx/storage/.composio-sessions.json`, by agent and thread.

Three agent routes ([D114](../../README.md#d114)); the caller is the agent its token names, and the thread is the one the call comes from, `main` without one:

| Route | Body | What it does |
|---|---|---|
| `POST /services/composio/session` | none | Answers `{ "sessionId" }`, the session of the thread the call comes from ([`request.thread`](../../README.md#the-api-server)). The [Composio extension](../../../agent-runtime/pi/pi-package/composio/README.md#the-extension) calls it when a Pi session starts. |
| `POST /services/composio/execute` | `{ "tool", "arguments"? }` | Runs one tool in the session of the calling thread and answers `{ "data" }`. A workflow calls it with `ctx.service("composio", "execute", …)`. |
| `POST /services/composio/mcp/<sessionId>` | an MCP request | Passes the request on to the session at Composio, and answers as Composio did. Pi calls it, as the MCP server the extension registered. |

**A thread's session.** The request that makes a session is the agent's policy, agentx's defaults with `agentx.composio.session` over them (`policy.ts`, beside the service), and its `agentx.composio.userId`, both read from the agent's checked-in `.pi/settings.json` at each call. The kept session is used when the same request made it and Composio still has it; otherwise the service makes one, checks that its MCP address is on Composio's own origin, and keeps it. `session` asks Composio each time; `execute` asks once per session while the coordinator runs. Making or finding one gives up after 10 seconds.

**A tool.** `execute` is `POST /api/v3.1/tool_router/session/<id>/execute` with `tool_slug` and `arguments`. Only `result_type: "completed"` is success. Otherwise the route answers 400 with Composio's reason and its log id: a tool that failed, a call a session hook blocked, or one that needs a person, such as an account to connect.

**An MCP request.** The session must be one the file gives the calling agent, or the route answers 404. The request goes to the session's MCP address with the key in `x-api-key` and the caller's `content-type`, `accept` and `mcp-protocol-version`; a redirect is an error. Composio answers each POST whole, as one event of `text/event-stream`, or 202 with no body for a notification, and the route passes the status, the content type and the body back as they are. Checked against Composio on 2026-11-27: its MCP address takes only POST (GET and DELETE answer 405), and sends no `mcp-session-id`.

A missing key, a missing user id, or a Composio that refuses answers 400 or 503 with `Composio is not available: …`, which the extension puts into the system prompt.

## The webhook

A Composio project sends every trigger event to one URL, its webhook subscription, signed with the project's secret. So the service has one route for the project, `POST /services/composio/webhook`, public: it checks the caller itself, and finds the agent by user id.

What the route does with a request:

1. **Checks the signature.** Composio sends `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature: v1,<base64>`, which may hold several values separated by spaces. One `v1` value must be the base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the secret's text as it is, and the timestamp within 300 s of now. Otherwise: 401.
2. **Finds the agent.** Only `type: composio.trigger.message` makes an event. The agent is the one whose `agentx.composio.userId`, in its checked-in `.pi/settings.json`, equals the event's `metadata.user_id`, read at each request. A body that is not JSON, another type, a `user_id` no agent has, or `null`: no event, a log line, and 200, so Composio does not send again what will never be delivered.
3. **Delivers** with `context.deliver`, with no thread, so the agent's router picks one:
   - key `composio:<webhook-id>`, so an event Composio sends again is one event;
   - content `Composio trigger <slug> fired. Its event's data is in data.json.`, and the files line;
   - `data.json`, the event's `data`, in the event's folder: it can be large, such as a raw email, so the model reads it only when it needs to;
   - metadata `source: composio`, `trigger` (the trigger's slug), `trigger-id`, `account` (the connected account's id) and `event-time` (when Composio sent it, in the agent's time zone, [D98](../../../agent-runtime/agent/README.md#d98)), with the fact `agentX-Service: composio`.
4. **Answers** 200 with the event's id once it is in the inbox, and 503 when it cannot be written, so Composio sends it again.

The agent need not be running: the event waits in its inbox. A router tells Composio's events apart by `source`, and one trigger's by `trigger`.

## Known limits

- Until sandboxes, an agent can read the key and the webhook's secret in `agentx/.env`, and the sessions' file, as it reads any file of its OS user; with the secret it can forge events, and it can also write any agent's inbox.
- **A tool's answer comes whole.** The route reads Composio's answer to its end before it answers, so a long tool shows nothing until it is done.
- A thread that is removed keeps its line in the sessions' file.
- An event larger than 1 MB, the API server's limit, gets 413 and is never delivered.
- Events are lost while `agentx serve` is down for longer than Composio keeps sending them again.
- A request that makes no event shows only in the coordinator's log.
- The service does not make triggers: they are made with Composio's CLI or API, for the agent's user id ([Composio triggers](../../../../tasks/backlog/composio-service.md)).

## Decisions

<a id="d71"></a>
### D71. One Composio webhook for the project, which finds the agent by its Composio user id

- **Problem.** A Composio project has one webhook subscription and one signing secret for all its triggers, and all agents of a project share it.
- **Decision.** One public route, `POST /services/composio/webhook`. It checks Composio's signature with `webhookSecret`, finds the agent whose checked-in `agentx.composio.userId` equals the event's `user_id`, and delivers the event keyed by its `webhook-id`, with its `data` as a file.
- **Why.** The user id is the agent's identity in Composio, and the developer's settings, not anything an agent writes, map it to the agent. Keyed by `webhook-id`, Composio's retries add one event. An event that can never be delivered gets 200, so Composio stops sending it.
- **Rejected.** A URL per agent, through each trigger's `egress_url`: every trigger is signed with the project's one secret, so a path proves nothing about the agent. Taking the agent's name apart from the user id: an id is an id, and a renamed agent keeps its own ([D38](../../../agent-runtime/pi/pi-package/composio/README.md#d38)).

<a id="d122"></a>
### D122. Composio is reached through the coordinator: it makes each thread's session and passes the model's MCP requests on with the project's key

- **Problem.** With a Composio key in its environment, an agent can make a session for any user id of the project, and so use another agent's connected accounts. A sandbox does not help while the key is inside it.
- **Decision.** The key is the coordinator's, in `agentx/.env`. The Composio service makes and keeps each thread's session, for the user id and policy in the agent's checked-in settings; runs a workflow's tools in it; and is the MCP address Pi connects to, passing each request on to the session with the key. It passes on only for a session its own file gives the calling agent.
- **Why.** The agent's token for the coordinator is the only credential in the agent, and it reaches only the agent's own sessions. The policy and the user id come from the developer's settings, so nothing an agent sends widens them. Composio answers each MCP request whole, so the route needs no streaming.
- **Rejected.** The agent holding a key, behind Composio's IP allow list: the list says where a call comes from, not which agent makes it, so one agent still reaches another's accounts. Handing the agent a session the coordinator made: Composio wants the key on every MCP request, so the session is no use without it. Accepting a session id from the agent, as the id a thread kept: an agent that learns another's id would get its accounts.
- **Consequence.** An agent has Composio's tools only while `agentx serve` runs. A session's place is the coordinator's file, so a thread's Pi session records nothing of Composio ([D39](../../../agent-runtime/pi/pi-package/composio/README.md#d39)).
