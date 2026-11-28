# Events

Everything that reaches an agent is an event. The coordinator puts it into the agent's inbox; the agent's router loop moves it to the agent's queue, with a thread; the thread decides who handles it. The code is `src/agent-runtime/events/`:

| File | Does |
|---|---|
| `queue.ts` | `Queue`: the agent's event queue, a SQLite file, `storage/event_queue.db` |
| `src/contract/event-and-inbox.ts` | An event's fields and rules, and the inbox's format, which the coordinator shares ([the contract](../contract.md)) |
| `event-router.ts` | `EventRouter`: the loop that reads the inbox and adds its events to the queue; the router's contract (`Router`, `RouteResult`, `Event`) |
| `router-host.ts` | The child process that calls the agent's router ([child-call](runtime.md#helpers)) |

The inbox's writing side is the coordinator's, `src/coordinator-runtime/deliver-event.ts`.

## Design

- **One way in.** Only the coordinator writes an inbox, and only the router loop adds events to the queue. The coordinator never opens an agent's queue file.
- **Plain files between the two runtimes.** An inbox works with no lock, holds events while the agent is down, and carries an event's files.
- **The thread decides who takes an event.** None: the agent's router picks one, else `main`. `workflow.<name>`: that workflow. `pass`: nobody. Any other: Pi.
- **One process per thread.** Pi does not lock its session files, so a lease in the queue says who holds a thread.
- **Sending twice adds once.** An event's id is made from its receiver and its key, so a repeat is the same event.

## An event

What a sender gives, to the relay's `send` route or to `deliverEvent`:

| Field | Meaning |
|---|---|
| `content` | Markdown for the agent. It may not contain `<agentX-metadata`, the tag of the harness's own block. Large data goes in a file. |
| `threadId` | Optional. A Pi thread, `workflow.<name>` or `pass`: letters, digits, `.`, `_` and `-`, starting and ending with a letter or digit, 200 characters at most. Without it, the router picks. |
| `metadata` | Optional facts for the model, shown one per line. A name may not start with `agentX-`, or hold `:` or a line break. |
| `key` | Optional. Sending again with the same key adds nothing. |
| `isSilent` | Optional. The event starts no run, and goes along with the next event that does: for what a thread should know but need not act on alone. |
| `doNotSteer` | Optional. The event never enters a run in progress, and waits for the thread's next run. The harness's own reports go this way (a failed workflow run, a broken schedule), and so should any error message or report a workflow sends, so it does not cut into the work a thread is doing. |

The fields are checked when the event is sent and again when it goes on the queue, since a workflow can pass anything.

An event's id has 12 letters, digits, `-` and `_`, and never starts with `-`. The coordinator makes it from the receiving agent and the key, a random key when the sender gives none.

Events are first in, first out: the router loop takes the inbox oldest first, the Pi runner serves the thread of the oldest waiting event first, and a thread's events go oldest first. A newer event can still be steered into a run ahead of an older `doNotSteer` one.

## The inbox

```
storage/workspace/inbox/<id>/event.json        the event, its agentX- facts, its id, when it was sent
storage/workspace/inbox/<id>/<file>            its files; the content's last line names them
storage/workspace/inbox/.pending/<time>-<id>   empty: the event waits
```

- **Writing** (`deliver-event.ts`). The folder is written under a hidden name and renamed, then the marker is created, so a reader never sees half an event. A file given by its path is cloned where the file system can, else copied, so the sender cannot change it later.
- **Order.** Markers sort oldest first by name; the time in a name never repeats within the coordinator.
- **Reading** (`event-router.ts`). The router loop lists the markers, reads each event, and deletes the marker once the event is on the queue.
- **Folders are kept** after the event is taken, so the files its content names stay there.
- **An entry that cannot be read** is dropped: its marker is deleted and the agent's log says why. The agent can write its own storage, so an entry may be anything, and it must not stop the loop.
- **No link is followed.** The coordinator refuses an inbox reached through a link, which an agent could point at another agent's inbox.

## Routing

The `EventRouter` takes the inbox one event at a time, and looks again a second later when it is empty.

1. An event whose id is on the queue already is a copy: its marker is deleted, and no router is asked.
2. An event that names a thread keeps it.
3. An event without one goes to the agent's router, `.pi/knowledge/router/event_router.ts`, called in a child process for each event, with up to a minute. Without the file, or when the router returns nothing, the event goes to `main`.
4. The event goes on the queue with its thread, id and send time. On the thread `pass` it goes on as `passed`, and nothing runs it.

A router that fails (it throws, runs out of time, or names a workflow the agent lacks) counts as one that picked nothing: the event goes to `main` with `agentX-RouterError: <why>`, so no event is stuck and the agent learns that its router broke.

The router is a `.ts` file that exports one function:

```ts
import type { Router } from "@cognisphere-sh/agentx";

const route: Router = async (event) => {
	// event: { id, content, metadata, createdAt }
	return { thread: "main" }; // a Pi thread, "workflow.<name>", or "pass" to drop it; nothing leaves the event to main
};

export default route;
```

`agentx init-agent` writes one that sends every event to `main`. The developer and the agent both change it, and an edit applies to the next event. A router may read the event's files, import the project's packages, and ask a model.

Told to drain, the loop stops after the router call in progress. Told to stop, it ends the call, and its event waits in the inbox for the next start ([the agent's process](runtime.md#the-agents-process)).

## The queue

```mermaid
stateDiagram-v2
  [*] --> queued: the router loop adds it
  [*] --> passed: the same, on the thread pass
  queued --> in_flight: taken (attempts + 1)
  in_flight --> done: the run completed
  in_flight --> queued: the run failed or was cut off, or its process died
  in_flight --> failed: the same on the third attempt, or at once for a workflow
```

`done`, `failed` and `passed` are final. To try again, send the event again.

**The lease.** The `threads` table has one row per held thread: its owner, a process id with its start time, and when it was last written. A holder writes it again every 10 seconds, and a lease not written for 2 minutes is free. Only the holder can take or settle the thread's events. Taking a thread over ends the attempt of what the old holder left in flight.

| Methods | Used by | Do |
|---|---|---|
| `enqueue`, `get` | the router loop | Add an event with its thread, id and facts; find a copy by its id |
| `acquire`, `renew`, `release`, `heldElsewhere` | a Pi session, the workflow runner, `agentx remove-thread` | Take, keep, give up and check a thread's lease |
| `nextThread`, `abandon`, `expired` | the Pi runner, the workflow runner | The next thread with work; free the thread of a process seen to end, or see that its lease ran out |
| `claim`, `delivered`, `settle`, `fail` | the event queue extension, in a Pi session | Take a thread's queued events to start a run or to steer; record the session entry that holds them; end the run |
| `claimOldest`, `finish` | the workflow runner | Take one event; end its run as `done` or `failed` |

- A Pi session takes all queued events of its thread to start a run, or none when all are silent. To steer, it takes those not marked `doNotSteer`.
- An event has reached the model once it has a session entry (`entryId`). When a run ends, only those are settled: `done`, or back to the queue, or `failed` on the third attempt.
- A workflow's event gets one attempt.

Each method is one atomic step, safe against other processes on the same file ([sqlite](runtime.md#helpers)).

## Limits

- No delay between Pi attempts, so a model outage fails events within seconds.
- A thread held by a killed process stays blocked for up to 2 minutes, unless the Pi runner that started it frees it.
- Nothing prunes settled events or inbox folders.
- The queue file must be on a local disk: SQLite locking is not reliable on network file systems.
- No event reaches the queue while the agent's process is not running. Events are routed one at a time, so a burst waits behind a slow router.
- Until sandboxes, an agent can write any agent's inbox or queue, as it can any file of its OS user.
