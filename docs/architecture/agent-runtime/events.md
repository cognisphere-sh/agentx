# Events

Everything that reaches an agent is an event. The coordinator puts it into the agent's inbox. The agent's router loop moves it to the queue, with a thread. The thread says who handles it: a workflow for `workflow.<name>`, nobody for `pass`, and Pi for any other.

| File | Does |
|---|---|
| `src/contract/event-and-inbox.ts` | An event's fields and rules, and the inbox's format, shared with the coordinator ([the contract](../contract.md)) |
| `events/event-router.ts` | `EventRouter`, the loop that moves the inbox into the queue; the router's types (`Router`, `RouteResult`, `Event`) |
| `events/router-host.ts` | The child process that calls the agent's router ([child-call](runtime.md#helpers)) |
| `events/queue.ts` | `Queue`: the agent's event queue, the SQLite file `storage/event_queue.db` |

## Design

- **One way in.** Only the coordinator writes an inbox, and only the router loop adds to the queue.
- **Plain files between the runtimes.** An inbox needs no lock, holds events while the agent is down, and carries an event's files.
- **One process per thread.** Pi does not lock its session files, so a lease in the queue says who holds a thread.

## An event

What a sender gives to the relay's `send` route, or a coordinator service to `deliver`:

| Field | Meaning |
|---|---|
| `content` | Markdown for the agent. Large data goes in a file. |
| `threadId` | Optional. A Pi thread, `workflow.<name>` or `pass`: letters, digits, `.`, `_` and `-`, starting and ending with a letter or digit, 200 characters at most. Without it, the router picks. |
| `metadata` | Optional facts for the model, one per line. A name is printable ASCII with no space and no `:`, and does not start with `agentX` in any case or spelling: past any leading characters that are not letters or digits, `agent`, any such characters, then `x`, so `agentX`, `agentX_Service` and `_agentX-Service` are refused. |
| `key` | Optional. Sending again with the same key adds nothing. |
| `isSilent` | Optional. Starts no run; goes along with the next event that does. For what a thread should know but need not act on. |
| `doNotSteer` | Optional. Never enters a run in progress; waits for the thread's next run. For errors and reports, so they do not cut into a thread's work. The harness's own reports use it. |

Neither content nor metadata may contain `<agentX-metadata`, the tag of the harness's own block. The fields are checked when the event is sent and again when it goes on the queue, since a workflow can pass anything.

An event's id is 12 letters, digits, `-` and `_`, never starting with `-`. The coordinator makes it from the receiving agent and the key (a random one when none is given), so a repeat is the same event.

Events are first in, first out: the inbox is taken oldest first, the Pi runner serves the thread of the oldest waiting event first, and a thread's events go oldest first. A newer event can still be steered into a run ahead of an older `doNotSteer` one.

## The inbox

```
storage/workspace/inbox/<id>/event.json        the event, its agentX- facts, its id, when it was sent
storage/workspace/inbox/<id>/<file>            its files; the content's last line names them
storage/workspace/inbox/.pending/<time>-<id>   empty: the event waits
```

- **Writing** (`src/coordinator-runtime/agents/deliver-event.ts`). The folder is written under a hidden name and renamed, then the marker is made, so a reader never sees half an event, and a write that fails leaves nothing behind. A file given by its path is cloned where the file system can, else copied, so the sender cannot change it later.
- **Order.** Markers sort oldest first by name. The coordinator never gives two the same time.
- **Reading** (`event-router.ts`). The router loop lists the markers, reads each event, and deletes the marker once the event is on the queue. The folder is kept, so the files the content names stay.
- **A bad entry is dropped**, and the agent's log says why. The agent can write its own storage, so an entry may hold anything; it must not stop the loop.

## Routing

The `EventRouter` takes the inbox one event at a time. When it is empty, it looks again when a marker lands in `.pending/`, which it watches, or a second later, as on a file system with no watch. Once it has added events to the queue it wakes the [workflow runner](workflows.md#a-run), so a webhook that waits for its workflow's answer does not wait on a poll too.

1. An event whose id is on the queue already is a copy: its marker is deleted, and no router is asked.
2. An event that names a thread keeps it.
3. An event without one goes to the agent's router, `.pi/knowledge/router/event_router.ts`, run in a child process for each event, with up to a minute. With no router, or when it returns nothing, the event goes to `main`.
4. The event goes on the queue with its thread, id and send time. On `pass` it goes on as `passed`, and nothing runs it.

A router that fails counts as one that picked nothing: it throws, runs out of time, exits without an answer, returns a bad answer, or names a workflow the agent lacks. The event goes to `main` with `agentX-RouterError: <why>`, so no event is stuck and the agent learns that its router broke.

The router is a `.ts` file that exports one function:

```ts
import type { Router } from "@cognisphere-sh/agentx";

const route: Router = async (event) => {
	// event: { id, content, metadata, createdAt }
	return { thread: "main" }; // a Pi thread, "workflow.<name>", or "pass" to drop it; nothing leaves the event to main
};

export default route;
```

`agentx init-agent` writes one that sends every event to `main`. The developer and the agent both change it, and an edit applies to the next event. A router may read the event's files, import the project's packages and ask a model. What it prints is dropped.

Told to drain, the loop stops after the router call in progress. Told to stop, it ends that call, and its event waits in the inbox for the next start.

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

`done`, `failed` and `passed` are final. To try again, send the event again with a new key, or none.

**The lease.** The `threads` table has a row per held thread: its owner (a process id and its start time) and when it was last written. The holder writes it every 10 seconds, and a lease not written for 2 minutes is free. Only the holder takes or settles the thread's events. Taking a thread over ends the attempt of the events the old holder left in flight.

- A Pi session takes all queued events of its thread to start a run, or none when all are silent. To steer, it takes those not marked `doNotSteer`.
- An event has reached the model once it has a session entry (`entryId`). When a run ends, only those are settled: `done`, back to `queued`, or `failed` on the third attempt.
- A workflow's event gets one attempt.

Each method of `Queue` is one atomic step, safe against other processes on the same file ([sqlite](runtime.md#helpers)).

## Limits

- No delay between Pi attempts, so a model outage fails events within seconds.
- A thread held by a killed process stays blocked for up to 2 minutes, unless the Pi runner that started it frees it.
- Nothing prunes settled events or inbox folders.
- The queue file must be on a local disk: SQLite locking is not reliable on network file systems.
- No event reaches the queue while the agent's process is down. Events are routed one at a time, so a burst waits behind a slow router.
- Until sandboxes, an agent can write any agent's inbox or queue, as it can any file of its OS user.
