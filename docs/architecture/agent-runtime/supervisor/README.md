# Agent supervisor

The agent's process runs one agent until it is stopped. The [coordinator](../../coordinator-runtime/README.md) starts it for each agent, in the agent's directory, and nothing else does. `src/agent-runtime/supervisor/agent-process.ts` reads the agent's [settings](#settings) and creates the `AgentSupervisor`, the parent of three loops ([D46](#d46)).

| Loop | Takes | Does |
|---|---|---|
| `EventRouter` | the inbox, oldest first | puts each event on the queue, after the [router](../events/README.md#routing) gives one without a thread its thread |
| `PiRunner` | events on Pi threads | starts a [Pi process](../pi/README.md) per thread |
| `WorkflowRunner` | events on `workflow.<name>` threads | runs the [workflow](../workflows/README.md) |

```mermaid
flowchart LR
  IN["storage/workspace/inbox"] --> ER
  subgraph RUN["the agent's process"]
    S["AgentSupervisor"] --> ER["EventRouter"] & PR["PiRunner"] & WR["WorkflowRunner"]
  end
  ER -- "a router process per event" --> R["router"]
  ER -- "adds events" --> Q[("event_queue.db")]
  PR -- "a Pi process per thread" --> PI["Pi"]
  WR -- "a process per run" --> W["workflow script"]
  PR & WR <--> Q
  S -- "every 10 s, while all loops work" --> H["storage/heartbeat"]
```

The loops share only the queue file, and each has its own limits, so a slow router does not hold up Pi, and busy Pi threads do not hold up workflows.

## What the supervisor does

- **Starts the loops** and waits for all three to end.
- **Restarts a loop** that crashes, after 1 s, doubling up to a minute, and back to 1 s after a run of 10 minutes.
- **Writes the heartbeat**, the time in `storage/heartbeat`, every 10 seconds, but only while every loop is healthy: it looked for work in the last 30 seconds, or the router is waiting on a call. A stuck loop shows as a heartbeat that stops, and the coordinator then restarts the process ([coordinator](../../coordinator-runtime/README.md#an-agents-process)).
- **Stops** (`stop-signals.ts`, which `agentx serve` uses too). The first `SIGINT` or `SIGTERM` stops new work and lets running work finish. The second stops it now. A `SIGINT` and a `SIGTERM` within a second of each other count as one stop, in either order: `pnpm exec` sends a `SIGTERM` after a terminal's Ctrl-C, and a busy process can take the two in the other order.
- **Ends with the coordinator.** The process has an IPC channel to it, and exits at once when the channel closes.

Every child process starts in a process group of its own, so a signal to the agent's process reaches only it.

## Settings

`agentx.runner` in the agent's `.pi/settings.json` ([D36](../agent/README.md#d36)). All keys are optional; a value that is not a number above 0 stops the agent's process with an error.

| Key | Default | Meaning |
|---|---|---|
| `maxThreads` | 4 | Pi threads that run at once. Each Pi process uses about 130 MB. |
| `stallSeconds` | 600 | A Pi process that writes nothing for this long is stopped. Set it above the longest a tool runs without output. |
| `routerSeconds` | 60 | How long the router may take for one event. |

Up to 4 workflow runs go at once, apart from `maxThreads`.

## Decisions

<a id="d46"></a>
### D46. An agent runs in one process: a supervisor with three loops

- **Decision.** The agent's process runs the `EventRouter`, the `PiRunner` and the `WorkflowRunner` as loops of one process, under an `AgentSupervisor` that restarts a crashed loop, writes the heartbeat only while all three work, and stops them. Every child process has a process group of its own.
- **Why.** The code that can fail or hang, the routers, workflows and Pi, runs in child processes, so it cannot take the loops down. One process is one thing for the coordinator to start, watch and stop, and later to put in a sandbox. Process groups keep a terminal's Ctrl-C from ending running work, and let a kill reach what a script started.
- **Rejected.** Three processes per agent, which would repeat the coordinator's restarts and health checks inside every agent.
