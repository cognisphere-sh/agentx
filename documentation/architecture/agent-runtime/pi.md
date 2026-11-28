# Pi

How an agent's Pi threads run. A Pi thread is a conversation with the model: an event on a thread that is not a workflow's and not `pass` is handled by Pi. The code is `src/agent-runtime/pi/`:

| File | Does |
|---|---|
| `pi-runner.ts` | `PiRunner`, one of the three loops of [the agent's process](runtime.md#the-agents-process): starts a Pi process for each thread with events. Also how Pi is started: the pinned CLI and its flags |
| `pi-package/` | What Pi loads into every agent: the prompt, extensions and skills ([Pi package](../../../docs/architecture/agent-runtime/pi/pi-package/README.md), not moved yet) |

Pi's own documentation is [on GitHub](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs); the pages agentx leans on most are [RPC mode](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/rpc.md), [extensions](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md) and [configuration](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/configuration.md). What agentx relies on in Pi's behaviour, checked against its source, is in the [Pi reference](pi-reference.md).

## Design

- **Pi as it is, and pinned.** agentx runs the Pi CLI it depends on, with agentx's own Node, never a global `pi`. It configures Pi through flags, variables and the agent's `.pi/`, with no fork and no patch.
- **A process per thread.** A Pi process can fail alone, be seen to fail, and be killed.
- **The runner only starts processes.** The event queue extension inside the session takes the thread's events, delivers and settles them: only code inside the session knows when Pi is idle and how a run ended. The runner touches an event only when a process fails.
- **A thread is a folder of sessions.** `storage/sessions/<thread>/`, and its latest session goes on. No table maps threads to sessions.
- **Nobody watches.** No command opens a session for a person, and a dialog an extension opens is answered as cancelled.

## How Pi is started

The runner runs the Pi CLI in the agent's directory, with the variables of [`agent.json`](../contract.md#agentjson), which the agent's process has set on itself:

| Setting | Value | Why |
|---|---|---|
| Pi CLI | agentx's own dependency, run with agentx's Node | Every agent runs the same Pi |
| working directory | the agent's directory | Pi reads `.pi/` from it |
| `PI_CODING_AGENT_DIR` | `agentx/.pi` | One login and one Pi state for the project, not `~/.pi/agent` |
| `-nc` | | No `AGENTS.md` or `CLAUDE.md` from the agent or the folders above |
| `--approve` | | Trust the agent's `.pi/`. With no terminal Pi cannot ask, and would skip it |
| `-e <agentx>/src/agent-runtime/pi/pi-package` | | Load agentx's Pi package, from source |
| `--session-dir storage/sessions/<thread>` | the event's thread | The thread is the folder of its sessions |
| `--continue` | | The thread's latest session goes on, or a first one starts |
| `--mode rpc` | | Pi stays open with no terminal, and tells the runner what it does |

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

1. **Ends stuck Pi processes.** One that wrote nothing for `stallSeconds`, as when a tool waits forever, gets a SIGTERM: Pi closes its session, which aborts the run and gives its events another attempt. One whose lease ran out has a blocked main thread, and gets a SIGKILL.
2. **Starts threads.** While fewer than `maxThreads` run, it starts the Pi thread of the oldest waiting event that no live process holds.

While a Pi process runs, the runner:

- reads its output, one JSON record per line, since Pi waits when nobody reads;
- answers every dialog of an extension as cancelled, and logs its title, since an unanswered dialog would hold its run forever;
- logs an extension's notifications and errors;
- keeps the end of Pi's error output, which says why it stopped.

Told to drain, the runner starts no more threads and waits for the running ones. Told to stop, it sends each Pi a SIGTERM: its run is aborted, and its events wait for the next start, with the attempt counted.

## When a Pi process ends

| What happened | Who updates the events |
|---|---|
| The session ended itself, its thread empty | The extension settled them |
| Pi was told to stop | Pi aborts the run, and the extension ends the attempt |
| Pi crashed, could not start, or was killed | The runner, at once: events in flight lose their attempt; with none in flight, the waiting events lose one, with Pi's error as the reason |
| Everything died, as with the machine | The next process to take the thread, once the lease has run out |

The runner frees the thread of its own dead Pi at once, without waiting for the lease, since as the parent it saw the process end. Waiting events lose an attempt when Pi could not run at all, so an agent that cannot start fails its events after three tries and is not started forever. The reason is the last `Error:` line Pi wrote, or its signal or exit code.

## The model login

An agent needs a login for its model provider, `defaultProvider` in its `.pi/settings.json`, else in `agentx/.pi/settings.json`. The login is the project's, in `agentx/.pi/auth.json`, so every agent has it. Checking it and making it are the developer's commands ([CLI](../cli.md#logins-and-the-api-token)), with Pi's own `auth check` and `auth login`.

## Limits

- Each burst of events on a thread starts a new Pi process, which costs starting Pi, its extensions and MCP servers: about 0.2 s on a laptop.
- Nothing limits a run that keeps writing, such as a model that calls tools in a loop. A silent tool that rightly runs longer than `stallSeconds` is stopped.
- Every interruption costs an event an attempt, a restart of the agent's process too.
- Each running thread is a Pi process of about 130 MB.
- Threads of one agent share `storage/workspace`; nothing stops two from writing the same file.
