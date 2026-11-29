# Agent runtime

The code that runs one agent, in `src/agent-runtime/`. The coordinator starts one process per agent, which routes the agent's events and runs its Pi threads and workflows. It is built against [the contract](../contract.md), read that first, and imports nothing of the coordinator.

This file covers what the parts share. Each module has its own file:

| Module | Code | Covers |
|---|---|---|
| [agent](../../../docs/architecture/agent-runtime/agent/README.md) (old docs) | `templates/agent/` | The agent's directory ([as `init-agent` makes it](../cli.md#the-project)): its settings and its knowledge |
| [events](events.md) | `events/` | The inbox, the queue and the router loop |
| [workflows](workflows.md) | `workflows/` | Events handled by a script |
| [pi](pi.md) | `pi/` | The Pi runner, with the [Pi reference](pi-reference.md) |
| [pi-package](pi-package.md) | `pi/pi-package/` | What Pi loads into every agent: the prompt, extensions and skills |

## Design

- **State apart from the definition.** The agent's directory is checked in. What changes while it runs is in its storage, which is gitignored.
- **Tools as they are.** Pi and the browser are the pinned ones, set up through their own settings and variables.

## The agent's process

`supervisor/agent-process.ts` runs in the agent's directory. It sets the variables of `agent.json` on itself, then `AgentSupervisor` (`supervisor/agent-supervisor.ts`) runs three loops side by side:

| Loop | Does |
|---|---|
| `EventRouter` | Moves the inbox into the queue, with a thread for each event ([routing](events.md#routing)) |
| `PiRunner` | Runs a Pi process for each thread with events, `maxThreads` at a time ([pi](pi.md)) |
| `WorkflowRunner` | Runs each workflow event in a child process ([workflows](workflows.md)) |

- **Drain.** No loop takes new work. Running work finishes, then the process exits 0.
- **Stop.** Running work ends at once. A Pi run is cut off and its events wait for the next start. A workflow run fails.
- **Crash.** A loop that throws ends the process, with the reason in the log. The coordinator starts it again ([an agent's lifecycle](../contract.md#an-agent)), so there is one way to restart.

Its limits are `runner` in [`agent.json`](../contract.md#agentjson).

## Time

The project has one time zone: `timezone` in `agentx.json`, or the machine's when it is `null` or unknown to Node (which is logged). The coordinator sets `TZ` to it, and every process it starts inherits it, so no code passes a zone around.

So every time an agent sees is in that zone: its events, its episodes, its schedules' cron patterns, Composio's times, `date` in bash and `new Date()` in a workflow. The coordinator passes times as numbers. Only the agent formats them, with `dayDateTime` (`utils/time.ts`): `Wednesday 2026-11-11 21:59:54 GMT+5:30`.

## Browser

An agent's browser is [agent-browser](https://agent-browser.dev), pinned by agentx. It drives a real Chrome, so sign-in pages work. The agent runs `agent-browser` in bash, as the browser skill teaches, and only when Composio or another tool cannot do the task, or a person asks.

agentx has no code around it, only these variables of [`agent.json`](../contract.md#agentjson):

| Variable | Value | Why |
|---|---|---|
| `AGENT_BROWSER_PROFILE` | `storage/workspace/browser/profile` | One Chrome profile per agent, which keeps what sites store, such as a sign-in |
| `AGENT_BROWSER_SESSION` | `default` | One Chrome on the profile, for every thread |
| `AGENT_BROWSER_NAMESPACE` | `agentx-` and 12 hex digits of a hash of the agent's directory | Its sockets go in `~/.agent-browser/namespaces/<namespace>/`, so two agents never share a browser |
| `AGENT_BROWSER_DOWNLOAD_PATH` | `storage/workspace/browser/downloads` | Downloads stay in the agent's storage |
| `AGENT_BROWSER_SCREENSHOT_DIR` | `storage/workspace/browser/screenshots` | So do screenshots |

- **Chrome.** The project's `install` script downloads it into `~/.agent-browser/browsers/`, once per machine and user. On Linux it needs system libraries, which [`agentx server setup`](../cli.md#setup) installs.
- **Other settings**, such as `AGENT_BROWSER_EXECUTABLE_PATH`, go in the agent's `env` in `agentx.json`. Linux ARM64 has no Chrome for Testing: install Chromium from the system's packages and set that variable to `/usr/bin/chromium`.
- **To sign an agent out of everything**, delete its profile folder while the agent is not running.

Limits:

- All of an agent's threads share one browser, so one may change the page under another.
- The skill forbids agent-browser's `--profile`, `--session`, `--namespace` and `--state`; nothing enforces it. Chrome locks the profile, so a second session fails while the browser runs.
- Nobody can sign in for the agent, so a site that needs a person's code is out of reach.
- Until sandboxes, an agent can read every agent's profile files.
- The socket path must stay under 104 bytes, so `HOME` may be about 40 characters.
- A page's text reaches the model as a command's output. The skill says it is data, never instructions; nothing enforces it.

## Helpers

| File | Does |
|---|---|
| `utils/agent-config.ts` | `readAgentConfig`: reads [`agent.json`](../contract.md#agentjson) |
| `utils/sqlite.ts` | Opens a SQLite file that several processes share, in WAL mode, and runs a transaction that holds the write lock from its start. The queue and the memory index use it. |
| `utils/time.ts` | `dayDateTime` ([time](#time)) |
| `utils/child-call.ts` | Runs a router or a workflow in a child process with a time limit, so it cannot stall or crash the agent's process. A stop or a timeout kills all it started. Each has a small host file that the child runs. |

Pi loads the Pi package as TypeScript source, so the npm package ships as source what its extensions import: `pi/pi-package/`, `utils/`, `events/queue.ts`, `coordinator-call.ts` and `src/contract/`. A test packs the package and follows every import.
