# Workflows

A workflow handles an event with a fixed script instead of the model, such as filing an invoice email. Each workflow has a thread, `workflow.<name>`, and an event on that thread runs the workflow. The agent's router sends events there, and so do its schedules and webhooks; the agent can by sending an event to `workflow.<name>`. The code is `src/agent-runtime/workflows/`:

| File | Does |
|---|---|
| `workflows.ts` | The contract of a workflow's script (`Workflow`, `WorkflowContext`), and the list of workflows, read and checked |
| `workflow-runner.ts` | `WorkflowRunner`, one of the three loops of [the agent's process](runtime.md#the-agents-process): runs workflow events |
| `workflow-host.ts` | The child process that calls a workflow's script ([child-call](runtime.md#helpers)) |

## Design

- **No model.** Work that needs no judgement is a script, which is cheaper and does the same thing every time.
- **One attempt.** A run is never retried, because it may have done part of its work. A failure is reported instead.
- **One way out.** A script reaches everything outside it through `ctx.service`, the coordinator's services, so it holds no credential and the service applies its checks.
- **A babysitter thread.** Each workflow has a thread of the agent that looks after it: it hears of failed runs, and gets the answers to what the workflow sends.

## The list of workflows

`.pi/knowledge/workflows/workflows.json`, in the agent's knowledge, which the agent and its developer both edit. The scripts are in the same folder. It is read each time it is needed, so an edit applies at once. A new agent has it, empty.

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
| `script` | yes | A `.ts` file, by its path from the folder of `workflows.json` |
| `timeoutSeconds` | no | How long a run may take. Default 600 |
| `babysitterThread` | no | The agent's thread that looks after the workflow. Default `main` |

A name has letters, digits and dashes. A broken entry is skipped, and the agent's log says why, once.

The coordinator looks a workflow's name up in this file before it delivers an event for it, and refuses one the list does not name. It does not check the entry: an event for a workflow whose entry is broken is delivered, fails in the runner, and is reported.

## The script

A `.ts` file, which Node runs by stripping its types, with one default export:

```ts
import type { Workflow } from "@cognisphere-sh/agentx";

const run: Workflow = async (event, ctx) => {
	const { invoice } = JSON.parse(event.content); // the content and event.metadata are the workflow's input
	await ctx.service("relay", "send", { event: { threadId: "main", content: `Filed invoice ${invoice}.` } });
};

export default run;
```

- **`event`** is `{ id, content, metadata, createdAt }`. Its content and metadata are the workflow's parameters. Its files are in its inbox folder, and the content's last line names them ([events](events.md#the-inbox)).
- **`ctx.service(service, route, body)`** calls a route of one of the coordinator's services that agents may call, as the agent. It resolves to the route's answer and throws its error, also when `agentx serve` is not running.
  - `ctx.service("relay", "send", { event, to, files })` sends an event, to this agent or with `to` another, and resolves to `{ id }` ([an event's fields](events.md#an-event)).
  - `ctx.service("composio", "execute", { tool, arguments })` runs a Composio tool with the agent's connected accounts.
  - Any other service the same way, such as `ctx.service("telegram", "bot/sendMessage", { chat_id, text })`.
- **Who calls** is said by the host, not the script: every call carries the workflow's name and its babysitter thread. So an answer to a send comes to the babysitter thread, and a script cannot pose as another.
- **Returning** means the run worked; **throwing** means it failed.
- An error message or a report the script sends should set `doNotSteer: true`, so it does not cut into a run in progress.

Node does not check the types, and refuses TypeScript that needs compiling, such as `enum`.

## A run

Once a second, the runner takes a workflow thread with work, holds its lease, and runs its oldest queued event in a child process.

- The lease keeps a workflow to one event at a time. Up to 4 workflows run at once, apart from the Pi runner's threads.
- What the script prints goes to `storage/workspace/workflow-logs/<workflow>/<event id>.log`, which stops growing at 1 MB.
- After `timeoutSeconds`, the script and everything it started are killed.
- The event becomes `done`, or `failed` with why.
- Told to drain, the runner starts no new run and lets the running ones finish. Told to stop, it ends them, as failed.

**A failure is reported** to the workflow's babysitter thread, as an event that says why and names the log. It is sent with `doNotSteer`, so it waits for the thread's next run. A run that was in progress when the agent's process died is reported as cut off at the next start: the workflow may have done part of its work.

## Limits

- A workflow does nothing outside its own files without `agentx serve`.
- An import is resolved from the script's real path, inside `agentx/`, so a script finds the project's packages.
- Nothing prunes the run logs.
