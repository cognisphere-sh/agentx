# Coordinator runtime

The coordinator is the one always-running process of a project. `agentx serve`, in the project root, `agentx/` or `agentx/agents/`, starts it. It runs every agent as a process of its own, and its services, each with its config from `agentx.json`: agentx's, always on, the [relay](services/relay/README.md), which delivers the events agents send, the [scheduler](services/scheduler/README.md), which fires their schedules, [Composio](services/composio/README.md), which is their way to Composio's tools and brings them their triggers' events, [Telegram](services/telegram/README.md), [webhooks](services/webhooks/README.md) and [api](services/api/README.md), and the project's own services, which its developer writes in `agentx/services/` and `agentx.json` turns on. It owns the API server: its own routes report and control the agents, and each service's routes are served under `/services/<name>/`. With a person's `agentx event deliver`, it is the only way into an agent from outside, and its agent routes are an agent's way to the services ([D114](#d114)).

It reaches an agent only by starting and stopping its process, by reading `agentx.json` and the agent's checked-in files, and through plain files: its inbox, heartbeat, schedule state and its connection to the coordinator, in the agent's central folder, `agentx/storage/<agent>/`, not through its `storage` link, which a sandbox's host will not have ([D65](../agent-runtime/agent/README.md#d65)).

```
src/coordinator-runtime/
  coordinator.ts     class Coordinator: finds the agents and the services, starts them, its own routes, stops
  api-server.ts      class ApiServer: routes, the API token and each agent's token; Route, the API contract of the coordinator and every service; jsonBody
  agent-manager.ts   class AgentManager: one agent's process, its restarts and its heartbeat
  deliver-event.ts   deliverEvent, deliverTo: put an event into an inbox, the only code that does
  agent-file.ts      agentFile: a file an agent names in a call, checked to be inside its directory or storage
  auth.ts            AuthScheme: a bearer token, a header or an HMAC-SHA256, added to a call or checked on a request
  config-values.ts   the values agentx.json names as "$NAME", from the environment and agentx/.env; each variable it names; publicUrl
  secret-store.ts    class SecretStore: one service's secrets that people submit for agents, in agentx/storage/.<service>-secrets.json, each with its one use;
                     readPrivate and writePrivate, for the coordinator's private JSON files
  secret-page.ts     askSecret, an agent's request for a secret and its link; secretRoutes, the page a person submits it on, the routes submit/:token of
                     the service that keeps it
  service.ts         ServiceDefinition, the contract of every service; its context; class Service, the base of agentx's own
  project-services.ts  the project's own services in agentx/services/: finds them, imports one, checks its shape
  service-runner.ts  class ServiceRunner: starts a service, runs its polling, stops it, and starts it again
  services/
    services.ts      agentx's services, always on, in the order they start
    relay/           the send route, an event an agent sends into the inbox it names
    scheduler/       class Scheduler, one agent's schedules
    composio/        the agents' Composio sessions, calls and triggers, with the project's key; Composio's webhook, each trigger event into its agent's inbox
    telegram/        each listed agent's Telegram bot, its chats' messages and button taps into the agent's inbox, and the Bot API for the agent
    webhooks/        each agent's webhooks, which it keeps through the service, with this machine's tokens and their signing secrets; each request to its workflow
    api/             outside APIs that need a secret, agentx.json's and each agent's own, whose secrets it keeps, called for the agent
```

```mermaid
flowchart LR
  subgraph SERVE["agentx serve (one process)"]
    C["Coordinator"] --> M["AgentManager per agent"] & H["API server: /health, /agents, /routes, /services/&lt;name&gt;/"]
    C --> D["relay service: POST /services/relay/send"] & S["scheduler service, each second"] & CW["composio service: /services/composio/session, execute, mcp, triggers/…, webhook"]
  end
  M -- "starts, signals, IPC lifeline" --> A["agent a's process"]
  A -- "writes" --> HB["storage/a/heartbeat"] -- "read by" --> M
  C -- "writes its address and a's token" --> CJ["storage/a/coordinator.json"] -- "read by" --> A
  A -- "send, with a's token" --> D -- "event, files, agentX-FromAgent" --> IB["storage/b/workspace/inbox"]
  D -. "refused: the call's error" .-> A
  A -- "bot/&lt;method&gt;, with a's token" --> TW
  A -- "path and body, with a's token" --> AP["api service: POST /services/api/&lt;api&gt;"] -- "with the API's authentication" --> EX["outside API"]
  S -- "due: event" --> IA
  CO["Composio"] -- "signed trigger event" --> CW -- "event, data.json" --> IA
  TGM["Telegram"] -- "message or button tap, with the bot's secret token" --> TW["telegram service: POST /services/telegram/&lt;agent&gt;"] -- "event, files" --> IA
```

The coordinator finds the agents when it starts: those `agentx/agentx.json` lists that have a folder in `agentx/agents/` ([D63](#d63)). It logs a listed agent without a folder and a folder that is not listed, and runs neither. It makes an agent's storage when it is missing, and skips an agent whose `storage` is a folder of its own. Adding or removing an agent means starting `agentx serve` again.

## An agent's process

The `AgentManager` runs one agent ([D56](#d56)). It is where the agent's sandbox will go.

- **Start.** It starts the agent's process (`dist/agent-runtime/supervisor/agent-process.js`), which runs the agent ([supervisor](../agent-runtime/supervisor/README.md)), in the agent directory, with the coordinator's own Node and its environment without the coordinator's secrets, in a process group of its own. `hidden`, which the coordinator sets, says which variables are left out: every one `agentx.json` names as `"$NAME"`, in `publicUrl`, `apiToken` and the services' config, so a key a deployment sets for a service does not reach an agent. It prefixes each line the process prints with the agent's name.
- **Lifeline.** The process exits when its IPC channel to the coordinator closes ([D59](#d59)).
- **Restarts.** A process that exits by itself is started again, with a backoff. After 5 restarts with no long run, the agent is `failed`, and its events wait in its inbox until it is started again, through the API or by starting `agentx serve` again.
- **Heartbeat.** The process writes `storage/heartbeat` every 10 seconds while its loops work. A process with no new heartbeat for 60 seconds is hung, and the manager kills it ([D57](#d57)).
- **Stop.** The first stop sends `SIGTERM`, which lets running work finish; a second stops it now.

An agent's state is `starting`, `running`, `restarting`, `failed`, `stopping` or `stopped`.

## Delivering

`deliverEvent` (`deliver-event.ts`) puts an event into an agent's inbox ([D48](../agent-runtime/events/README.md#d48)). Nothing else writes an inbox. The relay calls it for what agents send, the scheduler for schedules, and every other service through `context.deliver`. A person's `agentx event deliver` calls it in the CLI's process, needs no `agentx serve`, and is held to no `canSendTo`. `deliverTo` takes the agent by its name, which `agentx.json` must list.

- It writes the inbox in the agent's central folder, and refuses an agent whose `storage` is a folder of its own, or whose inbox is reached through a link inside that folder: the agent owns its storage, and could point its inbox at another folder of the host, such as another agent's inbox.
- It checks the event as the queue would, and refuses a `workflow.<name>` thread the agent does not have.
- It adds the `agentX-` facts its caller gives, copies the files into the event's folder, and adds the content's last line, which names them.

## Services

Everything the coordinator does besides running the agents is a service ([D66](#d66)): a class with the shape of `ServiceDefinition` (`service.ts`). agentx's own extend `Service`, each in a folder of its own under `services/`, with a doc of its own under `services/` here; a project's own are in its `agentx/services/` ([below](#the-projects-own-services)). Each hook may be left out, and `routes`, its API contract, may be empty:

| Hook | When | What it does |
|---|---|---|
| `onStart(context)` | once, before the API server and the agents start | Checks its config, and starts its polling with `context.every`. A throw leaves the service off. |
| `onStop()` | after the agents have stopped and its polling has ended | Its last work. |

A service declares its API in `routes`: each route's method, path below `/services/<name>/`, access and summary, and its handler ([the API server](#the-api-server)). They are served only while the service is on.

The context gives a service its `config`, with the value of each `"$NAME"` in it ([below](#config-and-values)), the `agents` the coordinator runs (each one's name, directory and central storage folder), `storage`, the project's central storage folder `agentx/storage/`, where a service keeps what is the project's in a file whose name starts with a dot, the project's `publicUrl`, without a slash at its end, `stopping()`, true once a stop has begun, `deliver(agent, event, files)`, which puts an event into an agent's inbox with `deliverEvent` and `agentX-Service: <name>`, keyed by the service's own id for it, with its files, each a path or a name with its content, such as a download or a request's body, which goes straight into the event's folder, and `every(ms, work)`, which runs `work` every `ms` until the service stops ([D67](#d67)).

| Service | What it does |
|---|---|
| [relay](services/relay/README.md) | Delivers each event an agent sends with its `send` route into the receiver's inbox, or answers why not. |
| [scheduler](services/scheduler/README.md) | Each second, fires every agent's schedules that are due; not while the coordinator stops. |
| [composio](services/composio/README.md) | The agents' way to Composio: each thread's session, a workflow's tools, the model's MCP requests, and the triggers of each agent its entry allows, with the project's `apiKey`, which no agent holds, for the user id and policy of each agent's entry. Composio's webhook: each signed trigger event into the inbox of the agent with its Composio user id, checked with its `webhookSecret`. Each part works when its value is set. |
| [telegram](services/telegram/README.md) | Sets the webhook of each listed agent's bot at start, for each agent whose bot token is set; each message from a chat the agent lists, with its files, and each tap on a button the agent put under its message, into its inbox. Calls Telegram's Bot API for the agent, as its bot. |
| [webhooks](services/webhooks/README.md) | Each agent's webhooks, which the agent keeps through the service's routes, each with a URL of this machine's: a request whose URL holds a webhook's token goes to the workflow it names, with its body and headers as files. A webhook may check its requests with its signing secret, which a person submits for it, and say what to answer. Tells the agent of each URL that is new on this machine. Off without `publicUrl`. |
| [api](services/api/README.md) | Calls the outside APIs `agentx.json` names, for the agents each one lists, and each agent's own, whose secret a person submits through a link the agent asks for, within each API's scope, and adds its authentication. |

- **agentx's and the project's own.** agentx's services are always on, and start in the order above ([D126](#d126)). The project's own start after them, each when `agentx.json` lists it under `services`, so they stop first. A name that neither agentx nor `agentx/services/` has is logged and skipped.
- **A service that fails to start** is off and says why; the agents and the other services start all the same. An agent's call to one of its agent routes answers 503, `Service "<name>" is off: <why>`, so the agent can tell a person; the list of an agent's routes shows such a route as off. It stays off until `agentx serve` starts again.
- **Polling.** `every` never starts a run while the last one goes on, and logs a failure, so no service can end the coordinator.

### Config and values

`agentx.json` holds every setting of the project, the same on every machine ([D68](#d68)): the agents, `publicUrl`, `apiToken`, and each service's config, `services.<name>`, `{}` when there is none, which the service checks. A new project's, with one agent:

```json
{
	"publicUrl": "$AGENTX_PUBLIC_URL",
	"apiToken": "$AGENTX_API_TOKEN",
	"agents": { "main": { "description": "" } },
	"services": {
		"composio": {
			"apiKey": "$COMPOSIO_API_KEY",
			"webhookSecret": "$COMPOSIO_WEBHOOK_SECRET",
			"agents": { "main": { "userId": "main@my-project", "triggers": false, "session": { "toolkits": { "enable": ["gmail", "…"] } } } }
		},
		"telegram": { "agents": { "main": { "botToken": "$TELEGRAM_BOT_TOKEN_MAIN", "chats": [] } } },
		"api": {}
	}
}
```

- **Values** (`config-values.ts`). A string that is exactly `"$NAME"` names a variable: what differs from one machine to the next, such as the project's address, and every secret. Its value comes from the coordinator's environment or `agentx/.env`, which only the coordinator reads, the first that has one; an empty one is none. The agents' own secrets are in the [stores](#agents-secrets) of the services that use them, never one of these. A `"$NAME"` is read as a value of an object, not inside a list. A service gets its config with each value in its place, and without a key whose value is missing. Any other value is used as it is.
- **`agentx/.env`.** Each machine, a laptop with `agentx dev`, a test server or the production server, has its own, gitignored, with a commented-out line, `# NAME=`, for each variable: the project template's, with what each is for, and one that `init-agent` and `upgrade-project` add for every other variable `agentx.json` names, such as an agent's bot token. Each agent reads its own `.env` ([D43](../agent-runtime/agent/README.md#d43)).
- **`publicUrl`** is where the API server is reached from outside, such as `https://agents.example.com`, for a service that gives out a URL. `AGENTX_PUBLIC_URL` in the coordinator's environment wins over it for one run, an empty one meaning none, as `agentx dev` sets it for its tunnel ([D109](#d109)).
- **What the project lacks.** At start, the coordinator reads the environment and `agentx/.env` once, and logs each variable `agentx.json` names that has no value, once: `<path> in agentx.json has no value: <NAME> is not set, in the environment or agentx/.env.` The services do not log their own. `agentx dev` and `agentx server` ask for each variable under `services` that neither answers ([deploy](../cli/deploy/README.md)).
- **Kept from the agents.** No variable `agentx.json` names reaches the agents' processes: the [AgentManager](#an-agents-process) leaves each one out.

### Agents' secrets

An agent meets services nobody set up for it: an API with a key, a webhook that signs its requests. It asks a person for the secret through the service that will use it, the [api](services/api/README.md#an-agents-own-apis) or the [webhooks](services/webhooks/README.md#a-webhooks-signing-secret) service, and never holds it ([D118](#d118)). Each such service keeps its agents' secrets in a store of its own, and the project's secrets are the developer's, in `agentx/.env` ([D121](#d121)).

- **The request** (`askSecret` in `secret-page.ts`). The agent calls the service's route with the secret's name, a description of what it is and where the person finds it, its use, and `thread`, the thread that hears when it is submitted, else the one the call comes from. The service answers `{ url }`, `<publicUrl>/services/<service>/submit/<token>`, with a token of 32 random bytes; without `publicUrl` it refuses. A request for a name replaces an earlier one that still waits, whose link stops; a secret submitted under the name stays until the person submits the new one.
- **The page** (`secret-page.ts`) is the public routes `submit/:token` of that service. `GET` shows who asks, the secret's name and description, and where it will go, as the service says it: for an API, its base URL in large letters, its scope and how the secret is sent; for a webhook, its name. Everything the agent wrote is shown as text. Opening it changes nothing, so a chat's preview of the link does not use it up. `POST`, the page's form, takes the value, without the spaces around it and of at most 10,000 characters; the store keeps it with the request's use, and the link ends. The agent's thread gets an event with `source: secret` and `secret: <name>` in its metadata and the service's `agentX-Service`, which says how to use the secret. A link is good once, and for a day; one that was used, is older, or was replaced answers 404 with a page that says so.
- **The store** (`secret-store.ts`): `agentx/storage/.<service>-secrets.json`, such as `.api-secrets.json` and `.webhooks-secrets.json`, readable by the coordinator's user alone (mode 600), in no agent's storage folder, as its name starts with a dot. It holds each agent's secrets by name, with the description, the use and the value, and the requests that wait, by the SHA-256 of each link's token, so the file opens no link. Requests last across a restart, and one past its day is dropped when the file is read. A service reads only its own file, and a secret only for the agent that calls or is called, so a secret reaches no other use and no other agent. A file that cannot be read, as one broken by hand, counts as empty, with a line in the log: `agentx serve` starts, and a request or a submit fails until a person mends it, so nothing writes over it.

### The project's own services

A project's developer writes a service in `agentx/services/<name>/index.ts` ([D75](#d75)), and lists it in `agentx.json` under `services` to turn it on; [write a service](../../user_guides/write_a_service.md) shows how. At start, the coordinator (`project-services.ts`):

1. Finds each folder of `agentx/services/` with an `index.ts`. One with the name of agentx's own services, or a name that is not letters, digits and dashes, is refused, and one that `agentx.json` does not list is not run; each says so in the log.
2. Imports the listed ones into its own process. Node strips their types ([D74](../agent-runtime/functions/README.md#d74)); `agentx/package.json` gives their npm packages.
3. Makes each one with its default export, a class, and checks its shape: each route with a method, path, summary and `handle`, and the hooks functions. A service gets its secrets through its config, so one that lists `secrets` is refused, with how to name them as `"$NAME"`. A file that fails to import, a default export that is not a class, a constructor that throws, or a wrong shape leaves that service off, with a log line, as an `onStart` that throws does.

From there it runs as agentx's own do. The types come with the `@cognisphere-sh/agentx` package: `ServiceDefinition`, `ServiceContext`, `Route`, `ApiRequest`, `AgentRequest` and `ApiResponse`. A change takes effect when `agentx serve` starts again.

## The API server

The coordinator owns the one API server (`api-server.ts`); a service has no server of its own. `node:http`, on `--host` (default `127.0.0.1`) and `--port` (default 3100). Plain HTTP: TLS comes from a reverse proxy.

Every route, the coordinator's and each service's, is a `Route` ([D69](#d69)):

```ts
{ method: "POST", path: "agents/:agent/stop", access: "private", summary: "Stops an agent once its running work is done.", handle: ({ params, query, headers, body }) => ({ status: 202, body: … }) }
```

A segment that starts with `:` is a parameter. The handler gets the path's parameters, the query (`URLSearchParams`), the headers, the body, up to 1 MB (413 over it), and on an agent route the calling agent. It answers a status and a body, sent as JSON, or, with `type`, as the text it is with that content type, such as a page, and `cache-control: no-store`. `jsonBody(body)` gives the JSON object a body holds, or undefined; a throw answers 500, and the log names the route by its pattern, never by its URL, which may hold a webhook's token. A path no route has is 404, and one with another method 405.

**Who may call** ([D70](#d70)):

- **`private`**, the default: the project's own systems, such as the web app's server, with `Authorization: Bearer <the API token>`, the value of `apiToken` in `agentx.json`, `"$AGENTX_API_TOKEN"` in a new project. Without it, or with another, 401. When it has no value, private routes answer 503, and `agentx serve` says so.
- **`public`**: anyone. A route that must know its caller, such as a webhook, checks it itself, by the signature or the token of the external service that calls it, before it does anything.
- **`agent`**: an agent the coordinator runs, with `Authorization: Bearer <its own token>` ([D114](#d114)). Its handler gets an `AgentRequest`, an `ApiRequest` with the agent as `request.agent`: its name, directory and storage. It gets `request.thread` too, the agent's thread the call comes from: the call's `agentx-thread` header when it is a thread's id, as a Pi session of the agent and its workflows send it, else `main`. And `request.workflow`, the workflow that calls, from `agentx-workflow`, when it is a workflow's name. Both are the agent's word, as the body is. Without an agent's token, 401; the API token does not pass.

People are never authenticated here. The web app signs them in, and calls the coordinator with the API token.

### An agent's calls

At each start, once its services are on and the API server listens, the coordinator makes a random token for each agent and writes it, with the address the agent reaches it at on this host, to `coordinator.json` in the agent's central storage, readable by its owner alone. Then it starts the agents. It deletes the files when it has stopped. The agent's processes read the file as `storage/coordinator.json` and call with `callService` ([agent runtime](../agent-runtime/README.md#calling-the-coordinators-services)). A file a call names, such as one to send or upload, is checked with `agentFile` (`agent-file.ts`): its real path must be inside the agent's directory or its storage ([D117](#d117)).

| Route | Access | Answers |
|---|---|---|
| `GET /health` | public | 200 `{ "ok": true }` while the coordinator runs, for the host's health check ([D58](#d58)). |
| `GET /agents` | private | `{ "agents": [{ agent, state, since, restarts, lastExit, pid }] }`: 200 when every agent is `running` or `stopped`, 503 otherwise. |
| `POST /agents/:agent/start` | private | Starts a stopped or failed agent, with its count of restarts at 0. 202 with its state. |
| `POST /agents/:agent/stop` | private | Stops an agent once its running work is done, as at a stop of `agentx serve`. 202 at once with its state; its events wait in its inbox. |
| `POST /agents/:agent/restart` | private | Stops it, then starts it; a stop meanwhile cancels the start. 202. |
| `GET /routes` | private | Every route, the coordinator's and the services', with its method, path, access and summary, so the web app can find them. |
| `GET /agent/routes` | agent | The routes an agent may call, each with its service and summary: what the model's prompt lists ([services extension](../agent-runtime/pi/pi-package/services/README.md)). |
| `/services/<name>/...` | as the route says | The routes of the service `<name>`, while it is on. |

An unknown agent is 404, and controlling one while `agentx serve` stops is 409.

## Stopping

The first `SIGINT` or `SIGTERM` lets every agent finish its running work; the second stops them at once. The services go on meanwhile, but the scheduler fires nothing: a fire due then is dealt with at the next start, as one due while `agentx serve` was down. When every agent has exited, the services stop, the last started first: each one's polling ends, a run in progress is awaited, and its `onStop` runs. Then the API server closes, so the agents' calls are answered while they drain, and `agentx serve` exits 0. Events that arrive meanwhile wait in the inboxes.

How to run it on a server: [Run a project on a server](../../user_guides/run_on_a_server.md).

## Known limits

- Until sandboxes, an agent runs as the same OS user as the others, so it can write any agent's files and send as another agent. The rules hold for agentx's own code, not against an agent that sets out to break them.
- Until sandboxes, an agent can read another agent's `coordinator.json`, `agentx/.env` and the services' secret stores, as it reads any file of its OS user.
- **Whoever has a secret's link can submit** a value, until it is used or a day has passed. The agent has it too: nothing proves a person submitted. A page behind a sign-in would close this.
- An agent that crashes after runs of more than 10 minutes is restarted for ever; `/agents` shows its restarts.
- One project on one machine: each agent's queue is a file on a local disk.
- The project's own services run in the coordinator's process. Its config limits what the context gives one, not what it can read: the whole environment and every file. An error it throws outside its hooks, routes and `every`, such as in a timer of its own, ends `agentx serve` and every agent with it. Until sandboxes, an agent can write `agentx/services/`, and its code would run in the coordinator at the next start.

## Decisions

<a id="d56"></a>
### D56. Each agent is a process of its own, which the coordinator's AgentManager keeps running

- **Decision.** The coordinator starts each agent's process, in a process group of its own, through an `AgentManager`. It restarts an exited process after 1 s, doubling up to a minute, sets that back after a run of 10 minutes, and marks the agent `failed` after 5 restarts with no such run.
- **Why.** A process keeps one agent's crash from stopping the others, and is the boundary a sandbox needs. Only something outside the process can restart it, kill a hung one, or give up.
- **Rejected.** All agents' loops inside the coordinator: a Node process less per agent, but a sandbox would split them apart again.

<a id="d57"></a>
### D57. An agent's heartbeat is a file in its `storage/`

- **Decision.** The manager reads `storage/heartbeat`, and counts only a time written since it started the process. 60 seconds without one is a hung process, which it kills.
- **Why.** A file works the same across a sandbox's boundary. A time later than the start tells this process from an earlier one, which a process id would not.
- **Rejected.** Messages over the IPC channel, which exist only between Node processes on one machine; an HTTP port per agent.

<a id="d58"></a>
### D58. `/health` says whether the coordinator runs; `/agents` says how each agent is

- **Decision.** `GET /health` is 200 while the coordinator runs, and needs no token. `GET /agents` lists each agent's state, needs the API token, and is 503 unless every agent is `running` or `stopped`: one stopped on purpose is not a fault.
- **Why.** A load balancer that watched the agents would take the whole server out of service for one failed agent. A person's monitor wants to know about that agent.

<a id="d59"></a>
### D59. An agent's process ends with the coordinator

- **Decision.** The manager gives the agent's process an IPC channel, and the process exits at once when it closes.
- **Why.** A coordinator killed with `SIGKILL` runs no handler, so only something the operating system closes can end the agents. Otherwise the next coordinator would start a second process per agent.
- **Consequence.** The channel exists only between Node processes on one machine; a sandbox will replace it with its own end.

<a id="d63"></a>
### D63. The project's `agentx.json` lists its agents

- **Decision.** `agentx/agentx.json` holds, under `agents`, each agent's `description` and `canSendTo`. `init-agent` adds an entry. The coordinator runs the agents it lists. What one agent needs to run stays in its `.pi/settings.json`.
- **Why.** Who the agents are, what each does and who may reach whom are facts about the project, read by the coordinator and by every agent's prompt.
- **Consequence.** A folder in `agents/` that the file does not list is not run.

<a id="d66"></a>
### D66. Everything the coordinator does besides running the agents is a service, in its process

- **Decision.** The relay, the scheduler and every later part of the coordinator have one shape, `ServiceDefinition`, with `onStart`, `routes` and `onStop`; agentx's own extend the class `Service`. agentx's are always on ([D126](#d126)); the project's own are turned on in `agentx.json`. They run in the coordinator's process. One whose `onStart` throws is off, and nothing else is.
- **Why.** Webhooks, Composio's triggers, Telegram and polling each need start-up work, polling, routes and a clean stop. One contract wires each in the same way, instead of by hand in the coordinator. Services are agentx's or the project developer's code, so they are trusted as the coordinator is, and mostly wait on files and the network.
- **Rejected.** A process per service: it would isolate a service's crashes and secrets, but needs requests forwarded to it, a way to deliver, and restarts like an agent's. A service that needs it can start its own child in `onStart`.
- **Consequence.** Running the agents stays the coordinator's own, not a service: every service waits for it at stop, and the agents will run apart from the coordinator, in sandboxes.

<a id="d67"></a>
### D67. A service polls with `context.every`

- **Decision.** A service asks the coordinator to run its work every so many milliseconds. A run never overlaps the last one, a failure is logged, and when the service stops its runs end and the one in progress is awaited.
- **Why.** Each service keeps its own interval, as with a timer of its own, but the coordinator stops every one of them, and an unhandled rejection in a service's timer would end the coordinator and every agent with it.
- **Rejected.** A timer of the service's own; a `tick` the coordinator calls each second, which makes every service count its own interval.

<a id="d68"></a>
### D68. `agentx.json` holds all config, and names each machine's values and every secret as `"$NAME"`

- **Problem.** A project runs on a laptop, a test server and a production server. Its config is the same on each; its address and its secrets are not, and no secret may be checked in.
- **Decision.** `agentx.json` holds every setting: the agents, `publicUrl`, `apiToken`, and each service's config, `services.<name>`. A string that is exactly `"$NAME"` names a variable, whose value comes from the coordinator's environment or `agentx/.env`, the first that has one; an empty one is none. The coordinator gives a service its config with these values in place, and leaves out one without. Each machine has its own `agentx/.env`, gitignored, with a commented-out line for every variable the file names.
- **Why.** One checked-in file says what the project needs and where each value comes from, so reading it shows what a machine must set, and only the developer of each machine sets it. A service reads plain values, never the environment, so a project's own service gets its secrets as agentx's do. Each agent reads only its own `.env` ([D43](../agent-runtime/agent/README.md#d43)), so the coordinator's file keeps its secrets out of what Pi, the routers and the workflows get.
- **Rejected.** A config file per environment, checked in: the secrets would still need a place of their own. A config file of the services' own, `services.json`. `--public-url` on `agentx serve`, which every deployment would have to pass.
- **Consequence.** The coordinator knows every variable the project uses, so it keeps each one out of the agents' processes, even one the host sets in its environment, and `agentx dev` asks for each one that has no value.

<a id="d69"></a>
### D69. The coordinator and every service declare their API as routes

- **Decision.** The coordinator's own routes and each service's are `Route`s: a method, a path with parameters, an access, a summary and a handler. A service's are served under `/services/<name>/`, while it is on. `GET /routes` lists them all.
- **Why.** The contract is in one place, which the server matches, guards and lists, so the web app can find what each service offers. Under `/services/<name>/`, two services never claim one path.
- **Rejected.** One `onRequest` per service that routes its requests itself: every service would parse paths and check the token, and nothing could list the API.

<a id="d70"></a>
### D70. Private routes need the API token; a public route checks its caller itself; people sign in to the web app

- **Decision.** A route is `private` unless it says `public` or `agent` ([D114](#d114)). A private route needs `Authorization: Bearer` with the API token, `apiToken` in `agentx.json`, compared in constant time. A public route is open: `/health`, and webhooks, whose handlers check the signature or token of the service that calls them. The coordinator never signs people in: the web app does, and calls it with the token.
- **Why.** Three kinds of caller need three kinds of proof: the project's own systems hold a shared secret; an external service proves itself as that service does, such as Composio's signature; people already sign in to the web app, and a second sign-in would be a second auth system to keep in step. Private by default means nothing is open by mistake.
- **Rejected.** Binding the server to localhost instead of a token, which fails once the web app runs on another machine; the coordinator checking people's sessions.
- **Consequence.** The web app's server holds the token, never the browser. A reverse proxy should forward only webhook paths from the internet.

<a id="d75"></a>
### D75. A project's developer writes services of its own in `agentx/services/`, on the same contract, in the coordinator's process

- **Problem.** A project needs webhooks and pollers that agentx does not ship, such as Stripe's or GitHub's, without changing agentx.
- **Decision.** Each folder of `agentx/services/` with an `index.ts` is a service of the project, named after its folder. Its default export is a class with the shape of `ServiceDefinition`, typed with `import type` from `@cognisphere-sh/agentx` and checked by its shape. It runs when `agentx.json` lists it under `services`, after agentx's own, in the coordinator's process. A name of one of agentx's services is refused.
- **Why.** The same contract as agentx's services gives a project's service everything they have: its config with its values, routes, `deliver` and `every`. Listing it keeps a checked-in service off in a deployment that does not want it. Types only, and a check of the shape, need no runtime export from the package and work with any copy of agentx's code.
- **Rejected.** A process per project service: it isolates crashes, but every route, `deliver` and `every` would cross a channel, and the developer's code runs as the same OS user all the same. A base class exported at runtime to extend: a package entry for defaults of a few lines. On whenever its folder exists: no way to turn one off in a deployment but deleting it.
- **Consequence.** A project's service is trusted as the coordinator is; [known limits](#known-limits).

<a id="d109"></a>
### D109. `AGENTX_PUBLIC_URL` gives one run its own public address

- **Problem.** A server's address is its own, and a run on a laptop is reached through a tunnel whose address changes, which the services must use for the URLs they give out, such as a webhook's or a secret's link.
- **Decision.** `publicUrl()` in `config-values.ts` returns `AGENTX_PUBLIC_URL` when the coordinator's environment sets it, an empty one meaning none; else `publicUrl` in `agentx.json`, `"$AGENTX_PUBLIC_URL"` in a new project, with its value from the environment or `agentx/.env`. `agentx dev` sets the variable in its own process to its tunnel's address, or to nothing when it has no tunnel; it is the one variable `agentx dev` and `agentx serve` set.
- **Why.** A server keeps its address in its own `agentx/.env`, and a laptop's run gets its tunnel's without a change to any file. A run without a tunnel has no address rather than one a file gives, so it never points a bot or a webhook at the server.
- **Rejected.** Writing the tunnel's address into a file, which would change it on every run.

<a id="d114"></a>
### D114. A service gives agents routes of their own, and the coordinator makes each agent a token at every start

- **Problem.** An agent's processes need what only the coordinator's services hold: a bot's token, an API's secret, the right to deliver an event. An agent that holds such a credential itself can leak it, and a folder the coordinator polls gives no answer back.
- **Decision.** A route's access may be `agent`. At each start the coordinator makes a random token per agent and writes it, with its own address, to `coordinator.json` in the agent's central storage, before it starts the agents. An agent's processes call with that token, and the route gets the agent from it, never from the request. A call also names the thread it comes from, which a route may answer. `GET /agent/routes` lists the routes.
- **Why.** One path serves every call an agent makes, sending included, and each answers at once. The service adds the credential, so the agent holds none of an outside service. The token is agentx's own, works only on this host and only for that agent's routes, and a new start replaces it. The file is in the agent's storage, which a sandbox mounts, so every process of the agent finds it.
- **Rejected.** The token in an environment variable of the agent's process: every command the agent runs would inherit it. The API token: it is the coordinator's own, and would let an agent start and stop agents. Naming the agent in the request: any agent could call as another.
- **Consequence.** A call needs the coordinator running. Until sandboxes, an agent can read another agent's file.

<a id="d117"></a>
### D117. A file an agent names in a call must be inside its own directory or storage

- **Problem.** A call names files by path, such as one to send with an event or to upload. The coordinator can read every file of the host; an agent, in a sandbox, cannot.
- **Decision.** `agentFile` resolves the path from the agent's directory, follows links, and refuses a file whose real path is outside the agent's directory and its central storage.
- **Why.** A service reads for an agent only what the agent could read itself, so a call cannot fetch the coordinator's secrets or another agent's files. Paths, not bytes, keep large files out of the request, which is limited to 1 MB.
- **Rejected.** File bytes in the request: an album of photos would need a far larger limit, and every service would parse uploads.

<a id="d118"></a>
### D118. A person submits a secret through a one-time link of the service that uses it, and it is kept with the one use they saw

- **Problem.** An agent meets services nobody set up for it: an API with a key, a webhook that signs its requests. The agent must be able to get the secret into use by itself, without ever holding it, and a secret the coordinator holds must not be usable wherever the agent later says.
- **Decision.** The agent's request, to the service that will use the secret, names the secret and its use: an API's base URL, scope and authentication, or one of its webhooks. The service answers with a link at the project's public address, good once and for a day. Its page shows the agent, the description and the use, and takes the value into the service's store, with that use. The service reads a value only for that agent and that use.
- **Why.** The person reads where the secret will go at the moment they give it, and nothing the agent does later changes that. A page of the coordinator works in every project, and the value goes from the person's browser to the coordinator, past the agent, its chat and its files. Opening the link changes nothing, since a chat app fetches a link to preview it.
- **Rejected.** The secret through chat to the agent: it would be in the model's context, the session's files and the chat's history. A form in the project's web app: each project would build it. A secret usable by any API the agent defines: the agent could send it to an address of its own.
- **Consequence.** The request's use is the whole definition of an agent's API ([D120](services/api/README.md#d120)). Asking needs `publicUrl`.

<a id="d121"></a>
### D121. Each service keeps its agents' secrets in a store of its own; the project's are the developer's, in `agentx/.env`

- **Problem.** An agent's secret is for one use of one service: an API's key, a webhook's signing secret. The values of the project's services, such as a bot's token, are trusted for every agent, and an agent holds the link it gives out, so one it could have a person submit for them could set another agent's bot token or the secret a webhook's signature is checked with, and then forge events past `canSendTo`.
- **Decision.** The api and webhooks services each ask for, keep and read their agents' secrets, in `agentx/storage/.<service>-secrets.json`, with one `SecretStore` and one page. Every `"$NAME"` of `agentx.json` comes from the coordinator's environment or `agentx/.env` alone ([D68](#d68)).
- **Why.** The service that uses a secret knows its use, shows it on the page and reads it back, so the agent asks where it calls, and no service holds a secret that is not its own. What the project's services use is set by the developer of each machine, and nothing an agent does changes it.
- **Consequence.** A service that lacks a value of `agentx.json`, such as an agent's bot without its token, waits for the developer, and the agent tells a person what its refusal says.

<a id="d126"></a>
### D126. agentx's services are always on

- **Problem.** A new project should have every service agentx ships, with the config each needs, and a service that lacks a value should start once it has one, with nothing more to do.
- **Decision.** The relay, the scheduler, Composio, Telegram, webhooks and api always start, in that order (`builtInServices` in `services/services.ts`). Each one's config is its entry in `agentx.json`; one that lacks what it needs, such as `publicUrl` for webhooks, is off alone and says why, and Telegram leaves out each agent whose bot token has no value. The project's own services start after them, each when `agentx.json` lists it.
- **Why.** A service with nothing in its config does nothing, so being on costs nothing, and an agent's call to it says what it lacks. One kind of built-in service is one rule to read. A project's own service is code a deployment may not want, so listing it still turns it on.
- **Consequence.** A built-in service is kept from acting only by its config: an agent without a bot token has no bot, and an API not listed is not called.
