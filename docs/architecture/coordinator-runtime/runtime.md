# Coordinator runtime

The coordinator is the project's one always-running process, which `agentx serve` starts ([CLI](../cli.md#running-a-project)). It runs the agents and the services, each with its config from `agentx.json`, and owns the one API server. What it does at start and at stop, in order, is in [the contract](../contract.md#the-coordinator).

The code is `src/coordinator-runtime/`.

## The parts

| Part | Does | Doc |
|---|---|---|
| `coordinator.ts` | Reads the config, starts and stops the other parts, and has the coordinator's own routes. The only file that knows them all | this file |
| `project/` | Reads `agentx.json` and the values it names, and writes files only the coordinator's user may read | [below](#agentxjson) |
| `agents/` | Keeps the agents running and writes into their storage | [agents](agents.md) |
| `models/` | The project's logins to model providers and the models agents run on, which the web app's Settings changes | [below](#models-and-logins) |
| `api-server.ts` | The one HTTP server | [below](#the-api-server) |
| `services/` | Everything else the coordinator does: the contract of a service, agentx's nine, and the project's own | [services](services/services.md) |
| `web-app-api.ts` | Writes `.api.json`, the web app's way in, with the secret the web app takes from the coordinator | [below](#the-api-server) |

Imports go one way: `project/`, then `agents/`, then `models/`, then `api-server.ts`, then `services/`, then `web-app-api.ts`, then `coordinator.ts`. Each imports only what comes before it, and [the contract](../contract.md). No service imports another.

<a id="agentxjson"></a>

## `agentx.json`

`agentx/agentx.json` holds every setting of the project, the same on every machine. No agent reads it. A new project's is [the template's](../../../templates/project/agentx/agentx.json).

| Key | Holds |
|---|---|
| `agents` | The agents, by name, each with its `description`, `canSendTo`, `env`, `promptVars` and `runner` ([what each becomes](../contract.md#agentjson)), and `services`, its block for each service ([an agent's blocks](services/services.md#an-agents-blocks)). `agentx init-agent` adds an entry |
| `services` | Each service's config that is the project's, by the service's name; `{}` for one that is left out. The service checks it ([services](services/services.md)) |
| `database` | The web app's database, a `postgres://` URL holding its password, such as Supabase's; `"$AGENTX_DATABASE_URL"` in a new project. None, or an empty value, is the SQLite file. The `db` and `pages` services use it, and `agentx dev` and `agentx server` give it to the web app ([the database](../web-app.md#the-database)) |
| `publicUrl` | The project's address from outside, such as `https://example.com`: the web app, and the API server below `/agentx/`, for a service that gives out a URL. Each agent's prompt names it as the web app's address (`promptVars.webAppUrl`); a slash at its end is dropped. `AGENTX_PUBLIC_URL` in the coordinator's environment wins over it for one run, as `agentx dev` sets it; an empty one means none |
| `models` | The models agents run on: `enabled`, a list of `<provider>/<id>`, and `default`, one of them ([which an agent runs on](../contract.md#agentjson)). None runs each agent on its own model. A new project enables the template agent's, `openai/gpt-6.2-sol`. A value of another shape is logged and left out |
| `timezone` | The project's time zone, such as `"Asia/Kolkata"`; `null` for the machine's ([time](../agent-runtime/runtime.md#time)) |
| `apiToken` | The token of the [private routes](#the-api-server) |
| `backup` | Backups of `agentx/storage/` on a server, which `agentx server` makes and the coordinator does not read ([backups](../cli.md#backups)) |
| `ports` | The ports of the agents and the web app on `127.0.0.1` ([ports](../cli.md#ports)). `agentx serve` tells the coordinator its own; the coordinator reads the web app's, where the [proxy service](services/proxy.md#the-web-api) calls it |

**Which agents run.** Those that `agents` lists and that have a folder in `agentx/agents/` with a `.pi/settings.json`. The coordinator logs a listed agent with no folder and a folder that is not listed, and runs neither. Nor does it run one whose `storage/` is a folder of its own, or one named `web`, in any case ([storage](../contract.md#storage)).

**Values.** A string that is exactly `"$NAME"` names a variable: what differs from one machine to the next, and every secret, so the checked-in file holds neither.

- Its value comes from the coordinator's environment when that sets the variable, else from `agentx/.env`. An empty value counts as none. No agent is given `agentx/.env` or a value it holds, other than its own `env` and `promptVars`.
- It is read as a value in an object or an item in a list, such as `"chats": ["$ADMIN_CHAT"]`. So a text of a service's that starts with `$` is written so that it is not exactly `"$NAME"`.
- A service, and an agent's `env` and `promptVars`, get the config with each value in its place, and without a key or a list item whose value is missing: `["$A", "$B"]` with `B` unset is `[<A's value>]`.
- At start the coordinator logs each variable that has no value, but those of `backup`, which only the CLI reads, and of `ports` and `database`, as none is the default port or the SQLite file: `<path> in agentx.json has no value: <NAME> is not set, in the environment or agentx/.env.`, the path giving a list item's index, such as `agents.main.services.telegram.chats[1]`.

**When it is read.** When `agentx serve` starts, so a change applies when it starts again. Two things are read at each use: whether an agent is in the project, and whom an agent may send to. And `models`, which Settings changes through the coordinator, applies at once.

## The API server

One HTTP server for the coordinator's own routes and every service's, on `127.0.0.1` at the port `agentx serve` gives it: `--port`, else [the agents' port](../cli.md#ports). Plain HTTP: TLS and the way in from outside are a reverse proxy's ([`agentx server`](../cli.md#agentx-server)).

Every route is a `Route`: a `method` (`GET`, `POST`, or `*` for any), a `path`, where a segment that starts with `:` is a parameter and a last segment `*` takes the rest of the path as it was sent, who may call it, a `summary`, and `handle`. A service's routes are served under `/services/<name>/`.

**Who may call a route:**

| `access` | Who | With |
|---|---|---|
| `private`, the default | The project's own systems, such as the web app's server | `Authorization: Bearer <apiToken>`. Another token, or none, gets 401. With no `apiToken` set, every private route answers 503 |
| `public` | Anyone | Nothing. A route that must know its caller, such as a webhook, checks a signature or a token itself |
| `agent` | An agent the coordinator runs | Its own token, which the coordinator makes each time `agentx serve` starts. The handler gets the agent, and the thread and workflow the call names, the thread being `main` when the call names none or one that is no thread id ([a call to the coordinator](../contract.md#a-call-to-the-coordinator)). Without an agent's token, 401: the API token does not pass |

People are never authenticated here. The web app signs them in and calls with the API token, such as the [bucket's `web/` routes](services/bucket.md#routes) for its files and the [webhooks' `page`](services/webhooks.md#a-call-from-a-page) for a person's call from a page.

**The web app's way in.** Once the server listens, the coordinator writes `agentx/storage/web/.api.json`, `{ "url", "token"?, "secret", "bucketPublicUrl"? }`, readable by its owner only, written beside and renamed into place (`web-app-api.ts`): its address; the API token, left out when there is none; and `secret`, new at each start, with which the [proxy service](services/proxy.md#the-web-api) calls the web app for an agent. `bucketPublicUrl` is the bucket's `publicUrl` from its [config](services/bucket.md#config), without a `/` last, when it has a value, for [an agent's page](../web-app.md#an-agents-page). The [web app](../web-app.md)'s server reads it at each call, as the port and the secret change between starts.

**A request and its answer:**

- The handler gets the path's parameters, the query, the headers and the body. A body over 1 MB gets 413, saying the limit; a route may set another for each request from its path and headers, before the body is read, as [a webhook that takes files](services/webhooks.md#a-form-with-files) does.
- It answers a status and a body, sent as JSON, or, with a `type`, as the text it is, such as a page.
- A path no route has gets 404, and one with another method 405.
- A handler that throws answers 500. The log names the route by its pattern, never by its URL, which may hold a webhook's token.
- A `stream` route, an agent's, gets the request and the response as they are, its body unread and no limit on it, and answers on the response itself, or with a status and a body before it has, as the [proxy](services/proxy.md#how-it-works) does.

**The coordinator's own routes:**

| Route | Access | Answers |
|---|---|---|
| `GET /health` | public | 200 while `agentx serve` runs, for the host's health check |
| `GET /agents` | private | [How each agent is](agents.md#how-each-agent-is) |
| `GET /routes` | private | Every route, with its method, path, access and summary |
| `GET /agent/routes` | agent | The routes an agent may call, each with its service and summary, which the agent's prompt lists. One of a service that is off says so |

## Models and logins

What [Settings › Models](../web-app.md#models-and-logins) shows and changes, in `models/`, through Pi's own `ModelRuntime` over the project's `agentx/.pi/auth.json` and `models.json` ([Pi reference](../agent-runtime/pi-reference.md#logins-and-models)).

- **A login** is the project's, which every agent uses, as `agentx login` makes ([logins](../cli.md#logins)). The coordinator runs Pi's sign-in and holds its steps: a link to open, a device code, a question. The web app reads them and sends the answers. One sign-in runs at a time: a new one cancels it, and so does no answer for 10 minutes. The steps never hold an answer, so never a key.
- **The models.** Enabling, disabling or making a model the default saves [`models`](#agentxjson) in `agentx.json` and writes it into every agent's `agent.json` at once, where each agent's next session reads it ([`models`](../contract.md#agentjson)). The default cannot be disabled. The first model enabled becomes the default.
- **A model Pi does not list**, such as a new one, is added to its provider in `agentx/.pi/models.json` when it is enabled, with Pi's defaults. That file is not in git, so it is added on that machine only: on another, enable it again.

**Its routes**, private, under `/models`:

| Route | Body | Answers |
|---|---|---|
| `GET /models` | | `{ providers, enabled, default, signIn }`: each provider Pi signs in to, `{ id, name, signedIn, account?, key?, models }`, `signedIn` being `oauth`, `api_key` or `null`; the sign-in, or `null` |
| `GET /models/sign-in` | | The sign-in: `{ provider, method, status, steps, prompt?, error? }`, `status` being `running`, `done`, `failed` or `cancelled` |
| `POST /models/sign-in` | `{ provider, method }`, `method` being `oauth` or `api_key` | Starts one, and answers it at its first step |
| `POST /models/sign-in/answer` | `{ prompt, value }` | Answers the question `prompt`, and the sign-in at its next step |
| `POST /models/sign-in/cancel` | | The sign-in, cancelled |
| `POST /models/sign-out` | `{ provider }` | Removes the project's login |
| `POST /models/enable`, `/models/disable`, `/models/default` | `{ model }`, `<provider>/<id>` | The models, `{ enabled, default }` |

A wrong provider, method, prompt or model answers 400 saying why.

## Limits

- One project on one machine: each agent's state is files on a local disk.
- Nothing proves who calls a private route but the API token, so it must stay with the project's own systems.
- What changes with sandboxes is in [the agents' limits](agents.md#known-limits).
