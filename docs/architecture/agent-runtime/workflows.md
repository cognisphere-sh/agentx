# Workflows

A workflow handles an event with a fixed script instead of the model, such as filing an invoice email. Each workflow has a thread, `workflow.<name>`, and an event on that thread runs it. Events get there from the agent's router, schedules, webhooks, or a send. The code is `src/agent-runtime/workflows/`:

| File | Does |
|---|---|
| `workflows.ts` | The script's types (`Workflow`, `WorkflowContext`), and reads and checks the list of workflows |
| `workflow-runner.ts` | `WorkflowRunner`, one of the three loops of [the agent's process](runtime.md#the-agents-process) |
| `workflow-host.ts` | The child process that calls a script ([child-call](runtime.md#helpers)) |

## Design

- **No model.** Work that needs no judgement is a script: cheaper, and the same every time.
- **One attempt.** A run is never retried, since it may have done part of its work. A failure is reported instead.
- **Two ways out.** A script reaches the outside only through the coordinator: `ctx.service`, its services, and `ctx.proxy`, an outside API through the [proxy](../coordinator-runtime/services/proxy.md), so it holds no credential.
- **A babysitter thread.** One thread of the agent looks after each workflow. It hears of failed runs and gets the answers to the workflow's sends.

## The list of workflows

`.pi/knowledge/workflows/workflows.json` in the agent's directory, with the scripts beside it. The agent and its developer both edit it, and an edit applies at once. A new agent has it, empty.

```json
{
	"file-invoice": {
		"description": "Files an invoice email. For events from the billing mailbox.",
		"script": "file-invoice.ts",
		"timeoutSeconds": 600,
		"babysitterThread": "billing"
	}
}
```

| Key | Required | Meaning |
|---|---|---|
| `description` | yes | What it does and which events it is for |
| `script` | yes | A `.ts` file, by its path from this folder |
| `timeoutSeconds` | no | How long a run may take. Default 600 |
| `babysitterThread` | no | The thread that looks after it. Default `main` |
| `parallel` | no | How many of its events run at once, 1 to 4. Default 1. With more than 1 its events run out of order |

The code that reads it is `src/contract/workflows.ts`: the coordinator's [webhooks service](../coordinator-runtime/services/webhooks.md#an-answer-from-its-workflow) reads a workflow's `timeoutSeconds` too, for how long a webhook that waits for its answer holds its caller. It is read again each time it is needed, so an edit applies at once, apart from a thread the runner holds: its next events run under the entry read when the runner took it. A name has letters, digits and dashes. A broken entry is skipped, and the agent's log says why, once. An event for a broken entry, or for a name the list lacks, fails and is reported: the coordinator delivers it without looking at the list.

## The script

A `.ts` file with one default export. Node runs it by stripping its types.

```ts
import type { Workflow } from "@cognisphere-sh/agentx";

const run: Workflow = async (event, ctx) => {
	const { invoice } = JSON.parse(event.content); // the content and event.metadata are the input
	await ctx.service("relay", "send", { event: { threadId: "main", content: `Filed invoice ${invoice}.` } });
};

export default run;
```

- **`event`** is `{ id, content, metadata, createdAt }`. Its content and metadata are the input. Its files are in its inbox folder, named on the content's last line ([the inbox](events.md#the-inbox)).
- **`ctx.service(service, route, body)`** calls a coordinator service as the agent ([a call to the coordinator](../contract.md#a-call-to-the-coordinator)). It resolves to the route's answer, and throws its error, or when `agentx serve` is not running.
  - `ctx.service("relay", "send", { event, to, files })` sends an event, to this agent or with `to` to another, and resolves to `{ id }` ([an event](events.md#an-event)). The answer comes to the babysitter thread.
  - `ctx.service("composio", "execute", { tool, arguments })` runs a Composio tool with the agent's connected accounts.
  - Any other service the same way, such as `ctx.service("telegram", "bot/sendMessage", { chat_id, text })`.
- **`ctx.proxy(api, path, init?)`** calls an outside API through the [proxy service](../coordinator-runtime/services/proxy.md#call-an-api), as the agent, from the babysitter thread and the workflow: `path` below the API's base URL, with its query, and `init` as `fetch` takes it, such as `{ method: "POST", body: form }` with a `FormData`. It resolves to the API's answer as `fetch` gives it, whatever its status, or the proxy's refusal, a 400, 404 or 502 with `{ error }`, and throws when `agentx serve` is not running. The call stays open until the script reads the answer's body or cancels it.
- **`ctx.respond({ status?, body? })`** answers the caller of a webhook that waits for its workflow's answer ([an answer from its workflow](../coordinator-runtime/services/webhooks.md#an-answer-from-its-workflow)), once a run. It resolves to whether a caller got it, false after the caller's wait ran out, and throws for an event whose webhook does not wait and for a second answer. The run may go on after it. When a run of such an event ends without an answer, the runner tells the webhooks service, so the caller gets 502 at once.
- **Return** means the run worked; **throw** means it failed.
- Send errors and reports with `doNotSteer: true` ([an event](events.md#an-event)).

Node does not check the types, and refuses TypeScript that needs compiling, such as `enum`.

## A run

The runner takes a workflow thread with work and runs its oldest event in a child process: when the [router](events.md#routing) adds events and when a run ends, which wake it, and once a second besides.

- One event at a time per workflow, or up to its `parallel`. Up to 4 runs at once, apart from Pi's threads. Each workflow with work gets a run before one gets more, so a backlog of one does not hold up the others.
- The runner's process holds the thread while it has runs of it, and takes its next events under that hold; it gives the thread up when its last run ends.
- A run whose event waits for its answer, and that did not answer, is told to the [webhooks service](../coordinator-runtime/services/webhooks.md#an-answer-from-its-workflow) when it ends, so its caller hears at once.
- What the script prints goes to `storage/workspace/workflow-logs/<workflow>/<event id>.log`, up to 1 MB, between two lines of agentx's own, each with the time in [the project's time zone](runtime.md#time): when the run started, and when it ended, after how long, done or failed with why.
- After `timeoutSeconds` the run is killed, with everything it started.
- The event becomes `done`, or `failed` with why.

**A failure is reported** to the babysitter thread (`main` if the workflow is gone), with why and the log's path, sent with `doNotSteer`. A run cut off by the agent's process stopping is reported at the next start. Drain and stop are in [the agent's process](runtime.md#the-agents-process).

## Limits

- Without `agentx serve`, a workflow can only touch its own files.
- A script imports the packages installed in `agentx/`.
- Nothing prunes the run logs.
