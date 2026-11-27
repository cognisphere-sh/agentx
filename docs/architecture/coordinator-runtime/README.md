# Coordinator runtime

The coordinator is the one always-running process of a project. `agentx serve`, in the project root, `agent-x/` or `agent-x/agents/`, starts it. It runs every agent as a process of its own, and its services: the [relay](services/relay/README.md), which delivers the events agents send, the [scheduler](services/scheduler/README.md), which fires their schedules, [Composio](services/composio/README.md), which is their way to Composio's tools and brings them their triggers' events, the optional services a project turns on, such as [Telegram](services/telegram/README.md), [api](services/api/README.md) and [secrets](services/secrets/README.md), and the project's own services, which its developer writes in `agent-x/services/`. It owns the API server: its own routes report and control the agents, and each service's routes are served under `/services/<name>/`. With a person's `agentx event deliver`, it is the only way into an agent from outside, and its agent routes are an agent's way to the services ([D114](#d114)).

It reaches an agent only by starting and stopping its process, by reading `agentx.json` and the agent's checked-in files, and through plain files: its inbox, heartbeat, schedule state and its connection to the coordinator, in the agent's central folder, `agent-x/storage/<agent>/`, not through its `storage` link, which a sandbox's host will not have ([D65](../agent-runtime/agent/README.md#d65)).

```
src/coordinator-runtime/
  coordinator.ts     class Coordinator: finds the agents and the services, starts them, its own routes, stops
  api-server.ts      class ApiServer: routes, the API token and each agent's token; Route, the API contract of the coordinator and every service; jsonBody
  agent-manager.ts   class AgentManager: one agent's process, its restarts and its heartbeat
  deliver-event.ts   deliverEvent, deliverTo: put an event into an inbox, the only code that does
  agent-file.ts      agentFile: a file an agent names in a call, checked to be inside its directory or storage
  auth.ts            AuthScheme: a bearer token, a header or an HMAC-SHA256, added to a call or checked on a request
  secret-store.ts    the secrets people submit, in agent-x/storage/.secrets.json: the project's own, and each agent's with its one use
  service.ts         ServiceDefinition, the contract of every service; its context; class Service, the base of agentx's own
  project-services.ts  the project's own services in agent-x/services/: finds them, imports one, checks its shape
  service-runner.ts  class ServiceRunner: starts a service, runs its polling, stops it, and starts it again
  services/
    services.ts      the core services, in the order they start, and the optional ones, by name
    relay/           core: the send route, an event an agent sends into the inbox it names
    scheduler/       core: class Scheduler, one agent's schedules
    composio/        core: the agents' Composio sessions and calls, with the project's key; Composio's webhook, each trigger event into its agent's inbox
    telegram/        optional: each listed agent's Telegram bot, its chats' messages and button taps into the agent's inbox, and the Bot API for the agent
    webhooks/        optional: each agent's webhooks, which it keeps through the service; each request to its workflow
    api/             optional: outside APIs that need a secret, agentx.json's and each agent's own, called for the agent
    secrets/         optional: a secret an agent asks a person for, submitted on a page of the coordinator
```

```mermaid
flowchart LR
  subgraph SERVE["agentx serve (one process)"]
    C["Coordinator"] --> M["AgentManager per agent"] & H["API server: /health, /agents, /routes, /services/&lt;name&gt;/"]
    C --> D["relay service: POST /services/relay/send"] & S["scheduler service, each second"] & CW["composio service: /services/composio/session, execute, mcp, webhook"]
  end
  M -- "starts, signals, IPC lifeline" --> A["agent a's process"]
  A -- "writes" --> HB["storage/a/heartbeat"] -- "read by" --> M
  C -- "writes its address and a's token" --> CJ["storage/a/coordinator.json"] -- "read by" --> A
  A -- "send, with a's token" --> D -- "event, files, agentX-FromAgent" --> IB["storage/b/workspace/inbox"]
  D -. "refused: the call's error" .-> A
  A -- "bot/&lt;method&gt;, with a's token" --> TW
  A -- "path and body, with a's token" --> AP["api service (optional): POST /services/api/&lt;api&gt;"] -- "with the API's authentication" --> EX["outside API"]
  S -- "due: event" --> IA
  CO["Composio"] -- "signed trigger event" --> CW -- "event, data.json" --> IA
  TGM["Telegram"] -- "message or button tap, with the bot's secret token" --> TW["telegram service (optional): POST /services/telegram/&lt;agent&gt;"] -- "event, files" --> IA
```

The coordinator finds the agents when it starts: those `agent-x/agentx.json` lists that have a folder in `agent-x/agents/` ([D63](#d63)). It logs a listed agent without a folder and a folder that is not listed, and runs neither. It makes an agent's storage when it is missing, and skips an agent whose `storage` is a folder of its own. Adding or removing an agent means starting `agentx serve` again.

## An agent's process

The `AgentManager` runs one agent ([D56](#d56)). It is where the agent's sandbox will go.

- **Start.** It starts the agent's process (`dist/agent-runtime/supervisor/agent-process.js`), which runs the agent ([supervisor](../agent-runtime/supervisor/README.md)), in the agent directory, with the coordinator's own Node and its environment without the coordinator's secrets, in a process group of its own. `hidden`, which the coordinator sets, says which variables are left out: `AGENTX_API_TOKEN` and each one a service declares in its `secrets`, so a key a deployment sets for a service does not reach an agent. It prefixes each line the process prints with the agent's name.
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

Everything the coordinator does besides running the agents is a service ([D66](#d66)): a class with the shape of `ServiceDefinition` (`service.ts`). agentx's own extend `Service`, each in a folder of its own under `services/`, with a doc of its own under `services/` here; a project's own are in its `agent-x/services/` ([below](#the-projects-own-services)). Each hook may be left out, and `routes`, its API contract, may be empty:

| Hook | When | What it does |
|---|---|---|
| `onStart(context)` | once, before the API server and the agents start | Checks its config and secrets, and starts its polling with `context.every`. A throw leaves the service off. |
| `onStop()` | after the agents have stopped and its polling has ended | Its last work. |

A service declares its API in `routes`: each route's method, path below `/services/<name>/`, access and summary, and its handler ([the API server](#the-api-server)). They are served only while the service is on.

The context gives a service its `config`, its own `secrets`, the `agents` the coordinator runs (each one's name, directory and central storage folder), `storage`, the project's central storage folder `agent-x/storage/`, where a service keeps what is the project's in a file whose name starts with a dot, the project's `publicUrl`, without a slash at its end, `stopping()`, true once a stop has begun, `deliver(agent, event, files)`, which puts an event into an agent's inbox with `deliverEvent` and `agentX-Service: <name>`, keyed by the service's own id for it, with its files, each a path or a name with its content, such as a download or a request's body, which goes straight into the event's folder, and `every(ms, work)`, which runs `work` every `ms` until the service stops ([D67](#d67)).

| Service | Kind | What it does |
|---|---|---|
| [relay](services/relay/README.md) | core | Delivers each event an agent sends with its `send` route into the receiver's inbox, or answers why not. |
| [scheduler](services/scheduler/README.md) | core | Each second, fires every agent's schedules that are due; not while the coordinator stops. |
| [composio](services/composio/README.md) | core | The agents' way to Composio: each thread's session, a workflow's tools and the model's MCP requests, with `COMPOSIO_API_KEY`, which no agent holds. Composio's webhook: each signed trigger event into the inbox of the agent with its Composio user id, with `COMPOSIO_WEBHOOK_SECRET`. Each part works when its secret is set. |
| [telegram](services/telegram/README.md) | optional | Sets each listed agent's bot webhook at start; each message from a chat the agent lists, with its files, and each tap on a button the agent put under its message, into its inbox. Calls Telegram's Bot API for the agent, as its bot. |
| [webhooks](services/webhooks/README.md) | optional | Each agent's webhooks, which the agent keeps through the service's routes: a request whose URL holds a webhook's token goes to the workflow it names, with its body and headers as files. A webhook may check its requests with a stored secret, and say what to answer. Off without `publicUrl`. |
| [api](services/api/README.md) | optional | Calls the outside APIs `agentx.json` names, for the agents each one lists, and each agent's own, whose secret a person submitted, and adds each API's authentication. |
| [secrets](services/secrets/README.md) | optional | Takes the secrets an agent asks a person for, its own and those the project's services lack: a link, good once, to a page that shows the secret's use and keeps the value with it. Off without `publicUrl`. |

- **Core, optional and the project's own.** The core services are always on, and start in the order above. Optional services ship with agentx too, and start after them, each when `agentx.json` lists it under `services` ([D68](#d68)). The project's own start last, each when `agentx.json` lists it, so they stop first. A name that neither agentx nor `agent-x/services/` has is logged and skipped.
- **Config.** A service's config is `services.<name>` in `agentx.json`, `{}` when there is none; the service checks it. `publicUrl` in `agentx.json`, such as `https://agents.example.com`, is where the API server is reached from outside, for a service that registers a webhook. `AGENTX_PUBLIC_URL` in the coordinator's environment wins over it for one run, an empty one meaning none, as `agentx dev` sets it for its tunnel ([D109](#d109)).
- **Secrets.** A service names the environment variables it needs in `secrets`; a name that ends with `*`, such as `TELEGRAM_BOT_TOKEN_*`, takes every variable that starts with it, one per agent, named by `agentVariable` (`TELEGRAM_BOT_TOKEN_MY_AGENT` for `my-agent`). A name that ends with `?`, such as Composio's `COMPOSIO_BASE_URL?`, is optional: given when it is set, never asked for ([D110](#d110)). The values come from three places, the first that has one: the coordinator's environment, `agent-x/.env`, which only the coordinator reads, and the project's secrets in the [secret store](services/secrets/README.md#the-store), which a person submitted ([D121](services/secrets/README.md#d121)); each agent reads its own `.env`. `secretsNeeded()` lists the secrets that are not optional of the services that would start, without those a person submitted, for `agentx dev` and `agentx server` to ask for. A secret set in the coordinator's environment does not reach the agents' processes: the [AgentManager](#an-agents-process) leaves it out.
- **A service that fails to start** is off and says why; the agents and the other services start all the same. An agent's call to one of its agent routes answers 503 with that reason, and, when the service lacks a secret that agent may ask a person for and the secrets service is on, with the call that asks for it; the list of an agent's routes shows such a route as off. An agent route of an optional service that `agentx.json` does not turn on answers 503 with how a person turns it on. It stays off until `agentx serve` starts again, or until a person submits a secret it declares: then the coordinator stops every service that declares the secret, starts it again with it, and serves the routes of the services that are on.
- **Polling.** `every` never starts a run while the last one goes on, and logs a failure, so no service can end the coordinator.

### The project's own services

A project's developer writes a service in `agent-x/services/<name>/index.ts` ([D75](#d75)), and lists it in `agentx.json` under `services` to turn it on; [write a service](../../user_guides/write_a_service.md) shows how. At start, the coordinator (`project-services.ts`):

1. Finds each folder of `agent-x/services/` with an `index.ts`. One with the name of agentx's own services, or a name that is not letters, digits and dashes, is refused, and one that `agentx.json` does not list is not run; each says so in the log.
2. Imports the listed ones into its own process. Node strips their types ([D74](../agent-runtime/functions/README.md#d74)); `agent-x/package.json` gives their npm packages.
3. Makes each one with its default export, a class, and checks its shape: `secrets` a list of names, each route with a method, path, summary and `handle`, and the hooks functions. A file that fails to import, a default export that is not a class, a constructor that throws, or a wrong shape leaves that service off, with a log line, as an `onStart` that throws does.

From there it runs as agentx's own do. The types come with the `@cognisphere-sh/agentx` package: `ServiceDefinition`, `ServiceContext`, `Route`, `ApiRequest`, `AgentRequest` and `ApiResponse`. A change takes effect when `agentx serve` starts again.

## The API server

The coordinator owns the one API server (`api-server.ts`); a service has no server of its own. `node:http`, on `--host` (default `127.0.0.1`) and `--port` (default 3100). Plain HTTP: TLS comes from a reverse proxy.

Every route, the coordinator's and each service's, is a `Route` ([D69](#d69)):

```ts
{ method: "POST", path: "agents/:agent/stop", access: "private", summary: "Stops an agent once its running work is done.", handle: ({ params, query, headers, body }) => ({ status: 202, body: … }) }
```

A segment that starts with `:` is a parameter. The handler gets the path's parameters, the query (`URLSearchParams`), the headers, the body, up to 1 MB (413 over it), and on an agent route the calling agent. It answers a status and a body, sent as JSON, or, with `type`, as the text it is with that content type, such as a page, and `cache-control: no-store`. `jsonBody(body)` gives the JSON object a body holds, or undefined; a throw answers 500, and the log names the route by its pattern, never by its URL, which may hold a webhook's token. A path no route has is 404, and one with another method 405.

**Who may call** ([D70](#d70)):

- **`private`**, the default: the project's own systems, such as the web app's server, with `Authorization: Bearer <AGENTX_API_TOKEN>`. Without it, or with another, 401. The token comes from the coordinator's environment or `agent-x/.env`; when it is not set, private routes answer 503, and `agentx serve` says so.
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
- Until sandboxes, an agent can read another agent's `coordinator.json`, and `agent-x/.env`, as it reads any file of its OS user.
- An agent that crashes after runs of more than 10 minutes is restarted for ever; `/agents` shows its restarts.
- One project on one machine: each agent's queue is a file on a local disk.
- The project's own services run in the coordinator's process. `secrets` limits what the context gives one, not what it can read: the whole environment and every file. An error it throws outside its hooks, routes and `every`, such as in a timer of its own, ends `agentx serve` and every agent with it. Until sandboxes, an agent can write `agent-x/services/`, and its code would run in the coordinator at the next start.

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

- **Decision.** `agent-x/agentx.json` holds, under `agents`, each agent's `description` and `canSendTo`. `init-agent` adds an entry. The coordinator runs the agents it lists. What one agent needs to run stays in its `.pi/settings.json`.
- **Why.** Who the agents are, what each does and who may reach whom are facts about the project, read by the coordinator and by every agent's prompt.
- **Consequence.** A folder in `agents/` that the file does not list is not run.

<a id="d66"></a>
### D66. Everything the coordinator does besides running the agents is a service, in its process

- **Decision.** The relay, the scheduler and every later part of the coordinator have one shape, `ServiceDefinition`, with `secrets`, `onStart`, `routes` and `onStop`; agentx's own extend the class `Service`. Core services are always on; optional ones and the project's own are turned on in `agentx.json`. They run in the coordinator's process. One whose `onStart` throws is off, and nothing else is.
- **Why.** Webhooks, Composio's triggers, Telegram and polling each need start-up work, polling, routes and a clean stop. One contract wires each in the same way, instead of by hand in the coordinator. Services are agentx's or the project developer's code, so they are trusted as the coordinator is, and mostly wait on files and the network.
- **Rejected.** A process per service: it would isolate a service's crashes and secrets, but needs requests forwarded to it, a way to deliver, and restarts like an agent's. A service that needs it can start its own child in `onStart`.
- **Consequence.** Running the agents stays the coordinator's own, not a service: every service waits for it at stop, and the agents will run apart from the coordinator, in sandboxes.

<a id="d67"></a>
### D67. A service polls with `context.every`

- **Decision.** A service asks the coordinator to run its work every so many milliseconds. A run never overlaps the last one, a failure is logged, and when the service stops its runs end and the one in progress is awaited.
- **Why.** Each service keeps its own interval, as with a timer of its own, but the coordinator stops every one of them, and an unhandled rejection in a service's timer would end the coordinator and every agent with it.
- **Rejected.** A timer of the service's own; a `tick` the coordinator calls each second, which makes every service count its own interval.

<a id="d68"></a>
### D68. A service's config is in `agentx.json`, and its secrets in `agent-x/.env` or the secret store

- **Decision.** `services.<name>` in `agentx.json` is a service's config, and lists an optional service or one of the project's own to turn it on. A service names its secrets, or a prefix of them with `*` when they are one per agent, such as `TELEGRAM_BOT_TOKEN_*`, and gets only those, from the coordinator's environment, `agent-x/.env` or the project's secrets a person submitted ([D121](services/secrets/README.md#d121)). `publicUrl` in `agentx.json` is the project's address from outside.
- **Why.** The project has one config file, `agentx.json`, read once by `agentx serve` and checked in, and one secrets file a developer writes, `agent-x/.env`. Each agent reads only its own `.env` ([D43](../agent-runtime/agent/README.md#d43)), so the project's file keeps the coordinator's secrets out of what Pi, the routers and the workflows get, with no list of names to leave out.
- **Rejected.** A config file of the services' own, `services.json`; `--public-url` on `agentx serve`, which every deployment would have to pass.
- **Consequence.** A secret the host sets in the coordinator's environment is inherited by the agents' processes. Sandboxes, which start agents apart from it, end that.

<a id="d69"></a>
### D69. The coordinator and every service declare their API as routes

- **Decision.** The coordinator's own routes and each service's are `Route`s: a method, a path with parameters, an access, a summary and a handler. A service's are served under `/services/<name>/`, while it is on. `GET /routes` lists them all.
- **Why.** The contract is in one place, which the server matches, guards and lists, so the web app can find what each service offers. Under `/services/<name>/`, two services never claim one path.
- **Rejected.** One `onRequest` per service that routes its requests itself: every service would parse paths and check the token, and nothing could list the API.

<a id="d70"></a>
### D70. Private routes need the API token; a public route checks its caller itself; people sign in to the web app

- **Decision.** A route is `private` unless it says `public` or `agent` ([D114](#d114)). A private route needs `Authorization: Bearer` with `AGENTX_API_TOKEN`, compared in constant time. A public route is open: `/health`, and webhooks, whose handlers check the signature or token of the service that calls them. The coordinator never signs people in: the web app does, and calls it with the token.
- **Why.** Three kinds of caller need three kinds of proof: the project's own systems hold a shared secret; an external service proves itself as that service does, such as Composio's signature; people already sign in to the web app, and a second sign-in would be a second auth system to keep in step. Private by default means nothing is open by mistake.
- **Rejected.** Binding the server to localhost instead of a token, which fails once the web app runs on another machine; the coordinator checking people's sessions.
- **Consequence.** The web app's server holds the token, never the browser. A reverse proxy should forward only webhook paths from the internet.

<a id="d75"></a>
### D75. A project's developer writes services of its own in `agent-x/services/`, on the same contract, in the coordinator's process

- **Problem.** A project needs webhooks and pollers that agentx does not ship, such as Stripe's or GitHub's, without changing agentx.
- **Decision.** Each folder of `agent-x/services/` with an `index.ts` is a service of the project, named after its folder. Its default export is a class with the shape of `ServiceDefinition`, typed with `import type` from `@cognisphere-sh/agentx` and checked by its shape. It runs when `agentx.json` lists it under `services`, after agentx's own, in the coordinator's process. A name of one of agentx's services is refused.
- **Why.** The same contract as agentx's services gives a project's service everything they have: config, its secrets, routes, `deliver` and `every`. Listing it keeps a checked-in service off in a deployment that does not want it, as optional services are. Types only, and a check of the shape, need no runtime export from the package and work with any copy of agentx's code.
- **Rejected.** A process per project service: it isolates crashes, but every route, `deliver` and `every` would cross a channel, and the developer's code runs as the same OS user all the same. A base class exported at runtime to extend: a package entry for defaults of a few lines. On whenever its folder exists: no way to turn one off in a deployment but deleting it.
- **Consequence.** A project's service is trusted as the coordinator is; [known limits](#known-limits).

<a id="d109"></a>
### D109. `AGENTX_PUBLIC_URL` gives one run its own public address

- **Problem.** `publicUrl` in `agentx.json` is checked in, and is the server's address; a run on a laptop is reached through a tunnel with another, which the coordinator's services must use for the URLs they give out, such as a webhook's or a secret's link.
- **Decision.** `publicUrl()` in `project-config.ts` returns `AGENTX_PUBLIC_URL` when the environment sets it, an empty one meaning none, else `publicUrl` from `agentx.json`. The coordinator reads it there, and every process of the agents can. `agentx dev` sets it in its own process, so the agents' processes inherit it.
- **Why.** An environment variable reaches every process of the run, and changes no checked-in file. A run without a tunnel has no address rather than the server's, so it never points a bot or a webhook at the server.
- **Rejected.** Writing the tunnel's address into `agentx.json`, which would change a checked-in file on every laptop. An address held in the coordinator alone, which an agent's processes would not see.

<a id="d110"></a>
### D110. A service marks an optional secret with `?`

- **Problem.** `secrets` lists what a service may read, which holds overrides too, such as `COMPOSIO_BASE_URL`, and secrets without which only a part of it is off, such as Composio's `COMPOSIO_WEBHOOK_SECRET`; asking a person for those would ask in every project.
- **Decision.** A secret whose name ends with `?` is optional: the service gets it when it is set, and `secretsNeeded()` leaves it out.
- **Why.** The service that reads a secret is the one that knows whether it needs it, and one character beside the name, as `*` is, keeps the list one list.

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
