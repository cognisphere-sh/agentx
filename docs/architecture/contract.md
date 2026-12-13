# The contract

What the coordinator and an agent agree on. Read it before either runtime: each is built against it, and neither knows the other's code.

The code is `src/contract/`. Both runtimes import it, it imports neither, and they import nothing of each other. A test checks this.

## Design

- **Files and calls only.** The coordinator talks to an agent through files in the agent's storage. The agent answers through one file and through HTTP calls. So an agent runs the same as a local process or in a sandbox whose storage is a mount.
- **The agreement, not the work.** The contract holds the files' names and shapes, the time limits, and the rules both sides check, such as what a thread id is. Each side reads and writes the files in its own code.
- **No project config, no secret.** The agent never reads `agentx.json`: the coordinator writes what it needs into `agent.json`. Work that needs a credential is a call to one of the coordinator's services.
- **Only start and kill depend on the host.** They cannot be files, so they are the coordinator's `AgentHost` (`src/coordinator-runtime/agents/agent-host.ts`). Today's host runs a local process; a sandbox would be another host, and nothing else changes.

## What crosses

| Direction | Carrier | Says | Code in `src/contract/` |
|---|---|---|---|
| to the agent | `storage/agent.json` | What the agent gets, read at each start, and its `models` at each Pi process | `agent-config.ts`, which also says where storage is, and which model an agent runs on |
| to the agent | `storage/workspace/inbox/` | Events: their fields and rules, and [the inbox's format](agent-runtime/events.md#the-inbox) | `event-and-inbox.ts` |
| to the agent | `storage/control.json` | What to do, and that the coordinator is alive | `control-and-heartbeat.ts` |
| to the coordinator | `storage/heartbeat` | That the agent's process is alive | `control-and-heartbeat.ts` |
| to the coordinator | HTTP, with the agent's token | Calls to the services | none: [a few fixed strings](#a-call-to-the-coordinator) |
| both read | `.pi/knowledge/workflows/workflows.json` | The agent's [workflows](agent-runtime/workflows.md#the-list-of-workflows): the agent runs them, and the webhooks service reads how long one may run | `workflows.ts` |

Outside the contract's code:

| Direction | Carrier | Says |
|---|---|---|
| to the agent | the host | Start, and kill hard. Drain and stop go through `control.json` |
| to the coordinator | the host | That the process ended, and how. Its output, a line at a time, into the coordinator's log |
| both ways | the agent's directory | The coordinator reaches into it in four cases: whether `.pi/settings.json` is there, which makes a folder an agent; the scheduler reads `.pi/knowledge/schedules/schedules.json`; the webhooks service reads and writes `.pi/knowledge/webhooks/webhooks.json`, and reads `.pi/knowledge/workflows/workflows.json`; and a service reads a file the agent names in a call. It also makes the `storage` link there. All of it is outside `storage/`, so a sandbox host needs the agent's directory too |
| from the CLI to the agent | `agentx/.pi/` and the project's `node_modules/` | The model login and the pinned commands. A sandbox mounts them |

Each service owns its routes and what they take, such as the body of the relay's `send`.

## How information moves

### The coordinator

The project's one always-running process, started by `agentx serve`, `agentx dev` or `agentx server start` ([CLI](cli.md#running-a-project)).

1. **Start.** It reads `agentx.json` and `agentx/.env`, sets the project's time zone on itself, and takes the agents that `agentx.json` lists and that have a folder, but one named `web` ([storage](#storage)).
2. It opens its API on `127.0.0.1`, at [the agents' port](cli.md#ports) unless `agentx serve --port` says otherwise. A port that is taken stops it here.
3. It starts its services one at a time. One that fails to start is off; the rest go on.
4. It writes each agent's `agent.json`, then starts each agent.
5. **Stop.** On SIGTERM every agent drains; on SIGINT, also during a drain, every agent stops now. Once they have ended, it stops its services, last started first, closes the API, and exits 0.

Nothing in agentx restarts the coordinator. On a server, systemd starts it at boot and after a crash.

### An agent

```mermaid
stateDiagram-v2
  [*] --> starting: the coordinator writes control.json (run) and starts it
  starting --> running: its first heartbeat
  running --> restarting: its process ended by itself, or had no heartbeat for a minute and was killed
  starting --> restarting: the same
  restarting --> starting: after 1 s, doubled each time, up to a minute
  running --> stopping: control.json says drain or stop
  stopping --> stopped: its process ended
```

1. **Start.** The coordinator writes `control.json` with `run` and has its host start the agent. The agent's process reads `agent.json`, sets its variables and runs its three loops ([the agent's process](agent-runtime/runtime.md#the-agents-process)).
2. **Alive.** Each side writes its file on a timer, and acts when the other's goes stale ([below](#controljson-and-heartbeat)).
3. **Stop.** The coordinator writes `drain`: the agent takes no new work, finishes what runs and exits. Or `stop`: it ends running work now, and is killed if still running 10 s later.
4. **Restart.** An agent whose process ends unasked is started again, however often; a run of 10 minutes sets the wait back to 1 s. A stopped agent starts again when `agentx serve` does ([agents](coordinator-runtime/agents.md)).

### An event

1. **Sent.** Every event goes through the coordinator: an agent's call to the relay's `send`, a schedule that comes due, a Telegram message, a webhook, a Composio trigger.
2. **Delivered.** The coordinator checks it and writes it, with its files, into the receiver's inbox. An agent that is down gets it when it starts.
3. **Routed.** The agent's router loop reads the inbox, oldest first. An event with no thread gets one from the agent's router, else `main`. It goes on the queue as `queued`.
4. **Taken.** The thread's holder takes it (`in_flight`): a Pi session for a Pi thread, the workflow runner for `workflow.<name>`. An event on `pass` is `passed`, and nothing runs it.
5. **Settled.** `done` when the run completes. A failed Pi run puts its events back to `queued`, three attempts at most, then `failed`. A workflow event gets one attempt.

The fields, the inbox and the queue are in [events](agent-runtime/events.md).

### A workflow run

1. An event reaches the thread `workflow.<name>`.
2. The workflow runner takes the thread and its oldest event, and runs the workflow's script in a child process, with a time limit.
3. The script reaches outside only through `ctx.service`, a call to the coordinator. The call comes from the workflow's babysitter thread and names the workflow.
4. The event becomes `done`, or `failed` with why. On a failure the runner sends the babysitter thread an event, through the relay, with why and the run's log.

The script and the run are in [workflows](agent-runtime/workflows.md).

### A send from an agent

An agent never writes an inbox, its own included. Its model's `service` tool, or a workflow's `ctx.service`, calls the relay's `send` with the event, and `to` for another agent. The coordinator knows the sender by its token, and refuses a receiver that is not in the sender's `canSendTo`; an agent may always send to itself. It delivers the event as above, with facts that name the sender: `agentX-FromAgent`, `agentX-FromThread`, and `agentX-FromWorkflow` from a workflow. The receiver answers by sending an event back to that thread.

## Storage

An agent's runtime state is `storage/` in its directory. It is a link to the project's central storage, `agentx/storage/<name>/`, which the coordinator reads (`src/coordinator-runtime/agents/central-storage.ts`); in a sandbox it is a mount. `agentx/storage/web/` is the [web app](web-app.md)'s, not an agent's, so no agent is named `web`, in any case: a Mac's file system takes `Web` for `web`.

```
storage/
  agent.json            what the coordinator gave the agent when agentx serve started, and the project's models since
  control.json          what the coordinator tells it to do, and when
  heartbeat             when the agent's process last wrote it
  event_queue.db        the event queue
  sessions/<thread>/    the thread's Pi sessions
  memory/index.db       the index of its episodes, and its thread list
  schedule-state.json   the scheduler's record of what fired
  workspace/inbox/      the events delivered to it
  workspace/            its other working files, and the harness's: workflow-logs/, webhook-logs/, browser/
```

- `agentx init-agent` makes the folder and the link; `agentx serve` makes them again when they are missing, as after a fresh clone, and the link again when it leads nowhere.
- A `storage/` that is a folder of its own, not the link, is never moved or deleted, and its agent is not run: the coordinator would not see its heartbeat.

<a id="agentjson"></a>

## `agent.json`

The coordinator writes it before it starts the agent, and again when the project's models change (`src/coordinator-runtime/agents/agent-config.ts`), readable by its owner only, beside and renamed into place, so a read never sees half of it. The agent's process reads it (`src/agent-runtime/utils/agent-config.ts`) and no other config.

| Key | Value |
|---|---|
| `url` | Where the agent reaches the coordinator |
| `token` | The agent's own token, new at each start of `agentx serve` |
| `canSendTo` | The agents it may send events to, each with its description, which its system prompt lists. From `agents.<name>.canSendTo` in `agentx.json`; every other agent when that is unset |
| `env` | The variables of its processes |
| `promptVars` | Values for its system prompt, after its notes, by name, each as text ([values](agent-runtime/pi-package.md#system-prompt)). From `agents.<name>.promptVars` in `agentx.json`, each a string, a number or a `"$NAME"`, which is left out when it is empty, as a `"$NAME"` with no value is. `"$AGENTX_PUBLIC_URL"` there, and in `env`, is the project's [`publicUrl`](coordinator-runtime/runtime.md#agentxjson) as the coordinator has it, the tunnel's under `agentx dev`, also when `publicUrl` is a URL itself. A name that is not letters, digits and `_`, starting with no digit, or a value of another type or a number that is not finite, is logged and left out. `init-agent` writes `{ "webAppUrl": "$AGENTX_PUBLIC_URL", "developerChat": "$TELEGRAM_DEVELOPER_CHAT_ID" }`: the web app's address, which the preamble names, and [the developer's chat](agent-runtime/pi-package.md#system-prompt) |
| `runner` | The limits of its process |
| `models` | The project's models, `{ "enabled": [...], "default" }`, each `<provider>/<id>`, from [`models`](coordinator-runtime/runtime.md#agentxjson) in `agentx.json`; left out when the project sets none |

**`env`.** The agent's process sets these on itself, so every process it starts has them: Pi, its router, its workflows and their commands. The coordinator builds them (`src/coordinator-runtime/agents/agent-config.ts`); agentx's win over the agent's own.

| Variable | Value | Why |
|---|---|---|
| the agent's own | `agents.<name>.env` in `agentx.json`, each a value or a `"$NAME"` | What its commands need, such as a bucket's name. No secret: the agent can read them |
| `PATH` | `agentx/node_modules/.bin`, then agentx's own `node_modules/.bin`, then the coordinator's `PATH` | So `agentx` and `agent-browser` are the pinned ones |
| `PI_CODING_AGENT_DIR` | `agentx/.pi` | One login and one Pi state for all agents of the project |
| `AGENTX_AGENT` | the agent's name | The `agentx` command, which is for people, refuses inside an agent |
| `AGENTX_PROXY` | `<url>/services/proxy/call` | Where a command, such as `curl`, calls an outside API through the [proxy](coordinator-runtime/services/proxy.md#call-an-api) |
| `AGENTX_TOKEN` | the agent's `token` | What such a call sends as `Authorization: Bearer`, as `callService` does |
| `AGENT_BROWSER_…` | see [the browser](agent-runtime/runtime.md#browser) | `agent-browser` is the agent's own browser |

Nothing else of the coordinator's environment reaches an agent, except what any process needs, which its host gives it: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `TZ`, `LANG`, `LC_*` and the proxy variables. So list what an agent's commands need, such as a cloud profile, in its `env`, and save a model provider's key with `agentx login --api-key`.

**`runner`.** From `agents.<name>.runner` in `agentx.json`, which `init-agent` writes with the defaults. A value that is not a number above 0 is logged, and the default used.

| Setting | Default | Means |
|---|---|---|
| `maxThreads` | 4 | Pi threads that run at once |
| `stallSeconds` | 600 | A Pi process that writes nothing this long is stopped |

**`models`.** Which model a Pi process runs on (`modelToRun` in `src/contract/agent-config.ts`): the agent's own, `defaultProvider/defaultModel` as Pi takes them (`ownModel` in `src/agent-runtime/pi/pi-runner.ts`: its `.pi/settings.json` over `agentx/.pi/settings.json`, key by key), when the project enables it, else the project's default. Without `models`, the agent's own, as Pi picks it. The runner reads `models` again at each Pi process it starts, so a change from Settings reaches a running agent at its next session, without a restart ([the Pi runner](agent-runtime/pi.md#how-pi-is-started)).

A change to `agentx.json` reaches a running agent when `agentx serve` starts again, but `models`, which the coordinator gives it as it changes.

## `control.json` and `heartbeat`

| File | Holds | Written | Read |
|---|---|---|---|
| `control.json` | `{ "state", "at" }`: `run`, `drain` (finish the running work and stop) or `stop` (stop now), and the time | by the coordinator (`agent-manager.ts`) before it starts the agent, every 5 s, and at once on a change | by the agent every second (`agent-process.ts`) |
| `heartbeat` | the time | by the agent's process every 10 s (`agent-supervisor.ts`) | by the coordinator every 5 s (`agent-manager.ts`) |

The limits are in `control-and-heartbeat.ts`, so both sides use the same:

- `control.json` is written beside and renamed, so it is never read half written. One older than 30 s, or missing, means the coordinator is gone, and the agent stops as if told `stop`.
- An agent is `starting` until its first heartbeat. With none for a minute, the coordinator kills it, also while it drains, and starts it again unless it was told to stop.
- The heartbeat is written beside and renamed too, so the coordinator never reads an empty one.

## A call to the coordinator

An agent calls the coordinator over HTTP, at the `url` of its `agent.json`. Each side spells these few strings itself:

- `Authorization: Bearer <token>`, the agent's own token, by which a route knows its caller.
- `POST /services/<service>/<route>` with a JSON body. `GET /agent/routes` lists the routes the agent may call. The [proxy](coordinator-runtime/services/proxy.md#call-an-api)'s calls are the one other shape: any method at `/services/proxy/call/<api>/<path>`, with the outside API's own body and answer.
- The headers `agentx-thread` and `agentx-workflow` say who in the agent calls, so a route can answer that thread.
- The answer is JSON. A refusal has a status of 400 or more and the body `{ "error" }`.
- A file the call names, such as one to send with an event, must be inside the agent's directory or storage (`src/coordinator-runtime/services/shared/agent-file.ts`).

The agent's side is `callService` (`src/agent-runtime/coordinator-call.ts`). It gives a call 120 s, throws the route's error on a refusal, and says that `agentx serve` is not running when nothing answers. The model's `service` tool, a workflow's `ctx.service` and the workflow runner all call this way. `callProxy`, beside it, calls through the proxy and answers as `fetch` does; a workflow's `ctx.proxy` calls with it, and the model with `curl`.
