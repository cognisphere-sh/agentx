# Events

What reaches an agent is an event ([D47](#d47)). Every event comes in through the agent's inbox. The router loop gives an event without a thread its thread, and stores it in the agent's queue. Then the thread decides who takes it:

| Thread | Who takes it |
|---|---|
| none | the [router](#routing), which picks a thread first |
| `workflow.<name>` | the [workflow runner](../workflows/README.md) |
| `pass` | nobody: it stays on the queue as `passed` ([D96](#d96)) |
| any other, such as `main` | a Pi session for that thread, through the [event queue extension](../pi/pi-package/event-queue/README.md) |

```
src/agent-runtime/events/
  queue.ts          class Queue: the agent's queue file and every step on it
  mailbox.ts        the inbox: a folder per event, a marker per waiting event
  event-router.ts   class EventRouter: the loop that takes the inbox into the queue
```

Each agent's queue is a SQLite file, `storage/event_queue.db`, so an agent sees only its own events. The [event queue extension](../pi/pi-package/event-queue/README.md) imports `queue.ts` as source, because Pi loads its package as source.

## Events

A sender gives:

| Field | Meaning |
|---|---|
| `threadId` | Optional. A thread, the folder of its Pi sessions ([D21](../pi/README.md#d21)), `workflow.<name>`, or `pass`: letters, digits, `.`, `_`, `-`, starting and ending with a letter or digit, at most 200 characters. Without it, the router picks. |
| `content` | Markdown for the agent. It may not contain `<agentX-metadata` ([D25](../pi/pi-package/event-queue/README.md#d25)). Large data goes in a file ([D49](#d49)). |
| `metadata` | Optional facts for the model, one per line. A name may not start with `agentX-`, or hold `:` or a line break. `source` says where the event came from, such as `cli` or `workflow.<name>`. |
| `key` | Optional. An event whose key is there already is added once ([D50](#d50)). |
| `doNotSteer` | Optional. Never joins a run in progress; waits for the next one. |
| `isSilent` | Optional. Never starts a run; goes along with the next event that does. |

The fields are checked at run time too, since a workflow can pass anything.

An event's `id` has 12 letters, digits, `-` and `_`, and never starts with `-`. It is made from the receiving agent and the key (a random key when none is given). The queue adds `status`, `attempts`, `error`, `entryId` (the Pi session entry that got it), `createdAt` and `updatedAt`.

Events are first in, first out: the router takes the inbox oldest first, the Pi runner serves the thread of the oldest waiting event first, and a thread's events go oldest first. A newer event can still be steered into a run ahead of an older `doNotSteer` one.

## The inbox

Every event reaches an agent through its **inbox**, which only the host writes, and only the [router loop](#routing) adds events to the queue ([D54](#d54)). The inbox is a mailbox ([D55](#d55)):

```
storage/workspace/inbox/<id>/event.json        the event, its agentX- facts, its id, when it was sent
storage/workspace/inbox/<id>/<file>            its files; the content's last line names them
storage/workspace/inbox/.pending/<time>-<id>   empty: the event waits
```

- **Writing.** The folder is written under a hidden name and renamed, then the marker is created. A reader never sees half an event.
- **Files.** Each file is in the folder by its name, a plain name with no folder in it. A file given by its path is cloned where the file system can, else copied, so the sender cannot change it later; one given by its name and content, such as a service's download, is written straight into the hidden folder, with no file of its own first.
- **Reading.** Markers sort oldest first by name. A marker's name starts with a time that never repeats in one process, so one sender's events keep their order.
- **No locks.** Each writer makes its own folder and marker, and the reader deletes its own marker. Any number of processes can write one inbox.
- **Folders are kept** after the event is taken, so the files the content names stay there.
- An event that cannot be read has its marker moved to `.rejected/`, for a person to look at.

## Sending and delivering

An agent sends with one call, and the host delivers with one function ([D48](#d48)):

- **The relay's `send` route** takes what an agent sends ([D60](../../coordinator-runtime/services/relay/README.md#d60)). Only the agent sends: its workflows with `ctx.service("relay", "send", …)`, the workflow runner with its [failure reports](../workflows/README.md#failure-reports), and the model with the same call through its `service` tool ([services extension](../pi/pi-package/services/README.md)). The call names the thread it comes from ([calling services](../README.md#calling-the-coordinators-services)), which the receiver answers: the session's thread for the model, the babysitter thread for a workflow.
- **`deliverEvent`**, in the coordinator runtime, writes an inbox; nothing outside the coordinator runtime does. Only the host calls it: the coordinator, and a person's `agentx event deliver` ([Coordinator](../../coordinator-runtime/README.md#delivering)).

Each is a [`callService`](../README.md#calling-the-coordinators-services) of the route, with the event, the agent it is for and its files as paths. It resolves to the event's id once the event is in the receiver's inbox.

The [relay](../../coordinator-runtime/services/relay/README.md) delivers the event, to another agent or the sender itself, with `agentX-FromAgent`, `agentX-FromThread` and, from a workflow, `agentX-FromWorkflow`. The receiver answers on that thread. An event the relay refuses, and a send without `agentx serve`, is an error of the send.

## States

```mermaid
stateDiagram-v2
  [*] --> queued: the router takes it from the inbox
  [*] --> passed: the same, on the thread pass
  queued --> in_flight: claimed (attempts + 1)
  in_flight --> done: run completed
  in_flight --> queued: run failed or cut off, or the process died
  in_flight --> failed: the same, on the third attempt, or at once for a workflow
```

- **Claim.** To start a run, a Pi session takes all queued events of its thread, or none if all are silent. To steer, it takes those not marked `doNotSteer`. The workflow runner takes the oldest one.
- **Delivered.** Once Pi has saved the user message, the extension writes its session entry id to `entryId`.
- **Settle.** When a Pi run ends, its events become `done`, go back to the queue, or become `failed` on the third attempt ([D24](../pi/pi-package/event-queue/README.md#d24)). An aborted run's events get another attempt ([D32](../pi/pi-package/event-queue/README.md#d32)).
- **Finish.** A workflow's event becomes `done`, or `failed` with the reason. It gets one attempt ([D53](../workflows/README.md#d53)).
- **Process died.** What a dead holder left in flight goes back to the queue the same way ([Pi runner](../pi/README.md#when-a-pi-process-ends)), or fails on a workflow's thread.

`done`, `failed` and `passed` are final. To try again, send the event again.

## Threads and leases

Two processes writing one Pi session would split the conversation, and Pi has no lock against it ([Pi](../pi/pi-reference/README.md#sessions)). So one process at a time holds a thread ([D22](#d22)):

- The `threads` table has one lease per thread: its owner (process id and start time) and when it was last written. A lease not written for 2 minutes is free.
- A Pi session takes its thread's lease when it starts and gives it up when it closes. It checks the lease every second and rewrites it every 10 seconds.
- Only the holder can claim or settle the thread's events.
- The workflow runner holds a workflow's thread while it runs one of its events, so a workflow runs one event at a time.
- Taking over a thread ends the attempt of what the old holder left in flight. This waits for the lease to run out, unless the Pi runner frees the thread of its own dead Pi process ([D33](../pi/README.md#d33)).
- `agentx remove-thread` refuses a thread a live process holds.

## The Queue class

| Methods | Used by | Do |
|---|---|---|
| `enqueue`, `get` | the router | Add an event with its thread, id and facts; find a copy by id |
| `acquire`, `renew`, `release`, `heldElsewhere` | holders, `agentx remove-thread` | Take, keep, give up and check a thread's lease |
| `abandon`, `expired`, `nextThread` | the Pi runner, the workflow runner | Free a dead process's thread; pick the next thread with work |
| `claim`, `claimOldest`, `delivered`, `settle`, `finish`, `fail` | the extension, the workflow runner | Take events, record the session entry, end the run |

Each method is one atomic step. The file uses WAL mode, and waits up to 5 seconds for another process's write. `src/agent-runtime/sqlite.ts` opens it so, and the [memory index](../pi/pi-package/memory/README.md) the same way.

## Routing

The `EventRouter` loop takes the inbox oldest first, one event at a time. When the inbox is empty, it looks again a second later.

1. An event whose id is on the queue already is a copy: its marker is deleted, and no router is asked.
2. An event without a thread goes to the router, `.pi/knowledge/router/event_router.ts` in the agent's [knowledge](../agent/README.md#knowledge) ([D51](#d51)). Without the file, or when the router picks no thread, the event goes to `main`. Each call runs in a child process ([functions](../functions/README.md)), with up to `routerSeconds` ([settings](../supervisor/README.md#settings)).
3. An event that names a thread keeps it.
4. The event goes on the queue with its thread, id and send time, and its marker is deleted. On the thread `pass`, from its sender or a router, it goes on as `passed`, and nothing runs it ([D96](#d96)).

**When a router fails**, it counts as one that picked nothing. The event gets `agentX-RouterError: <why>`, a name only the harness can set, so the agent learns its router broke. What the router printed goes to `storage/workspace/router-logs/<event id>.log`.

The first stop signal stops routing after the call in progress. The second ends it, and the event waits in the inbox for the next start.

## The router's contract

The router is a `.ts` file ([D74](../functions/README.md#d74)) that exports one function. Its types come with the `@cognisphere-sh/agentx` package (`src/agent-runtime/functions/contracts.ts`):

```ts
import type { Router } from "@cognisphere-sh/agentx";

const route: Router = async (event, ctx) => {
	// event: { id, content, metadata, createdAt }
	// ctx:   { workflows: [{ name, description }] }
	return { thread: "main" }; // a Pi thread, "workflow.<name>", or "pass" to drop it; nothing leaves the event to main
};

export default route;
```

- `agentx init-agent` writes a router that sends every event to `main`. The developer and the agent both change it; an edit applies to the next event.
- A router may read the event's files, import the project's packages, and ask a model.

## Known limits

- No delay between Pi attempts, so a model outage fails events within seconds.
- A thread held by a killed process stays blocked for up to 2 minutes, unless the Pi runner that started it frees it.
- Nothing prunes settled events, mailbox folders or logs.
- Nothing carries an answer back to a person who delivered an event. It is in the thread's session.
- The queue file must be on a local disk; SQLite locking is not reliable on network file systems.
- SQLite before 3.51.3 has a rare bug that can corrupt a WAL file ([sqlite.org](https://sqlite.org/wal.html)). `node -p process.versions.sqlite` shows Node's version.
- No event reaches the queue while the agent's process is not running. Events are routed one at a time, so a burst, and an event that names its thread, waits behind a slow router.
- Until sandboxes, an agent can write any agent's inbox or queue, and a process of the agent can drop `AGENTX_AGENT` and run `agentx event deliver` past its `canSendTo`.

## Decisions

<a id="d19"></a>
### D19. SQLite through Node's built-in `node:sqlite`

- **Decision.** `node:sqlite` in WAL mode, with a busy timeout and `BEGIN IMMEDIATE` for transactions that read then write.
- **Why.** WAL lets many processes on one machine share a file safely, and a built-in module needs no install and loads inside Pi.
- **Rejected.** `better-sqlite3`, a native build pnpm blocks until approved; Turso, where several processes on one file is experimental.

<a id="d22"></a>
### D22. One live process per thread, by a lease in the queue file

- **Decision.** Each thread has a lease that lasts 2 minutes and is rewritten every 10 seconds. A session without the lease takes no input, and a holder that loses it aborts its run.
- **Why.** Pi does not lock session files. A lease that expires covers a killed holder; checking whether a process id is alive does not, since ids are reused.
- **Consequence.** A process blocked for more than 110 seconds can lose its thread; it notices within a second of resuming and stops.

<a id="d47"></a>
### D47. What reaches an agent is an event, and its thread decides who takes it

- **Decision.** One table, `events`, holds everything that reaches an agent. An event without a thread gets one from the router; one on `workflow.<name>` goes to the workflow runner; one on `pass` to nobody ([D96](#d96)); any other to Pi.
- **Why.** One table and one set of states for every input, and each row shows where its event went. An event that names a thread reaches it even when the agent's router is broken.

<a id="d48"></a>
### D48. Only the agent sends, with a call to the relay; only the host delivers, with `deliverEvent`

- **Decision.** The agent sends with a call to the coordinator's relay: its workflows with `ctx.service("relay", "send", …)`, the workflow runner's failure reports with the same call, the model with its `service` tool. Every event it sends, also to itself, is that call ([D60](../../coordinator-runtime/services/relay/README.md#d60)). `deliverEvent`, in the coordinator runtime, writes every inbox: for the coordinator, and for a person's `agentx event deliver`.
- **Why.** Every event an agent sends takes one path, and every event goes into an inbox through one function with one set of checks. An agent never writes an inbox, its own included, as a sandbox will require. The sender is the agent whose token made the call, so no agent can pose as another. A person is not an agent: a delivery from a terminal is held to no `canSendTo`, and needs no `agentx serve`.
- **Consequence.** An agent's events to itself, failure reports included, are sent only under `agentx serve`; without it, the send fails.

<a id="d49"></a>
### D49. An event's files are in its inbox folder

- **Decision.** An event's content is markdown. Large data is a file sent with it, kept by name in the event's folder, `storage/workspace/inbox/<id>/`, and named on the content's last line.
- **Why.** The model reads a short message and opens a file when it needs it; the router and workflows read the same file. The folder travels with the event, across a sandbox too.
- **Rejected.** Moving the folder once the event is routed, away from where the content says.

<a id="d50"></a>
### D50. An event's key makes adding it idempotent

- **Decision.** Every event has a key, the sender's or a random one, and its id is made from the receiving agent and the key. An event whose id is there already is not added again. The coordinator refuses an event whose id was not made from its key.
- **Why.** A sender that sends again, such as a schedule fired twice, adds one event, with no list of seen ids kept anywhere. No sender can pick an id that takes the place of another event.

<a id="d51"></a>
### D51. One router, which the agent and its developer both write, called in a child process

- **Decision.** An event without a thread goes to the agent's router, `.pi/knowledge/router/event_router.ts`, then `main`. The router is optional: a module whose default export returns `{ thread }` or nothing, called in a child process per event. A new agent has one that sends everything to `main`. A router that fails counts as one that picked nothing, and the event gets `agentX-RouterError`.
- **Why.** One file holds every rule, so the agent and its developer see the same routing and change it in one place, as all of the agent's knowledge ([D35](../agent/README.md#d35)). A child process keeps a router that loops or crashes from stalling the agent, and applies an edit at once.
- **Rejected.** A router loaded into the agent's process: faster, but one stuck in a loop stops the agent.
- **Consequence.** Each event without a thread starts a router process, until the router is deleted. A router the agent breaks sends every event without a thread to `main`, with `agentX-RouterError`, until it is fixed.

<a id="d54"></a>
### D54. Every event reaches an agent through its inbox, and only the router loop adds events to the queue

- **Decision.** `deliverEvent` writes an agent's inbox. The `EventRouter` takes it oldest first, routes events without a thread, and is the only code that adds events to the queue. The coordinator never opens a queue file.
- **Why.** One way in and one order for every event, with copies caught in one place. SQLite in WAL mode needs every process on one machine; an inbox of plain files works across a sandbox's boundary and holds events while the agent is down.
- **Rejected.** The coordinator writing the queue file; an HTTP port per agent, which loses events while the agent is down.
- **Consequence.** An event reaches the queue only while the agent's process runs.

<a id="d55"></a>
### D55. A mailbox is a folder per event, kept, and an empty marker per waiting event

- **Decision.** A mailbox holds `<id>/event.json` with the event's files, and `.pending/<time>-<id>` for each event that waits. A writer writes the folder under a hidden name, renames it, then creates the marker; the reader deletes the marker.
- **Why.** Create, rename and delete are each one step of the file system, so any number of writers share a mailbox with no lock.
- **Rejected.** A cursor the reader keeps, which skips an event whose writer finishes after a newer one's; a list of waiting ids in one file, which needs a lock; an append-only log, never trimmed without a lock.

<a id="d96"></a>
### D96. The thread `pass` drops an event, which stays on the queue as `passed`

- **Problem.** A router can only pick a thread or leave the event to `main`, so no router can drop an event, such as a newsletter nobody needs to read.
- **Decision.** `pass` is a thread that nobody runs. The queue adds an event on it as `passed`, a final status, whoever named it: a router, the sender, or a schedule. A router's nothing still leaves the event to `main`.
- **Why.** One rule in one place, the queue's `enqueue`, covers every way an event gets its thread, and the row keeps what was dropped.
- **Rejected.** Dropping the event before the queue: nothing would show that it came. Nothing from a router meaning drop: a router could no longer leave an event to `main`.
