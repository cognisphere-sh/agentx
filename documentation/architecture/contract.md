# The contract

What the coordinator and an agent agree on. Read this before either runtime: each of them is built against it, and neither knows the other's code.

The code is `src/contract/`. Both runtimes import it, and it imports neither. The two runtimes import nothing of each other; a test fails when one does.

## Design

- **Files and calls, nothing else.** The coordinator talks to an agent through files in the agent's storage. The agent talks back through one file and through HTTP calls. So an agent runs the same as a process on the coordinator's machine or in a sandbox whose storage is a mount.
- **The agreement, not the work.** The contract holds what both sides must agree on: the files' names and shapes, the time limits, and the rules both sides check, such as what a thread id is. A function is in it only when both sides call it. Each side writes or reads a file in its own code.
- **The agent reads no project config and holds no secret.** What it needs from `agentx.json`, the coordinator writes into `agent.json`. What needs a credential, the agent asks a service of the coordinator to do.
- **Only starting and killing differ.** They cannot be files. They are the coordinator's `AgentHost` (`src/coordinator-runtime/agent-host.ts`): `start(root, onExit)`, which returns a `kill()`. The one host today runs the agent as a process; a sandbox will be another host, and nothing else changes.

## What crosses

| Direction | Carrier | Says | Code |
|---|---|---|---|
| Coordinator to agent | `storage/agent.json` | What the agent is given, once, before it starts | `agent-config.ts` |
| Coordinator to agent | `storage/workspace/inbox/` | Events | `event-and-inbox.ts` |
| Coordinator to agent | `storage/control.json` | What to do, and that the coordinator is alive | `control-and-heartbeat.ts` |
| Agent to coordinator | `storage/heartbeat` | That the agent's process is alive | `control-and-heartbeat.ts` |
| Agent to coordinator | HTTP, with the agent's token | Calls to the coordinator's services | none: [a call](#a-call-to-the-coordinator) is a few fixed strings |

A file per carrier, each named for what it holds. `agent-config.ts` also says where an agent's storage is: `storage/` in its directory.

**What else passes between them**, outside the contract's code:

| Direction | Carrier | Says |
|---|---|---|
| Coordinator to agent | the host (`agent-host.ts`) | Start the agent, and kill it hard. Drain and stop go through `control.json` |
| Agent to coordinator | the host | That the agent's process ended, and how |
| Agent to coordinator | the host | The agent's output, a line at a time, which goes into the coordinator's log |
| Agent to coordinator | the agent's `.pi/knowledge/`, read by the coordinator | Its schedules, its webhooks, and the names in its list of workflows, which the coordinator looks up to refuse an event for a workflow the agent lacks. Outside `storage/`, so a sandbox's host needs the agent's directory too |
| CLI to agent | `agentx/.pi/` and the project's `node_modules/` | The project's model login, and the pinned commands. A sandbox mounts them |

Each service's own routes, and what they take and answer, such as the body of the relay's `send`, are the service's: it says them in its route summaries, which an agent gets from `GET /agent/routes`.

## How information moves

Four lifecycles cross the two runtimes. Each step names who acts and through which carrier above.

### The coordinator

It is the one always-running process of a project, started by `agentx serve`, `agentx dev` or `agentx server start` ([CLI](cli.md#running-a-project)).

1. **Start.** It reads `agentx.json` and `agentx/.env`, sets the project's time zone on itself, and finds the agents that are listed and have a folder.
2. It starts its services one at a time. One that fails to start is off alone; the rest go on.
3. It opens its API server on `127.0.0.1:3100`.
4. It writes each agent's `agent.json`, then starts each agent.
5. **Stop.** On a SIGTERM it tells every agent to drain, and on a SIGINT to stop now. When the agents have ended it stops its services, the last started first, and closes the API server.

Nothing in agentx restarts the coordinator. On a server, systemd starts it at boot and after a crash.

### An agent

```mermaid
stateDiagram-v2
  [*] --> starting: the coordinator writes control.json (run) and starts it
  starting --> running: its first heartbeat
  running --> restarting: its process ended by itself, or had no heartbeat for a minute and was killed
  starting --> restarting: the same
  restarting --> starting: after 1 s, doubled each time, up to a minute
  restarting --> failed: 5 restarts with no 10-minute run between
  running --> stopping: control.json says drain or stop
  stopping --> stopped: its process ended
  stopped --> starting: started again
  failed --> starting: started again
```

1. **Start.** The coordinator writes `control.json` with `run` and asks its host to start the agent. The agent's process reads `agent.json`, sets its variables, and runs its three loops: the router loop, the Pi runner and the workflow runner ([the agent's process](agent-runtime/runtime.md#the-agents-process)).
2. **Alive.** The agent writes its `heartbeat` every 10 s, and the coordinator writes `control.json` every 5 s. Each side acts when the other goes quiet: the coordinator kills and restarts an agent with no heartbeat for a minute, and an agent stops when `control.json` is 30 s old.
3. **Stop.** The coordinator writes `drain` or `stop`. On `drain` the agent takes no new work, finishes what runs and exits. On `stop` it ends running work now. One that has not ended 10 s after `stop` is killed.
4. **Restart.** An agent whose process ends without being told to is started again by the coordinator. A person stops, starts or restarts one agent through the coordinator's API, `POST /agents/<name>/stop`, `/start` and `/restart`, with the API token.

### An event

```mermaid
sequenceDiagram
  participant S as a sender
  participant C as the coordinator
  participant I as the agent's inbox
  participant R as the router loop
  participant Q as the agent's queue
  participant H as a Pi session or a workflow run
  S->>C: an event (a call, a schedule, a webhook, a message)
  C->>C: checks it and makes its id from the receiver and its key
  C->>I: writes its folder, then its marker
  C-->>S: its id
  R->>I: reads the marker and the event
  R->>R: picks the thread, asking the agent's router when the event names none
  R->>Q: adds it as queued, and deletes the marker
  H->>Q: takes it: in_flight
  H->>Q: settles it: done, back to queued, or failed
```

1. **Sent.** Everything that sends goes through the coordinator: an agent calls the relay's `send` route, a schedule comes due, a Telegram message or a webhook arrives, a Composio trigger fires.
2. **Delivered.** The coordinator checks the event and writes it into the receiver's inbox, with its files. This works while the agent is down: the event waits.
3. **Routed.** The agent's router loop takes the inbox oldest first. An event with no thread gets one from the agent's router, else `main`. It goes on the queue as `queued`.
4. **Taken.** The holder of the thread takes it: a Pi session for a Pi thread, the workflow runner for `workflow.<name>`. An event on `pass` is `passed`, and nobody takes it.
5. **Settled.** `done` when the run completes. A Pi event whose run failed goes back to `queued`, three attempts at most, then `failed`. A workflow event gets one attempt.

The fields, the inbox and the queue's states are in [events](agent-runtime/events.md).

### A workflow run

1. An event reaches the thread `workflow.<name>`, as above.
2. The workflow runner takes the thread's lease and its oldest event, and runs the workflow's script in a child process, with a time limit.
3. The script acts outside itself only through `ctx.service`, which is a call to the coordinator: to send an event, run a Composio tool, or use another service. The host adds the workflow's name and its babysitter thread to each call.
4. The event becomes `done`, or `failed` with why.
5. A failure is reported: the runner sends an event to the workflow's babysitter thread, through the relay, which says why and names the run's log.

The list of workflows, the script's contract and the run are in [workflows](agent-runtime/workflows.md).

### A send from an agent

An agent never writes an inbox, its own included. To send, its model uses the `service` tool, or its workflow `ctx.service`, to call the relay's `send` route with the event and, for another agent, `to`. The coordinator knows the sender by its token, checks that the sender's `canSendTo` allows the receiver, and delivers the event as above, with the sending agent and thread as facts on it. The receiver answers by sending an event back to that thread.

## Storage

An agent's runtime state is `storage/` in its own directory. The coordinator keeps it in the project's central storage, `agentx/storage/<name>/`, and links the agent's `storage` to it (`src/coordinator-runtime/central-storage.ts`); in a sandbox it is a mount.

```
storage/
  agent.json          what the coordinator gave the agent at this start
  control.json        what the coordinator tells the agent to do, and when it last said so
  heartbeat           the time the agent's process last wrote it
  workspace/inbox/    the events delivered to the agent
  workspace/          the rest of the agent's working files: logs, browser/
  sessions/<thread>/  the thread's Pi sessions
  event_queue.db      the event queue
  memory/index.db     the index of its episodes
```

- `agentx init-agent` makes the folder and the link, and `agentx serve` makes them again when they are missing, as after a fresh clone.
- A `storage` that is a folder of its own is never moved or deleted, and its agent is not run: the coordinator would not see its heartbeat.

<a id="agentjson"></a>

## `agent.json`

The coordinator writes it before it starts the agent (`coordinator.ts`), readable by its owner alone. The agent's process reads it (`readAgentConfig`, `src/agent-runtime/utils/agent-config.ts`) and no other config.

| Key | Value |
|---|---|
| `url` | Where the agent reaches the coordinator |
| `token` | The agent's own token for it, new at each start |
| `canSendTo` | The agents it may send events to, each with its description, which its system prompt lists |
| `env` | The variables of its processes |
| `runner` | The limits of its process |

**`env`.** The agent's process sets these on itself when it starts, so every process it starts has them: Pi, its router, its workflows and the commands they run. The coordinator builds them (`src/coordinator-runtime/agent-env.ts`):

| Variable | Value | Why |
|---|---|---|
| the agent's own | `agents.<name>.env` in `agentx.json`, each a value or a `"$NAME"` | What its commands need, such as a bucket's name. No secret: the agent can read them |
| `PATH` | first `agentx/node_modules/.bin`, then agentx's own `node_modules/.bin`, then the coordinator's | `agentx` and `agent-browser` are the pinned ones |
| `PI_CODING_AGENT_DIR` | `agentx/.pi` | One login and one Pi state for all agents of the project |
| `AGENTX_AGENT` | the agent's name | The `agentx` command, which is for people, refuses inside an agent |
| `AGENT_BROWSER_…` | see [the browser](agent-runtime/runtime.md#browser) | `agent-browser` is the agent's own browser |

Nothing else of the coordinator's environment reaches an agent, except what a process needs to run: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `TZ`, `LANG`, `LC_*` and the proxy variables. So a variable an agent's commands need, such as a cloud profile, is listed in its `env`, and a model provider's key is saved with `agentx login --api-key`, not left in the shell.

**`runner`.** From `agents.<name>.runner` in `agentx.json`, since the limits depend on the agent's tools. `init-agent` writes both with their defaults. A value that is not a number above 0 is logged by the coordinator, and the default used.

| Setting | Default | Means |
|---|---|---|
| `maxThreads` | 4 | Pi threads that run at once |
| `stallSeconds` | 600 | A Pi process that writes nothing this long is stopped |

A change to `agentx.json` reaches a running agent when `agentx serve` starts again.

## `control.json` and `heartbeat`

| File | Written by | Holds | Read by |
|---|---|---|---|
| `control.json` | the coordinator (`agent-manager.ts`) | `{ "state", "at" }`: `run`, `drain` (finish the running work and stop) or `stop` (stop now), and the time | the agent, every second (`agent-process.ts`) |
| `heartbeat` | the agent's process, every 10 s (`agent-supervisor.ts`) | the time | the coordinator, every 5 s (`agent-manager.ts`) |

The time limits are in `control-and-heartbeat.ts`, so both sides' are in one place:

- The coordinator writes `control.json` before it starts the agent, every 5 s after, and at once when the state changes. It writes it beside and renames it, so the agent never reads half of it. One not written for 30 s means the coordinator is gone, and the agent stops as if told to.
- An agent is `starting` until its first heartbeat. With none for a minute, the coordinator kills it and starts it again.
- An agent told to stop that has not ended after 10 s is killed.

## An event and the inbox

`event-and-inbox.ts` holds what a sender gives, the rules both sides check it by, and the inbox's format: a folder per event with its `event.json`, and a marker per event that waits. The coordinator writes an inbox (`deliver-event.ts`) and the agent's router loop reads it (`event-router.ts`). The fields, the rules and the inbox are described in [events](agent-runtime/events.md).

## A call to the coordinator

An agent's process calls the coordinator over HTTP, at the `url` of its `agent.json`. The call has no code in the contract: each side spells these few strings itself.

- `Authorization: Bearer <token>`, the agent's own token, by which a route knows its caller.
- A JSON body, to `POST /services/<service>/<route>`. `GET /agent/routes` answers the routes the agent may call.
- The headers `agentx-thread` and `agentx-workflow` say who in the agent calls, so a route can answer that thread.
- The answer is JSON. A refusal has a status of 400 or more and the body `{ "error" }`.

The agent's side is `callService(agentRoot, service, route, body, caller)` (`src/agent-runtime/coordinator-call.ts`), which gives a call 120 s, throws the route's own error when it refuses, and says that `agentx serve` is not running when nothing answers. The model's `service` tool, a workflow's `ctx.service` and the workflow runner all call this way. Pi itself calls the Composio service's MCP route, with the token and the thread in the headers that the [Composio extension](agent-runtime/pi-package.md#composio) gives it.
