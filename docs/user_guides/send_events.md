# Send events to an agent

You give an agent **events** and it works through them. Run these commands in the project root, `agentx/` or `agentx/agents/`. If `agentx` is not installed globally, put `pnpm exec` in front.

## Run the agents

```sh
agentx dev
```

`agentx dev` runs every agent of the project, with the web app, until you stop it ([quick start](quick_start.md)); `agentx serve` runs the agents alone ([run a project on a server](run_on_a_server.md)). Each agent takes each event from its inbox, oldest first, lets the **router** pick a thread for one without a thread, starts a Pi session for each thread with events, and runs **workflows**, scripts that handle events without the model. The agents also send events, to each other or to themselves, and their schedules fire.

The first Ctrl-C lets running work finish; a second stops it now. Events that arrive meanwhile wait for the next start.

## Give the agent an event

```sh
agentx event deliver --agent main "Summarize storage/workspace/notes.md"
agentx event deliver --agent main --thread-id support --meta from=ops "The export is failing again"
agentx event deliver --agent billing --file invoice.pdf "Please file this one"
```

The event goes straight into the agent's inbox. It needs no `agentx serve`: the agent takes it when it next runs.

| Option | Effect |
|---|---|
| `--thread-id <id>` | The thread. Without it, the router picks one. `workflow.<name>` runs that workflow, and `pass` drops the event. |
| `--agent <name>` | The agent it is for. Always needed. |
| `--key <key>` | Delivering again with the same key adds nothing. |
| `--do-not-steer` | If the thread is busy, wait for its next run instead of joining this one. |
| `--silent` | Do not start a run; go along with the thread's next event. |
| `--meta <name>=<value>` | A fact for the agent. Repeat it for more. `source=cli` is added unless you give `source`. |
| `--file <path>` | A file that goes with the event, by its path from where you stand. Repeat it for more. |

The command prints the event's id. Put `--` before text that starts with dashes.

Keep the text short, and send large data with `--file`. The file lands in the event's folder, `storage/workspace/inbox/<id>/`, the text's last line names it, and the agent reads it when it needs to.

A thread is one conversation, kept as a folder of Pi sessions. Threads run side by side, up to 4 at once by default ([customize an agent](customize_an_agent.md#how-an-agents-process-runs)). A thread's events go in the order sent. An event that arrives while its thread works reaches the agent at its next step.

## Routing

An event without a thread goes to the agent's router, `.pi/knowledge/router/event_router.ts`, which you and the agent both edit. A new agent has one that sends every event to `main`; change it or delete it. When there is no router, or it picks no thread, the event goes to `main`. The thread `pass` drops an event: it stays on the queue as `passed`, and nothing runs it.

```ts
// .pi/knowledge/router/event_router.ts
import type { Router } from "@cognisphere-sh/agentx";

const route: Router = async (event, ctx) => {
	// event: { id, content, metadata, createdAt }. ctx: { workflows: [{ name, description }] }.
	if (event.metadata.source === "composio") return { thread: "inbox" };
	// Nothing: main.
};

export default route;
```

A router returns a thread, `workflow.<name>`, `pass`, or nothing. One that throws, takes longer than 60 seconds or returns something else counts as nothing. The event then gets `agentX-RouterError: <why>`, and what the router printed is in `storage/workspace/router-logs/`.

## Workflows

A workflow handles an event with a script instead of the model. List it in `.pi/knowledge/workflows/workflows.json`, with its script in the same folder:

```json
{
	"file-invoice": {
		"description": "Files an invoice email. For events from the billing mailbox.",
		"script": "file-invoice.ts"
	}
}
```

```ts
// .pi/knowledge/workflows/file-invoice.ts
import type { Workflow } from "@cognisphere-sh/agentx";

const run: Workflow = async (event, ctx) => {
	const { invoice } = JSON.parse(event.content);
	// ... file it ...
	await ctx.service("relay", "send", { event: { threadId: "main", content: `Filed invoice ${invoice}.` } });
};

export default run;
```

Routers and workflows are TypeScript that Node runs as it is, by stripping the types ([D74](../architecture/agent-runtime/functions/README.md#d74)).

Run it by hand with `agentx event deliver --agent <name> --thread-id workflow.file-invoice '{"invoice": "4411"}'`, or let a router or a [schedule](customize_an_agent.md#schedules) send events to it. Its parameters are the event's content and metadata: `--meta month=last` arrives as `event.metadata.month`.

- Returning means it worked; throwing means it failed. It may take up to `timeoutSeconds`, 600 by default.
- What it prints goes to `storage/workspace/workflow-logs/<workflow>/<event id>.log`.
- A failed run is not run again. Its babysitter thread (`babysitterThread`, `main` by default) gets an event that says what failed and where the log is.
- `ctx.service(service, route, body)` is the workflow's one way out: it calls a service of `agentx serve` that the agent may call, which adds its own keys, and resolves to its answer ([calling services](run_on_a_server.md#what-an-agent-calls)). It throws when the service refuses.
  - **Send an event:** `await ctx.service("relay", "send", { event: { content, threadId, key, metadata, isSilent }, to, files })`, as the agent's own sends go ([below](#when-the-agent-sends)), from the babysitter thread. `to` is another agent. `isSilent: true` is `--silent`: the event starts no run.
  - **Run a Composio tool** as the agent, with its connected accounts and the toolkits its Composio entry allows: `const { data } = await ctx.service("composio", "execute", { tool: "GMAIL_SEND_EMAIL", arguments: { recipient_email, subject, body } })`. It throws when the tool fails or needs a person, so connect the agent's accounts before a workflow needs them.
  - **Anything else**, such as `await ctx.service("telegram", "bot/sendMessage", { chat_id, text })`.

## When the agent sends

The agent sends with a call to the relay, a service of `agentx serve`, with its `service` tool: service `relay`, route `send`, body `{"to": "<agent>", "event": {"content": "…", "threadId": "<thread>"}, "files": ["<path>"]}`. `to` is another agent, and without it the event is the agent's own; `event` also takes `key`, `metadata`, `doNotSteer` and `isSilent`. Every event it sends, also to itself, is delivered at once; the call answers with the event's id. The receiver sees who sent it, `agentX-FromAgent` and `agentX-FromThread`, and can answer on that thread.

An agent may send only to the agents its `canSendTo` lists ([customize an agent](customize_an_agent.md#who-the-agent-may-send-to)). A send that is refused fails, and says why: in a workflow, the call throws.

## What the agent sees

Each event starts with a block of facts, then your text:

```
<agentX-metadata id="q7Rk2mXa9LbT">
agentX-ThreadId: support
agentX-SentTime: Wednesday 2026-11-11 21:58:10 GMT+5:30
agentX-CurrentTime: Wednesday 2026-11-11 21:59:54 GMT+5:30
agentX-IsRetry: false
source: cli
from: ops
</agentX-metadata>
The export is failing again
```

The `agentX-` lines come from agentx; the others are your facts. Times use the machine's time zone, unless the agent's settings name one ([customize an agent](customize_an_agent.md#time-zone)).

Nobody may be watching when an event runs, so the agent answers and asks on the event's channel, such as the Telegram chat it came from, and treats an on-screen question from a tool as declined.

## The answer

What a person should read, the agent sends on the event's channel. Its plain text stays in the thread's session, a file in `storage/sessions/<thread>/`. A failed Pi run is tried again, up to three times.

An event cannot run until the agent has a model and a login ([quick start](quick_start.md)). Until then it fails within seconds, and the log of `agentx dev` or `agentx serve` says why. Deliver it again after you log in, with `agentx login`.
