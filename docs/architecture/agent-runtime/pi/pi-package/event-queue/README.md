# Event queue extension

The extension in every Pi session that hands a Pi thread's [events](../../../events/README.md) to Pi. `index.ts` is the extension; `render.ts` says how events look to the model.

## The event queue extension

It claims the thread's events, sends them to Pi, records the session entry each became, and settles them when the run ends, at its first settle. The thread is the session's folder, `storage/sessions/<thread>/`. Every session is one the [Pi runner](../../README.md#the-pi-runner) started for a thread with events, which nobody watches ([D32](#d32)).

| When | What it does |
|---|---|
| `session_start` | Reads the agent's time zone, opens the queue, takes the thread's lease. Without the lease, it tells its host that another process runs the thread, and ends the session. |
| `resources_discover` | Starts a one-second timer, once every extension has started ([D44](#d44)). |
| every second | Checks the lease. If Pi is idle, claims the queued events and sends them as one user message, which starts a run. With no work left on the thread, it ends the session. |
| `context` (before every model call) | Writes the session entry id of each new user message to the events it holds. |
| `turn_end` | Claims the events that may be steered and sends them as a steer, which Pi adds before the next model call. |
| `agent_before_settle`, `agent_settled` | Settles the run's events at its first `agent_before_settle`, done or failed as Pi judged the run, before any turn that another extension adds after it, such as the [context extension's](../context/README.md#fold-nudges) turn to fold; `turn_end` steers nothing into that turn. An aborted run has no `agent_before_settle`: at `agent_settled` its events get another attempt, since only an ending process aborts a run. |
| `session_shutdown` | Stops the timer, gives up the lease, closes the queue. |
| the process's `exit`, without `session_shutdown` | Gives the run's events in flight another attempt, gives up the lease, closes the queue ([D113](#d113)). |

A session whose lease went to another process aborts its run, takes no more events, and ends.

How this fits Pi ([Pi](../../pi-reference/README.md#delivering-messages)):

- Pi has no event for "an event arrived" while idle, so the extension polls.
- Pi does not say whether it took a message. So before a run, the extension checks that Pi has a model and a login. If not, the events fail with the reason, since nobody is there to choose a model or log in. An event still in flight a minute after Pi went idle gets another attempt.
- What goes wrong while the session is idle, such as a queue file that stays locked, is said once to the session's host, the agent's process, which logs it; the session tries again each second.
- The session ends itself when its thread has no work left. The Pi runner starts a new one when events arrive.

## What the model sees

`render` turns one delivery's events into one user message: for each event, a metadata block, then its content.

```
<agentX-metadata id="q7Rk2mXa9LbT">
agentX-ThreadId: main
agentX-SentTime: Wednesday 2026-11-11 21:58:10 GMT+5:30
agentX-CurrentTime: Wednesday 2026-11-11 21:59:54 GMT+5:30
agentX-IsRetry: true
agentX-RetryAttempt: 1
from: ops
</agentX-metadata>
The event itself.
```

- The opening tag carries the event's id, by which the extension finds delivered events.
- `agentX-SentTime` is when the event was sent, `agentX-CurrentTime` when it is delivered, in the agent's time zone ([settings](../../../agent/README.md#pisettingsjson)).
- `agentX-RetryAttempt` appears only on retries, `agentX-IsSilent: true` only on silent events.
- The other lines are the event's metadata: the sender's facts, and the harness's own, which no sender can set: `agentX-RouterError`, `agentX-FromAgent`, `agentX-FromThread`, `agentX-FromWorkflow`, `agentX-Schedule`, `agentX-Service`.

A delivered event starts with `<`, so Pi never reads it as a slash command. The harness prompt explains the block to the agent.

## Known limits

- Only senders are checked for `<agentX-metadata`. A user message an extension of the agent sends, with a block's opening tag and an event's id, could mark that event delivered.
- An agent's extension that drops a block's opening tag from user messages makes delivered events look undelivered, so they are retried and fail.

## Decisions

<a id="d24"></a>
### D24. A retry sends the event again, marked as a retry; three attempts

- **Decision.** An event whose Pi run failed or was cut off is sent again in full, with `agentX-IsRetry: true` and the retry number. After three attempts it is `failed`. A workflow's event gets one attempt ([D53](../../../workflows/README.md#d53)).
- **Why.** One way to deliver; the model is told some work may be done, and the session shows what.

<a id="d25"></a>
### D25. An event reaches Pi as a user message that starts with a metadata block

- **Decision.** Each event starts with a block from `<agentX-metadata id="<event id>">` to `</agentX-metadata>`, one fact per line, the harness's named `agentx-<Name>`. Content or metadata that holds the tag is refused.
- **Why.** No sender can fake a block, and the id links an event to its session entry.
- **Rejected.** A Pi custom message: Pi keeps it apart from user messages and skips their input handling.

<a id="d32"></a>
### D32. A session ends itself when its thread has no work, and an aborted run gets another attempt

- **Decision.** The extension ends its session when its thread has no work left, or when it does not hold the thread. A run that is aborted ends the attempt of its events, which go back to the queue.
- **Why.** Only the extension takes a thread's events, so only it can tell without a race that nothing is left. Nobody watches a session ([D124](../../../agent/README.md#d124)), so only a process that ends aborts a run, and its events are still owed.

<a id="d44"></a>
### D44. The session takes events only once every extension has started

- **Decision.** The extension takes the thread's lease in `session_start`, but starts the timer that delivers events in `resources_discover`, which Pi sends after every extension's `session_start` handler has finished.
- **Why.** An extension that awaits work in `session_start`, such as registering an MCP server after a network call, must be done before the first run: Pi waits for MCP servers only at the first run's start, and only for those registered by then.
- **Consequence.** `resources_discover` is meant for adding skill and prompt folders; the extension uses it only as the one event that follows start-up.

<a id="d113"></a>
### D113. A session that ends without closing gives its events back as its process exits

- **Problem.** In RPC mode, Pi exits at once, without closing its session, when a write to its output fails ([Pi](../../pi-reference/README.md#rpc-mode)). When the agent's process dies, each Pi process it started writes to a pipe nobody reads and exits this way. Unless closing the session on its input's end has settled the run first, which on Linux it often has not, the run's events stay in flight, and the thread stays held, until the lease runs out two minutes later.
- **Decision.** Once the session holds its thread, the extension listens for its process's `exit`, until `session_shutdown`. If the process exits first, the run's events in flight get another attempt, as when the session closes during a run, and the lease is given up.
- **Why.** Node runs `exit` listeners on `process.exit()` and on an uncaught exception, which are how Pi ends then. The queue is synchronous, as an `exit` listener needs, and the extension is the one code in that process that knows the thread and its events.
- **Rejected.** Ignoring the failed write: Pi exits on it anyway. The next runner checking whether the lease's process is alive: a process id can be reused, and in a sandbox another process's id means nothing.
