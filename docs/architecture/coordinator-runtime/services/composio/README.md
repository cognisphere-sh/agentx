# Composio

A [service](../../README.md#services) of the coordinator, with two parts: the agents' way to Composio, and Composio's webhook. An agent holds no Composio key: the service makes each thread's session, runs a workflow's tools in it, passes the model's MCP requests on, and makes the triggers of the agents allowed to, with the project's key ([D122](#d122)). The webhook brings each event of a Composio trigger, such as a new email, to the agent whose Composio user id the trigger was made for ([D71](#d71)).

```
src/coordinator-runtime/services/composio/
  composio.ts           class ComposioService: the agent routes and the webhook
  composio-agents.ts    each agent's entry in the config: its user id, whether it may make triggers, its sessions' policy
  composio-sessions.ts  class ComposioSessions: makes, finds and keeps the agents' sessions, runs a tool, passes an MCP request on
  composio-triggers.ts  an agent's trigger types, and makes, lists and deletes its triggers
  composio-subscription.ts  points the Composio project's webhook at the service, and gives its secret
  composio-api.ts       a call to Composio's REST API with the project's key
  policy.ts             a session's policy: agentx's defaults, with the agent's own over them
```

## Setup

- **Config**, in `agentx.json`, a new project's with one agent ([values](../../README.md#config-and-values)):

  ```json
  "composio": {
  	"apiKey": "$COMPOSIO_API_KEY",
  	"agents": {
  		"main": {
  			"userId": "main@my-project",
  			"triggers": false,
  			"session": { "toolkits": { "enable": ["gmail", "googlecalendar", "googledrive", "googlesheets", "googledocs", "supabase", "hubspot"] } }
  		}
  	}
  }
  ```

- **`apiKey`**, the Composio project's key, in the coordinator's environment or `agentx/.env`. `agentx dev` and `agentx server` ask for it. Without it the agent routes answer 503 and say so, and the agents have no Composio tools. It needs **Session management** (read, write) and **Session tool execution** (write), Composio's permissions on **webhook subscriptions** (read, write), and, for agents that make triggers, its **Triggers** permissions.
- **`publicUrl`**, the project's, where Composio sends the project's trigger events ([the project's webhook](#the-projects-webhook)). Without it the webhook answers 404.
- **`COMPOSIO_BASE_URL`**, in the coordinator's process environment, points the service at another address than Composio's, as the tests do.

The service is on without the key, and the coordinator logs that it is missing.

## Each agent's entry

`agents.<agent>` gives an agent its Composio ([D38](#d38)). The service reads it when `agentx serve` starts, so a change applies at its next start. A wrong entry, one for an agent `agentx serve` does not run, or two agents with one user id leave the service off, and the coordinator says why. An agent with no entry has no Composio.

| Key | Meaning |
|---|---|
| `userId` | The agent's identity in Composio, under which its connected accounts are kept. `init-agent` writes `<agent>@<project>`; it never changes, also when the agent is renamed. |
| `triggers` | Whether the agent may make, list and delete its triggers ([D131](#d131)). `false` when left out; `init-agent` writes `false`. |
| `session` | Its sessions' policy: the body of Composio's request that creates a session, in Composio's names ([configuring sessions](https://docs.composio.dev/docs/configuring-sessions)), with one addition of agentx's, `"*"` in `toolkits.enable` ([D76](#d76)). It goes over agentx's defaults key by key, also inside an object. |

| `session` key | agentx's default | Why |
|---|---|---|
| `manage_connections` | `{ "enable": true, "enable_connection_removal": false }` | The agent may ask for connections, but may not delete an account. |
| `workbench` | `{ "enable": false }` | No remote sandbox: the agent has its own shell. |

`toolkits` has no default in agentx: without it, Composio allows every toolkit in its catalog. `"toolkits": { "enable": ["*"] }` says the same: the request has no `enable` list, and keeps the rest of `toolkits`, such as `disable`. `init-agent` enables seven, the services an agent most often needs. A person approving the Connect Link gates each account. A developer limits the agent with `toolkits.enable` (only these toolkits), `toolkits.disable` (all but these), `manage_connections.enable: false` (no new connections; the agent sends the person to its developer), or `connected_accounts` (pins the account per toolkit).

## The agents' sessions

All agents of an agentx project share one Composio project, each with its own user id ([D38](#d38)). A session's id is then all that keeps one agent's connected accounts from another, so only the coordinator makes sessions, and it keeps which agent each belongs to in a file of its own, `agentx/storage/.composio-sessions.json`, by agent and thread.

Three agent routes ([D114](../../README.md#d114)); the caller is the agent its token names, and the thread is the one the call comes from, `main` without one:

| Route | Body | What it does |
|---|---|---|
| `POST /services/composio/session` | none | Answers `{ "sessionId" }`, the session of the thread the call comes from ([`request.thread`](../../README.md#the-api-server)). The [Composio extension](../../../agent-runtime/pi/pi-package/composio/README.md#the-extension) calls it when a Pi session starts. |
| `POST /services/composio/execute` | `{ "tool", "arguments"? }` | Runs one tool in the session of the calling thread and answers `{ "data" }`. A workflow calls it with `ctx.service("composio", "execute", …)`. |
| `POST /services/composio/mcp/<sessionId>` | an MCP request | Passes the request on to the session at Composio, and answers as Composio did. Pi calls it, as the MCP server the extension registered. |

**A thread's session.** The request that makes a session is the agent's policy, agentx's defaults with its entry's `session` over them (`policy.ts`), and its entry's `userId`. The kept session is used when the same request made it and Composio still has it; otherwise the service makes one, checks that its MCP address is on Composio's own origin, and keeps it. `session` asks Composio each time; `execute` asks once per session while the coordinator runs. Making or finding one gives up after 10 seconds.

**A tool.** `execute` is `POST /api/v3.1/tool_router/session/<id>/execute` with `tool_slug` and `arguments`. Only `result_type: "completed"` is success. Otherwise the route answers 400 with Composio's reason and its log id: a tool that failed, a call a session hook blocked, or one that needs a person, such as an account to connect.

**An MCP request.** The session must be one the file gives the calling agent, or the route answers 404. The request goes to the session's MCP address with the key in `x-api-key` and the caller's `content-type`, `accept` and `mcp-protocol-version`; a redirect is an error. Composio answers each POST whole, as one event of `text/event-stream`, or 202 with no body for a notification, and the route passes the status, the content type and the body back as they are. Checked against Composio on 2026-11-27: its MCP address takes only POST (GET and DELETE answer 405), and sends no `mcp-session-id`.

A missing key, a missing user id, or a Composio that refuses answers 400 or 503 with `Composio is not available: …`, which the extension puts into the system prompt.

## Triggers

A trigger makes Composio send an event each time something happens in a service, such as a new email, on the account the agent connected for its toolkit; [the webhook](#the-webhook) brings each event to the agent. An agent whose entry has `"triggers": true` makes its own, with four agent routes:

| Route | Body | What it does |
|---|---|---|
| `POST /services/composio/triggers/types` | `{ "toolkit" }` | The toolkit's trigger types, `GET /api/v3.1/triggers_types`, each with its `slug`, `name`, `description` and `config`, its config's JSON schema. Composio's `instructions` and `payload` are left out: long, and about a toolkit's own setup. |
| `POST /services/composio/triggers/create` | `{ "slug", "config"? }` | `POST /api/v3.1/trigger_instances/<slug>/upsert` with the agent's `user_id` and `config` as `trigger_config`, and nothing else. Answers `{ id, type, fallbackReason? }`, and a `warning` when the service has not set [the project's webhook](#the-projects-webhook), so no event arrives. The same slug and config again is the same trigger, turned back on. |
| `POST /services/composio/triggers/list` | none | `GET /api/v3.1/trigger_instances/active` with the agent's `user_ids` and `show_disabled`, page by page: each trigger whose own `user_id` is the agent's, with its `id`, `slug`, `config`, `account` and `on`. |
| `POST /services/composio/triggers/delete` | `{ "id" }` | The trigger, when the list for the agent's user id and that id has it; then `DELETE /api/v3.1/trigger_instances/manage/<id>`. |

- **The agent's word gives only a type and a config.** The key reaches every user id of the Composio project, so the service sends the user id of the agent's entry and leaves out anything else a call says: another `user_id`, a `connected_account_id`, which Composio checks against the user id only for a shared account, or an `egress_url`, which would send the events elsewhere.
- **A value in a path is a word**: letters, digits, `_` and `-`, so a slug or an id cannot lead the call to another of Composio's routes.
- **Refusals.** An agent whose entry leaves triggers off gets 403, with where its developer turns them on. Composio's refusal comes back as a 400 with its message, such as no connected account for the toolkit, an unknown slug, or a config its schema does not allow.
- The harness prompt says that a trigger is the first way to hear of what happens in a service, when Composio has one and the agent may make it; the routes' summaries say the rest.

Checked against Composio on 2026-11-27, with Gmail's `GMAIL_NEW_GMAIL_MESSAGE`: the upsert answers 201 with a new trigger and 200 with the same one; `user_ids` filters the list; a turned-off trigger is listed only with `show_disabled=true`, also by `trigger_ids`; and a deleted one answers 410 when deleted again.

## The project's webhook

A Composio project sends every trigger event to one URL, its webhook subscription, which is one per project, signed with the subscription's secret. At each start, with the key and `publicUrl`, the service makes it point at its own webhook route (`composio-subscription.ts`, [D132](#d132)):

1. `GET /api/v3.1/webhook_subscriptions`. With none, `POST` one with `webhook_url` `<publicUrl>/services/composio/webhook`, `enabled_events` `["composio.trigger.message"]` and `version` `V3`. With one whose URL, events or version differ, `PATCH` it with those, which keeps its secret; a URL that was another is logged, since another `agentx serve` on this Composio project gets no events from then on.
2. It keeps the subscription's `secret`, which Composio gives in each answer, in memory; nothing writes it to a file.
3. When it fails, such as with Composio out of reach, the coordinator logs why and the webhook answers 404; the service tries again every 5 minutes. The sessions and the trigger routes work all the same.

## The webhook

The service has one route for the project, `POST /services/composio/webhook`, public: it checks the caller itself, and finds the agent by user id.

What the route does with a request:

1. **Checks the signature**, with the secret of [the project's webhook](#the-projects-webhook). Composio sends `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature: v1,<base64>`, which may hold several values separated by spaces. One `v1` value must be the base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the secret's text as it is, and the timestamp within 300 s of now. Otherwise: 401.
2. **Finds the agent.** Only `type: composio.trigger.message` makes an event. The agent is the one whose entry's `userId` equals the event's `metadata.user_id`. A body that is not JSON, another type, a `user_id` no agent has, or `null`: no event, a log line, and 200, so Composio does not send again what will never be delivered.
3. **Delivers** with `context.deliver`, with no thread, so the agent's router picks one:
   - key `composio:<webhook-id>`, so an event Composio sends again is one event;
   - content `Composio trigger <slug> fired. Its event's data is in data.json.`, and the files line;
   - `data.json`, the event's `data`, in the event's folder: it can be large, such as a raw email, so the model reads it only when it needs to;
   - metadata `source: composio`, `trigger` (the trigger's slug), `trigger-id`, `account` (the connected account's id) and `event-time` (when Composio sent it, in the agent's time zone, [D98](../../../agent-runtime/agent/README.md#d98)), with the fact `agentX-Service: composio`.
4. **Answers** 200 with the event's id once it is in the inbox, and 503 when it cannot be written, so Composio sends it again.

The agent need not be running: the event waits in its inbox. A router tells Composio's events apart by `source`, and one trigger's by `trigger`.

## Known limits

- Until sandboxes, an agent can read the key in `agentx/.env`, and the sessions' file, as it reads any file of its OS user; with the key it can read the webhook's secret from Composio and forge events, and it can also write any agent's inbox.
- **One Composio project per environment.** Two `agentx serve`s on one Composio project, such as a laptop's `agentx dev` and a server, take its webhook from each other at each start, and only the last gets the events.
- **A tool's answer comes whole.** The route reads Composio's answer to its end before it answers, so a long tool shows nothing until it is done.
- A thread that is removed keeps its line in the sessions' file.
- An event larger than 1 MB, the API server's limit, gets 413 and is never delivered.
- Events are lost while `agentx serve` is down for longer than Composio keeps sending them again.
- A request that makes no event shows only in the coordinator's log.
- **A trigger is the Composio project's alone.** Nothing checked in records it, so another environment, with its own Composio project, has none of the agent's triggers until the agent makes them there.
- A trigger's toolkit is not checked against the agent's `session.toolkits`: it needs an account under the agent's user id, which the agent connects through its session.
- Composio turns a trigger off when its account's login expires, and sends no event the service takes: the agent sees it only as off in `triggers/list`.

## Decisions

<a id="d38"></a>
### D38. Each agent has its own Composio user id, written into its entry in agentx.json by `init-agent`

- **Decision.** `init-agent` writes `services.composio.agents.<agent>.userId` as `<agent>@<project>`. Every session and trigger of the agent is made for it, and the webhook finds the agent by it. No two agents may share one.
- **Why.** Each agent gets its own connected accounts. Written once and checked in, the id survives renaming the agent or the project. Beside the triggers switch and the policy, it makes one entry of all the service gives the agent, outside the agent's directory, which a sandbox will hold.
- **Rejected.** Deriving the id from the names at run time: a rename would lose the accounts. The Composio extension or the service making the id when there is none: the agent's identity would be written by the agent, or a checked-in file would change at a start.

<a id="d71"></a>
### D71. One Composio webhook for the project, which finds the agent by its Composio user id

- **Problem.** A Composio project has one webhook subscription and one signing secret for all its triggers, and all agents of a project share it.
- **Decision.** One public route, `POST /services/composio/webhook`. It checks Composio's signature with the secret of the project's webhook subscription, finds the agent whose entry's `userId` equals the event's `user_id`, and delivers the event keyed by its `webhook-id`, with its `data` as a file.
- **Why.** The user id is the agent's identity in Composio, and the developer's config, not anything an agent writes, maps it to the agent. Keyed by `webhook-id`, Composio's retries add one event. An event that can never be delivered gets 200, so Composio stops sending it.
- **Rejected.** A URL per agent, through each trigger's `egress_url`: every trigger is signed with the project's one secret, so a path proves nothing about the agent. Taking the agent's name apart from the user id: an id is an id, and a renamed agent keeps its own ([D38](#d38)).

<a id="d76"></a>
### D76. Each agent's entry names its toolkits; the service names none

- **Problem.** Which services may an agent use when its developer has not chosen?
- **Decision.** The service sends no `toolkits` of its own, so Composio allows every toolkit. `init-agent` writes seven common ones into the agent's entry. `"*"` in `toolkits.enable` enables every toolkit; Composio has no such value, so the request leaves the `enable` list out.
- **Why.** Which services an agent may use is its developer's choice, made beside everything else the service gives the agent. A developer reads the list in the entry and edits it there, and `"*"` says "all of them" there instead of by a missing key.
- **Consequence.** An agent whose entry names no toolkits may use the whole catalog; a person approving each Connect Link still gates each account. A change applies when `agentx serve` starts again.

<a id="d122"></a>
### D122. Composio is reached through the coordinator: it makes each thread's session and passes the model's MCP requests on with the project's key

- **Problem.** With a Composio key in its environment, an agent can make a session for any user id of the project, and so use another agent's connected accounts. A sandbox does not help while the key is inside it.
- **Decision.** The key is the coordinator's, in `agentx/.env`. The Composio service makes and keeps each thread's session, for the user id and policy of the agent's entry in `agentx.json`; runs a workflow's tools in it; and is the MCP address Pi connects to, passing each request on to the session with the key. It passes on only for a session its own file gives the calling agent.
- **Why.** The agent's token for the coordinator is the only credential in the agent, and it reaches only the agent's own sessions. The policy and the user id come from the developer's config, so nothing an agent sends widens them. Composio answers each MCP request whole, so the route needs no streaming.
- **Rejected.** The agent holding a key, behind Composio's IP allow list: the list says where a call comes from, not which agent makes it, so one agent still reaches another's accounts. Handing the agent a session the coordinator made: Composio wants the key on every MCP request, so the session is no use without it. Accepting a session id from the agent, as the id a thread kept: an agent that learns another's id would get its accounts.
- **Consequence.** An agent has Composio's tools only while `agentx serve` runs. A session's place is the coordinator's file, so a thread's Pi session records nothing of Composio ([D39](../../../agent-runtime/pi/pi-package/composio/README.md#d39)).

<a id="d131"></a>
### D131. An agent makes its own triggers through the service, when its entry allows it

- **Problem.** An agent should hear of what happens in a service, such as a new email, when a person asks it to watch it. Composio's session gives the model no way to make a trigger, and the key that makes one reaches every agent's triggers.
- **Decision.** Four agent routes, `triggers/types`, `create`, `list` and `delete`, for an agent whose entry has `"triggers": true`, off by default. The service calls Composio with the agent's own user id; the agent gives only a trigger type's slug and its config. A delete first finds the trigger among the agent's own. Composio keeps the triggers; nothing records them in agentx.
- **Why.** Triggers cost events, which Composio bills, and an agent that watches its own mailbox reads what arrives there, so making them is the developer's choice per agent. The agent's word never names a user id, an account or where events go, so it reaches only its own triggers. Composio already keeps each trigger, by user id, and turns it on again when it is made again.
- **Rejected.** Triggers the developer or the agent declares in a checked-in file, which the coordinator makes Composio match in each environment: it needs a loop that matches, turns off and turns back on, for a gain only when one agent moves between Composio projects. Agent tools that call Composio's trigger API with the key: the key would be in the agent's process.

<a id="d132"></a>
### D132. The service points the Composio project's webhook at itself at each start, and takes its secret from Composio

- **Problem.** Composio sends a project's trigger events to its one webhook subscription, which someone must point at `agentx serve`, and signs them with the subscription's secret, which the service needs.
- **Decision.** At each start, with the key and `publicUrl`, the service finds the subscription or makes it, points it at its webhook route with the events and version it reads, and keeps the secret Composio gives back, in memory. A failure is logged and tried again every 5 minutes.
- **Why.** A person neither sets the URL in Composio's dashboard nor copies a secret into `agentx/.env`, and a new address, such as another tunnel's, is set at the next start. The key reaches the secret anyway, so keeping it in a file adds nothing. The Telegram service sets each bot's webhook the same way.
- **Rejected.** `agentx dev` and `agentx server start` setting it and writing the secret into `agentx/.env`: plain `agentx serve` would miss it, and a secret would be written where people copy files from.
- **Consequence.** Each environment needs its own Composio project, or each start takes the events from the other.
