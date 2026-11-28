# Agent runtime

The code that runs one agent, in `src/agent-runtime/`. The coordinator starts one process per agent; that process routes the agent's events and runs its Pi threads and workflows, with nobody watching.

This file covers what every part of the runtime shares: the contract with the coordinator, the agent's process, its storage, its browser, and the small helpers. Each module below gets a file of its own in this folder, named after it; until it is moved, its link goes to the old docs.

| Module | Code | Covers |
|---|---|---|
| [agent](../../../docs/architecture/agent-runtime/agent/README.md) | `templates/agent/` | The agent directory: its settings and its knowledge |
| [events](events.md) | `events/` | The inbox, the queue and the router loop |
| [workflows](workflows.md) | `workflows/` | Events handled by a script |
| [pi](../../../docs/architecture/agent-runtime/pi/README.md) | `pi/` | Starting Pi, and the Pi runner |
| [pi-package](../../../docs/architecture/agent-runtime/pi/pi-package/README.md) | `pi/pi-package/` | What Pi loads into every agent: the prompt, extensions and skills |

## Design

- **The agent reads no project config.** `agentx.json` and `agentx/.env` are the coordinator's. Everything an agent's process needs from them, the coordinator writes into `storage/agent.json` before it starts the agent: its variables and its limits included. The process reads no other config.
- **Files and calls, nothing else, between the coordinator and an agent.** So an agent runs the same as a process on the coordinator's machine or in a sandbox: only what starts and kills it differs ([the contract](#the-contract-with-the-coordinator)).
- **One way to restart.** A loop that crashes ends the agent's process, and the coordinator starts it again.
- **The agent holds no secret.** It calls the coordinator's services, which add the credentials.
- **State is apart from the definition.** What is checked in is the agent's directory. What changes while it runs is in its storage, which is gitignored.
- **One time zone.** Every process runs in the project's, so no code passes a zone around.
- **Tools as they are.** Pi and the browser are the pinned ones, set up through their own settings and variables, with no code of agentx's around them.

## The contract with the coordinator

| Direction | Carrier | Says |
|---|---|---|
| Coordinator to agent | `storage/agent.json` | What the agent is given, once, before it starts ([below](#agentjson)) |
| Coordinator to agent | `storage/workspace/inbox/` | Events ([events](events.md#the-inbox)) |
| Coordinator to agent | `storage/control.json` | What to do: `run`, `drain` (finish the running work and stop) or `stop` (stop now); and that the coordinator is alive |
| Agent to coordinator | `storage/heartbeat` | That the agent's process is alive |
| Agent to coordinator | HTTP, with the agent's token | Calls to the coordinator's services ([below](#calling-the-coordinators-services)) |

Everything is a file in the agent's storage or a call out, so it holds whether the storage is a folder or a sandbox's mount. What cannot be a file is starting the agent and ending it hard. That is the coordinator's `AgentHost` (`src/coordinator-runtime/agent-host.ts`): `start(root, onExit)`, which returns a `kill()`. The one host today runs the agent as a process on the coordinator's machine; a sandbox will be another host, and nothing else changes.

- **`control.json`** is `{ "state", "at" }`. The coordinator writes it before it starts the agent and every 5 s after, and at once when the state changes. The agent reads it every second. One not written for 30 s means the coordinator is gone, and the agent stops as if told to.
- **`heartbeat`** holds the time. The agent's process writes it every 10 s. An agent is `starting` until its first one; with none for a minute the coordinator kills it and starts it again.
- An agent told to stop that has not ended after 10 s is killed.

## The agent's process

`supervisor/agent-process.ts` is what a host runs, in the agent's directory. It sets the variables of `agent.json` on itself, then runs the `AgentSupervisor` (`supervisor/agent-supervisor.ts`), which runs three loops side by side until it is told to stop:

| Loop | Does |
|---|---|
| `EventRouter` | Moves the inbox into the queue, asking the agent's router for a thread ([events](events.md#routing)) |
| `PiRunner` | Runs a Pi process for each thread with events, `maxThreads` at a time |
| `WorkflowRunner` | Runs each workflow event in a child process |

- **Drain.** No loop takes new work, running work finishes, and the process exits 0.
- **Stop.** Running work ends now: a Pi run is cut off and its events wait for the next start; a workflow run in progress fails.
- **A crash.** A loop that throws ends the process with why. The coordinator starts it again, after 1 s, doubled each time up to a minute, and marks the agent `failed` after 5 restarts with no 10-minute run between them.

The process's limits are `runner` in [`agent.json`](#agentjson).

## What the coordinator gives an agent

<a id="agentjson"></a>

Everything is in `storage/agent.json`. The coordinator writes it before it starts the agent and deletes it when it has stopped. Only the agent's own processes read it (`agentConfig` in `coordinator-call.ts`).

| Key | Value |
|---|---|
| `url` | Where the agent reaches the coordinator on this host |
| `token` | The agent's own token for it, new at each start |
| `canSendTo` | The agents it may send events to, each with its description, which its system prompt lists |
| `env` | The variables of its processes |
| `runner` | The limits of its process |

**`env`.** The agent's process sets these on itself when it starts (`supervisor/agent-process.ts`), so every process it starts has them: Pi, its router, its workflows and the commands they run. The coordinator builds them (`agentEnv` in `src/coordinator-runtime/agent-env.ts`):

| Variable | Value | Why |
|---|---|---|
| the agent's own | `agents.<name>.env` in `agentx.json`, each a value or a `"$NAME"` | What its commands need, such as a bucket's name. No secret: the agent can read them |
| `PATH` | first `agentx/node_modules/.bin`, then agentx's own `node_modules/.bin`, then the coordinator's | `agentx` and `agent-browser` are the pinned ones |
| `PI_CODING_AGENT_DIR` | `agentx/.pi` | One login and one Pi state for all agents of the project |
| `AGENTX_AGENT` | the agent's name | The `agentx` command, which is for people, refuses inside an agent |
| `AGENT_BROWSER_…` | see [Browser](#browser) | `agent-browser` is the agent's own browser |

**Nothing else of the coordinator's environment** reaches an agent, except what a process needs to run: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `TZ`, `LANG`, `LC_*` and the proxy variables. So a variable an agent's commands need, such as a cloud profile, is listed in its `env`, and a model provider's key is saved with `agentx login --api-key`, not left in the shell.

**`runner`.** From `agents.<name>.runner` in `agentx.json`, since the limits depend on the agent's tools. `init-agent` writes both with their defaults. A value that is not a number above 0 is logged by the coordinator, and the default used.

| Setting | Default | Means |
|---|---|---|
| `maxThreads` | 4 | Pi threads that run at once |
| `stallSeconds` | 600 | A Pi process that writes nothing this long is stopped |

A change to `agentx.json` reaches a running agent when `agentx serve` starts again.

## Calling the coordinator's services

`callService(agentRoot, service, route, body, caller)` (`coordinator-call.ts`) POSTs to `/services/<service>/<route>` with the token of `agent.json`, and resolves to the route's JSON answer. It gives a call 120 s. It throws the route's own error when the route refuses, and says that `agentx serve` is not running when the file is missing or nothing answers.

`caller` names the thread the call comes from, and the workflow when one calls, so a route can answer that thread. The model's `service` tool, a workflow's `ctx.service`, the Composio extension and the workflow runner all call this way.

## Storage

An agent's runtime state is in `agentx/storage/<name>/`, and the agent reaches it as `storage/` in its own directory, a relative link (`storage.ts`). Everything inside the agent says `storage/`; the coordinator uses the central folder.

```
storage/
  agent.json          what the coordinator gave the agent at this start, its variables included
  sessions/<thread>/  the thread's Pi sessions
  event_queue.db      the event queue
  memory/index.db     the index of its episodes
  control.json        what the coordinator tells the agent to do, and when it last said so
  heartbeat           the time the agent's process last wrote it
  workspace/          the agent's working files: inbox/, logs, browser/
```

- `agentx init-agent` makes the folder and the link, and `agentx serve` makes them again when they are missing, as after a fresh clone.
- A `storage` that is a folder of its own is never moved or deleted, and its agent is not run: the coordinator would not see its heartbeat.

## Time

The project has one time zone, `timezone` in `agentx.json`; `null` means the machine's. The coordinator sets `TZ` to it for itself at its start, and every process it starts inherits it: the agent's process, Pi, the commands its bash runs, its routers and its workflows. A zone Node does not know is logged, and the machine's is used.

So every time an agent sees is in that zone: the times on its events, its episodes, its schedules' cron patterns, Composio's times, `date` in its bash and `new Date()` in a workflow. `dayDateTime` (`utils/time.ts`) writes a time as the agent reads it: `Wednesday 2026-11-11 21:59:54 GMT+5:30`.

## Browser

An agent's browser is the [agent-browser](https://agent-browser.dev) that agentx pins, which drives a real Chrome, so sign-in pages work. The agent runs `agent-browser` in its bash, which the browser skill teaches it. It uses the browser only for a task that Composio, a command line tool or another tool cannot do, or when a person asks for one.

agentx has no code around it. These variables of [`agent.json`](#agentjson) set it up:

| Variable | Value | Why |
|---|---|---|
| `AGENT_BROWSER_PROFILE` | `storage/workspace/browser/profile` | The agent's one Chrome profile, which keeps what sites store, such as a sign-in |
| `AGENT_BROWSER_SESSION` | `default` | One Chrome on the profile, for every thread |
| `AGENT_BROWSER_NAMESPACE` | `agentx-` and 12 hex digits of a hash of the agent's directory | Its sockets go to `~/.agent-browser/namespaces/<namespace>/`, one per agent, so two agents never share a browser |
| `AGENT_BROWSER_DOWNLOAD_PATH` | `storage/workspace/browser/downloads` | Downloads stay in the agent's storage |
| `AGENT_BROWSER_SCREENSHOT_DIR` | `storage/workspace/browser/screenshots` | So do screenshots |

- **Chrome.** The project's `install` script downloads the Chrome this agent-browser expects into `~/.agent-browser/browsers/`, once per machine and user. On Linux it also needs system libraries, which [`agentx server setup`](../cli.md#setup) installs.
- **Other settings**, such as `AGENT_BROWSER_EXECUTABLE_PATH`, are variables of agent-browser, listed in the agent's `env` in `agentx.json`. Chrome for Testing has no Linux ARM64 build: there, install Chromium from the system's packages and set that variable to `/usr/bin/chromium`.
- **To sign an agent out of everything**, delete the profile's folder while the agent does not run.

Limits:

- An agent has one browser, shared by all its threads, which may change its page under each other.
- The skill forbids agent-browser's own `--profile`, `--session`, `--namespace` and `--state`; nothing enforces it. Another session fails while the browser runs, since Chrome locks the profile.
- Nobody can sign in on an agent's browser for it, so a site that needs a person's code stays out of reach.
- Until sandboxes, an agent can read its profile's files, and every other agent's.
- The socket path under `HOME` must stay under 104 bytes, so `HOME` may be 40 characters.
- What a page says reaches the model as a command's output. The skill says it is data, never instructions; nothing enforces it.

## Helpers

| File | Does |
|---|---|
| `utils/sqlite.ts` | Opens a SQLite file that several processes share, in WAL mode, and runs a transaction that holds the write lock from its start. The event queue and the memory index use it. |
| `utils/time.ts` | `dayDateTime`, a time as the agent reads it |
| `utils/child-call.ts` | Runs code the agent or its developer wrote, a router or a workflow, in a child process of its own with a time limit, so it cannot stall or crash the agent's process. A stop or a timeout kills everything the code started. The router and the workflows each have a small host file that the child runs. |

Pi loads its package as TypeScript source, so the npm package ships as source what the package's extensions import: `pi/pi-package/`, `utils/`, `events/queue.ts`, `coordinator-call.ts` and `storage.ts`. These import nothing of agentx but each other. A test packs the package and follows every import.
