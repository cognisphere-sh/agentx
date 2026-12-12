# Pi

How an agent's Pi threads run. A Pi thread is a conversation with the model: every event on a thread that is not `workflow.<name>` or `pass` is handled by Pi.

The code is `src/agent-runtime/pi/`:

| File | Does |
|---|---|
| `pi-runner.ts` | `PiRunner`, one of the three loops of [the agent's process](runtime.md#the-agents-process): starts a Pi process for each thread with events, and holds Pi's flags |
| `pi-package/` | What Pi loads into every agent ([Pi package](pi-package.md)) |

Pi's own docs are [on GitHub](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs). What agentx relies on in Pi is in the [Pi reference](pi-reference.md).

## Design

- **Pi as it is, and pinned.** The runner runs the Pi CLI that agentx depends on, with agentx's Node, never a global `pi`.
- **A process per thread.** A Pi process can fail alone, be seen to fail, and be killed.
- **The runner only starts processes.** The event queue extension inside the session takes, delivers and settles the thread's events, since only it knows when Pi is idle and how a run ended. The runner touches an event only when a process fails.
- **Nobody watches.** No command opens a session for a person, and every dialog an extension opens is answered as cancelled.

## How Pi is started

In the agent's directory, so Pi reads its `.pi/`, with the variables of [`agent.json`](../contract.md#agentjson) and `AGENTX_THREAD`, the thread, which a command sends as `agentx-thread` when it calls through the [proxy](../coordinator-runtime/services/proxy.md#call-an-api), and these flags:

| Flag | Why |
|---|---|
| `-nc` | No `AGENTS.md` or `CLAUDE.md` from the agent or the folders above |
| `--approve` | Trust the agent's `.pi/`. With no terminal Pi cannot ask, and would skip it |
| `-e <agentx>/src/agent-runtime/pi/pi-package` | Load agentx's Pi package, from source |
| `--session-dir storage/sessions/<thread>` | A thread is a folder of sessions; no table maps them |
| `--continue` | The thread's latest session goes on, or a first one starts |
| `--mode rpc` | Pi stays open with no terminal, and reports what it does as JSON |
| `--provider <p> --model <id>` | The model it runs on ([which](../contract.md#agentjson)), when `agent.json` has the project's `models`; left out otherwise. Read at each process, so a continued thread moves to a model the project changed: without it, Pi goes on with the session's own. The runner logs a fallback to the default, once until it changes |

Pi runs in a process group of its own, so a terminal's Ctrl-C does not reach it.

## A thread's run

```mermaid
sequenceDiagram
  participant Q as the queue
  participant R as the Pi runner
  participant P as a Pi process (thread t)
  R->>Q: the next thread with work, t
  R->>P: start Pi
  P->>Q: take t's lease, then its queued events
  P->>P: a run: the events as one message, the model, tools
  P->>Q: at the end of a turn, take what came in meanwhile and steer it in
  P->>Q: record the session entry, settle the events
  P->>Q: no work left: give up the lease
  P-->>R: exit 0
```

Once a second the runner:

1. **Ends stuck processes.** One that wrote nothing for `stallSeconds`, as when a tool waits forever, gets SIGTERM: Pi closes its session, which aborts the run and gives its events another attempt. One whose lease ran out is blocked, and gets SIGKILL.
2. **Starts threads.** While fewer than `maxThreads` run, it starts the thread of the oldest waiting event that no live process holds.

`stallSeconds` and `maxThreads` are `runner` in [`agent.json`](../contract.md#agentjson). While Pi runs, the runner reads its output (Pi waits when nobody reads), cancels and logs every dialog, logs notifications and extension errors, and keeps the end of Pi's error output. Drain and stop are in [the agent's process](runtime.md#the-agents-process).

## When a Pi process ends

| What happened | Who updates the events |
|---|---|
| The session ended itself, its thread empty | The extension settled them |
| Pi was told to stop | Pi aborts the run, and the extension ends the attempt |
| Pi crashed, could not start, or was killed | The runner, at once. Events in flight lose an attempt. With none in flight, the waiting events lose one, so an agent whose Pi cannot start fails its events and is not started forever |
| Everything died, as with the machine | The next process to take the thread, once the lease runs out |

The reason recorded is the last `Error:` line Pi wrote, or its signal or exit code. Attempts are in [the queue](events.md#the-queue).

## Limits

- Each burst of events on a thread starts a new Pi process, with its extensions and MCP servers: about 0.2 s on a laptop.
- Each running thread is a Pi process of about 130 MB.
- Nothing limits a run that keeps writing, such as a model calling tools in a loop. A silent tool that rightly runs longer than `stallSeconds` is stopped.
- Every interruption costs an event an attempt, a restart of the agent's process too.
- Threads of one agent share `storage/workspace`; nothing stops two from writing the same file.
- A project moved to another path starts each thread's next run in a new session: `--continue` takes only a session started in the same directory ([sessions](pi-reference.md#sessions)).
