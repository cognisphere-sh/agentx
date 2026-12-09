# Composio service

The Composio service gives an agent Composio: tools that act in outside services, such as Gmail, through accounts a person connects for the agent, and triggers that send it an event when something happens there, such as a new email. The agent calls the service, and the service calls Composio with the project's key. The agent holds no key, and who it is in Composio comes from `agentx.json`, never from what it says.

The code is `src/coordinator-runtime/services/composio/`. The model's instructions are the `composio` skill (`src/agent-runtime/pi/pi-package/skills/composio/SKILL.md`). The model calls the routes with its [`service` tool](../../agent-runtime/pi-package.md#services), and a workflow with [`ctx.service`](../../agent-runtime/workflows.md#the-script).

## Set it up

1. Put the Composio project's API key in `agentx/.env` as `COMPOSIO_API_KEY` (Composio's dashboard: Settings, API Keys). Each machine that runs the project needs a Composio project of its own ([why](#limits)). For triggers, the key needs Composio's permissions on webhook subscriptions and on triggers.
2. Set the project's `publicUrl`, and forward `/services/composio/webhook` to `agentx serve` from the internet, as `agentx server` and `agentx dev` do. Nothing is set in Composio's dashboard: `agentx serve` points the webhook at itself ([the project's webhook](#the-projects-webhook)).
3. Start `agentx serve` again. Then ask the agent, such as "tell me when an email from my bank arrives": it finds the trigger and makes it on the account it connected. A trigger belongs to the Composio project it was made in, so on each machine the agent makes its own.

## Config

In [`agentx.json`](../runtime.md#agentxjson), the project's key in `services.composio` and each agent's account in [its block](services.md#an-agents-blocks), as `agentx init-project` and `agentx init-agent main` write them in a project `my-project`:

```json
"agents": {
	"main": {
		"services": {
			"composio": {
				"userId": "main@my-project",
				"triggers": true,
				"session": { "toolkits": { "disable": ["telegram"] } }
			}
		}
	}
},
"services": {
	"composio": { "apiKey": "$COMPOSIO_API_KEY" }
}
```

| Key | Default | Means |
|---|---|---|
| `services.composio.apiKey` | none | The Composio project's API key, named as a `"$NAME"` |
| `agents.<agent>.services.composio.userId` | required | Who the agent is in Composio: its connected accounts and its triggers are kept under it. No two agents may share one |
| `agents.<agent>.services.composio.triggers` | `true` | Whether the agent may make, list and delete triggers |
| `agents.<agent>.services.composio.session` | `{}` | The policy of the agent's sessions: fields of the request that makes a Composio session, in Composio's names, over agentx's defaults |

agentx's defaults for `session`. A key in the block replaces one, and inside these two objects key by key:

| Key | Default | So |
|---|---|---|
| `manage_connections` | `{ "enable": true, "enable_connection_removal": false }` | The agent may ask a person to connect an account, and may not delete one |
| `workbench` | `{ "enable": false }` | No remote sandbox: the agent has its own shell |

`toolkits` has no default, and without it Composio allows every toolkit. `agentx init-agent` writes `{ "disable": ["telegram"] }`: every toolkit but those of agentx's own services, which the agent uses instead. `"*"` in `toolkits.enable` means the same: the `enable` list is left out, and the rest of `toolkits`, such as `disable`, is sent.

What works when something is missing:

| Missing | Then |
|---|---|
| The key | The service is on. `execute` answers 503, `Composio is not available: the project has no Composio API key: …`, and so do the trigger routes of an agent that may call them. The webhook answers 404 |
| `publicUrl` | Tools and the trigger routes work. No trigger's event arrives: the webhook answers 404, and `triggers/create` says so in a `warning` |
| An agent's block | That agent has no Composio: `execute` answers 400, and the trigger routes 403 |

A wrong block leaves the service [off](services.md#how-the-coordinator-runs-a-service), for every agent: a block for an agent `agentx serve` does not run, one with no `userId`, two with the same `userId`, `triggers` that is not `true` or `false`, or a `session` that is not an object. A `session` that Composio refuses shows only at the agent's first call, as `Composio is not available: Composio answered 400: …`.

`COMPOSIO_BASE_URL`, in the coordinator's own environment, sends the service's calls to another address than `https://backend.composio.dev`, as the tests do.

## Routes

| Route | Who | Takes | Answers |
|---|---|---|---|
| `POST /services/composio/execute` | an agent | `{ tool, arguments? }`: a tool's slug, an app's or one of Composio's own `COMPOSIO_…` tools | `{ data }`, the tool's own answer |
| `POST /services/composio/triggers/types` | an agent | `{ toolkit }`, such as `gmail` | `{ types }`: each type's `slug`, `name`, `description` and `config`, the JSON schema of its config |
| `POST /services/composio/triggers/create` | an agent | `{ slug, config? }` | `{ id, type, fallbackReason?, warning? }` |
| `POST /services/composio/triggers/list` | an agent | nothing | `{ triggers }`: each one's `id`, `slug`, `config`, `account` and `on` |
| `POST /services/composio/triggers/delete` | an agent | `{ id }` | `{ deleted }`, the id |
| `POST /services/composio/webhook` | anyone | An event signed by Composio | `{ event }`, the event's id, or `{ ignored }` with why |

An agent's call that is refused answers `{ error }`: 403 from a trigger route when the agent's `triggers` is off, 503 without the key, and 400 with what Composio, the tool or the service said. Who may call a route is in [the API server](../runtime.md#the-api-server).

## How it works

### A tool

1. **The session.** Each thread of an agent has a Composio session of its own, which only the service makes, for the `userId` and the policy of the agent's block. A call cannot name a session or another agent. A workflow calls as its babysitter thread, so its tools run in that thread's session.
2. **Kept.** `agentx/storage/.composio-sessions.json` holds each session's id and the request that made it, by agent and thread. The kept one is used while the same request would make it and Composio still has it. Otherwise the thread gets a new one, as after its policy changed. Composio is asked whether it has a session once after each start of `agentx serve`, and again when a run answers 404. Making or finding one gives up after 10 s.
3. **The run.** The tool runs in the session. Only a result Composio calls `completed` is a success.
4. **A search is trimmed.** From the answer of `COMPOSIO_SEARCH_TOOLS` the service takes out what the model does not need (`trim-search.ts`): Composio's orders to follow its plan and to pass a session id, the ids of its cache of plans, its time in UTC, the schema stubs of tools other than the primary ones, and, when every toolkit is connected, the connections' details and next steps. A field it does not name stays.

A refusal's first words tell the model what to do:

| Starts with | When |
|---|---|
| `Composio tool <slug> …` | The tool ran and did not complete, or Composio refused the call itself, such as a slug it does not know or an account to connect. The model mends its call |
| `Composio is not available: …` | No key, no block for the agent, a key Composio refuses, a session Composio will not make, or Composio failing or out of reach |
| `The call needs { "tool", "arguments"? }.` | The body has no `tool`, or its `arguments` is not an object |

### Triggers

The trigger routes are for every agent with a block, unless the block has `"triggers": false`.

- **Only the agent's own.** The key reaches every user id of the Composio project, so the service makes, lists and deletes triggers only for the user id of the calling agent's block. Of the agent's call the service uses a toolkit, a type's slug, a config and a trigger's id, and nothing else: no user id, no account, no address for the events.
- **A toolkit, a slug and an id are words**: letters, digits, `_` and `-`, so none leads the call to another of Composio's routes.
- **`create` makes or finds.** The same slug and config again is the same trigger, turned back on. It watches the account the agent connected for the trigger's toolkit.
- **`list` gives the triggers whose user id is the agent's**, those that are off too: Composio turns one off when its account's login expires. `delete` deletes only a trigger that this list has.

### The project's webhook

A Composio project sends every trigger's event to one URL, signed with one secret. At each start, with the key and `publicUrl`, the service points that URL at `<publicUrl>/agentx/services/composio/webhook`, for `composio.trigger.message` events in version `V3`, and takes the secret from Composio's answer. Nobody copies the secret, and it is kept in memory only.

- When the URL pointed elsewhere, the log says where.
- When it fails, as with Composio out of reach, the log says why, the webhook answers 404, and the service tries again every 5 minutes. Tools and the trigger routes work meanwhile.

### An event

For each request to the webhook:

1. **The signature.** `webhook-signature` must hold a `v1,<base64>` value that is the HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<body>`, keyed with the secret, and the timestamp must be within 300 s of now. Otherwise 401.
2. **The agent** is the one whose `userId` is the event's `metadata.user_id`. A body that is not JSON, a type other than `composio.trigger.message`, or a user id no agent has is logged and answered 200 `{ ignored }`: Composio would only send it again.
3. **The event** is [delivered](../agents.md#delivering-an-event) with no thread, so the agent's [router](../../agent-runtime/events.md#routing) picks one. The answer is 200 `{ event }` once it is in the inbox, and 503 when it could not be written, so Composio sends it again.

What the agent gets:

| Part | Holds |
|---|---|
| Content | `Composio trigger <slug> fired. Its event's data is in data.json.` |
| `data.json` | The event's `data`, as a file in the event's folder: it can be large, such as a raw email |
| Metadata | `source: composio`, `trigger` (the slug), `trigger-id` and `account` (the connected account's id) |
| Fact | `agentX-Service: composio`, as for [every service](services.md#the-contract) |
| Sent time | Composio's `timestamp` of the event, or when it arrived if that does not parse |
| Key | `composio:<webhook-id>`, so an event Composio sends twice is one event |

## Limits

- **One Composio project for each `agentx serve`.** Two on one Composio project, such as a laptop and a server, take its webhook from each other at each start, and only the last one gets the events.
- **Triggers are kept at Composio alone.** Nothing in the project records one.
- **`"triggers": false` closes the routes, not the webhook.** A trigger the agent already has still fires, and its events still reach the agent.
- A trigger's toolkit is not checked against the agent's `session.toolkits`.
- Nothing tells the agent that Composio turned a trigger off: it sees it only as off in `triggers/list`.
- An event over [1 MB](../runtime.md#the-api-server) gets 413 and is never delivered.
- The agent's call gives up after [120 s](../../contract.md#a-call-to-the-coordinator), but the service waits on for the tool, which may still finish at Composio.
- An event that is ignored shows only in the coordinator's log, and a request that is not signed shows nowhere.
- A thread that is gone keeps its line in the sessions' file.
