# Pi

How agentx starts Pi for an agent (`pi/pi-launch.ts`), the agent's model login (`pi/model-login.ts`), and the Pi runner, which runs an agent's Pi threads. What Pi loads into every agent: [Pi package](pi-package/README.md). What agentx relies on in Pi: [Pi reference](pi-reference/README.md).

## The Pi runner

The `PiRunner` (`src/agent-runtime/pi/pi-runner.ts`) is one of the loops of [the agent's process](../supervisor/README.md). It starts a Pi process for each Pi thread that has events. Workflow threads are the [workflow runner](../workflows/README.md)'s.

### How it works

The runner only starts Pi processes ([D31](#d31)). The [event queue extension](pi-package/event-queue/README.md) in each session takes, delivers and settles the events ([D23](#d23)), and ends the session when its thread has no work left.

```mermaid
sequenceDiagram
  participant Q as event_queue.db
  participant R as PiRunner
  participant P as Pi process (thread t)
  R->>Q: nextThread() = t
  R->>P: start Pi (RPC mode)
  P->>Q: acquire(t), claim(t)
  P->>P: run: prompt, model, tools
  P->>Q: claim(t, steer) at the end of a turn
  P->>Q: delivered, settle
  P->>Q: no work left: release(t)
  P-->>R: exit 0
```

Once a second the runner:

1. **Ends stuck workers.** A worker whose lease ran out is blocked, and gets `SIGKILL`. A worker that wrote nothing for `stallSeconds` is stuck, for example on a tool that never returns, and gets `SIGTERM`.
2. **Starts threads.** While fewer than `maxThreads` run, it starts the Pi thread of the oldest waiting event that no process holds ([settings](../supervisor/README.md#settings)).

**Stopping.** The first stop starts no more threads and waits for the running ones. The second sends `SIGTERM` to every worker: its run is aborted, and its events wait for the next start. If the agent's process dies, its Pi processes end with it, because their input closes or their output fails.

### Starting a thread's Pi process

The runner starts Pi with `--mode rpc` and the CLI, flags and environment [below](#how-agentx-starts-pi). Each Pi process has a process group of its own, so a signal to the agent's process reaches only it.

While it runs ([RPC mode](pi-reference/README.md#rpc-mode)), the runner:

- **Reads its output**, one JSON record per line, since Pi waits when nobody reads.
- **Cancels every extension dialog**, since nobody is there to answer, and logs its title. The harness prompt tells the model that such questions count as declined.
- **Logs** extension notifications and errors.
- **Keeps its input open**, because Pi closes its session when the input closes.
- **Keeps the end of its error output**, which says why Pi stopped.

The runner holds no lease; the Pi process holds the thread ([Threads and leases](../events/README.md#threads-and-leases)).

### When a Pi process ends

| What happens | Who updates the events |
|---|---|
| The session ends itself, its thread empty | The extension settled them. |
| The session lost its lease to another process | The new holder gives them another attempt. |
| Pi is told to stop: `SIGTERM`, `SIGHUP`, or its input closes | Pi aborts the run, and the extension ends the attempt. |
| Pi's output fails, as when the agent's process dies, and Pi exits without closing the session | The extension, as the process exits ([D113](pi-package/event-queue/README.md#d113)). |
| Pi crashes, cannot start, or is killed | The runner, at once: events in flight lose their attempt, or, with none in flight, the waiting events lose one, with Pi's error as the reason. |
| Everything dies, as with the machine | The next process to take the thread, once the lease runs out. |

The runner frees the thread of its dead process at once, instead of waiting for the lease ([D33](#d33)). Waiting events lose an attempt so that a broken agent fails its events after three starts, instead of restarting forever ([D24](pi-package/event-queue/README.md#d24)). The reason is the last `Error:` line of Pi's error output, or the signal or exit code.

## How agentx starts Pi

The Pi runner runs the Pi CLI, `dist/bundle/cli.js`, with agentx's own Node, the flags of `pi/pi-launch.ts` and the environment of `agent-env.ts`, which the routers and workflows share:

| Setting | Value | Why |
|---|---|---|
| Pi CLI | agentx's own dependency | [D1](../agent/README.md#d1) |
| `cwd` | the agent directory | Pi reads `.pi/` from `cwd` ([D2](../agent/README.md#d2)) |
| `PI_CODING_AGENT_DIR` | `agentx/.pi` | one per project, without `~/.pi/agent` ([D17](../agent/README.md#d17)) |
| environment | agentx's own, plus the agent's `.env` | the agent's variables ([D43](../agent/README.md#d43)) |
| `PATH` | `agentx/node_modules/.bin` first, then that of agentx's own dependencies | `agentx` and `agent-browser` in Pi's bash are the pinned ones |
| `AGENT_BROWSER_…` | the agent's profile, session, namespace and folders | `agent-browser` is the agent's own [browser](../browser/README.md) |
| `AGENTX_AGENT` | the agent's name | the `agentx` command, which is for people, refuses in Pi's bash ([Events](../events/README.md#sending-and-delivering)) |
| `TZ` | the agent's `agentx.timezone`, when it names one | the agent's processes tell the time in its time zone ([D98](../agent/README.md#d98)) |
| `-nc`, `--approve` | | skip `AGENTS.md` and `CLAUDE.md`; trust `.pi/` ([D6](../agent/README.md#d6)) |
| `-e <agentx>/src/agent-runtime/pi/pi-package` | | load agentx's Pi package ([D16](pi-package/README.md#d16)) |
| `--session-dir storage/sessions/<thread>` | the event's thread | the thread is the folder of its sessions ([D21](#d21)) |
| `--continue` | | the thread's latest session goes on, or a first one starts ([D21](#d21)) |
| `--mode rpc` | | Pi stays open with no terminal, and tells the runner what it does |

## The model login

`model-login.ts` names the provider the agent's Pi starts with, `defaultProvider` in its `.pi/settings.json`, else in `agentx/.pi/settings.json`, and runs two of Pi's subcommands in the agent directory with the agent's environment and none of the flags above:

- **`auth check --provider <provider>`** says whether the model can be reached. `agentx serve`, `agentx dev` and `agentx server` run it ([CLI](../../cli/README.md#logins-and-the-api-token)).
- **`auth login <provider>`** logs in, in the person's terminal, with `--no-browser` over SSH. `agentx login`, `agentx dev` and `agentx server` run it. The login is the project's, in `agentx/.pi/auth.json`, so every agent has it ([D17](../agent/README.md#d17)).

## Known limits

- Each burst of events on a thread starts a new Pi process, which costs starting Pi, its extensions and MCP servers: about 0.2 s on a laptop.
- Nothing limits a run that keeps writing, such as a model that calls tools in a loop. A silent tool that rightly runs longer than `stallSeconds` is stopped.
- Every interruption costs an event an attempt, a restart of the agent's process too.
- Each running thread is a Pi process of about 130 MB.
- Threads of one agent share `storage/workspace`; nothing stops two from writing the same file.

## Decisions

<a id="d21"></a>
### D21. A thread is a folder of Pi sessions, and its latest session goes on

- **Decision.** The Pi runner passes the thread's folder, `storage/sessions/<thread>/`, as `--session-dir`, with `--continue`, so Pi goes on with the thread's latest session, or starts one. The event queue extension and the agent's calls to the coordinator take the thread from the session's folder.
- **Why.** No table maps threads to sessions, and every process that runs the thread lands in the same session.
- **Consequence.** The thread's live session is the one written last.

<a id="d23"></a>
### D23. The event queue extension is the only consumer of a Pi thread's events; the runner only starts Pi processes

- **Decision.** The extension in every session takes its thread's events, starts or joins a run, and settles them. The runner starts a Pi process per thread, and touches events only when that process fails.
- **Why.** Only the code inside the session knows when Pi is idle, what a run took and how it ended, so one place takes, delivers and settles.

<a id="d31"></a>
### D31. The runner starts a Pi process per thread, in RPC mode

- **Decision.** Each running thread gets one Pi CLI process in RPC mode. `maxThreads` caps how many run at once.
- **Why.** A process can fail alone, be seen to fail, and be killed.
- **Rejected.** Pi's `RpcClient`: it cannot answer dialogs, runs whichever `node` is on `PATH`, and kills the process one second after asking it to stop.

<a id="d33"></a>
### D33. The Pi runner frees a thread of its dead Pi process by process id

- **Decision.** When a Pi process the runner started ends with a failure, the runner deletes that process's lease, takes the thread, ending the attempts left in flight, and gives it up.
- **Why.** The runner is the parent, so it knows the process ended and need not wait for the lease.
- **Consequence.** Across a container boundary the process id does not match, and the events wait for the lease to run out.
