---
name: workflows
description: How to write a workflow, a script that handles events of one kind without you, the same way every time. Read it before you write or change a workflow, before you write any script that calls a service, and when a workflow failed.
metadata:
  version: 16
---

# Workflows

A workflow handles an event with a script instead of you: the same steps every time, without a model. An event goes to workflow `<name>` when its thread is `workflow.<name>`, from your router, a schedule, a webhook, or an event you send there.

## Write one

List it by name in `.pi/knowledge/workflows/workflows.json`. You and your developer own every entry alike: change one in place, whoever wrote it.

```json
{ "file-invoice": { "description": "Adds an invoice email's total to storage/workspace/invoices.csv.", "script": "file-invoice.ts" } }
```

- `script`: a `.ts` file, by its path from `.pi/knowledge/workflows/`, where the scripts are kept.
- `timeoutSeconds`: optional, 600 unless given.
- `parallel`: optional, 1 unless given, 4 at most. How many of its events run at once, out of order when more than 1. Give it only to a workflow whose events do not depend on each other, such as one that answers a page.
- `babysitterThread`: optional, `main` unless given. Your thread that looks after the workflow: it hears when a run fails, and gets the answers to the workflow's sends. Give it the thread your threading strategy picks (see `agentx-core-threads`), such as the workflow's name, so these stay off `main`; without a strategy, leave it out.

The script exports one function, which runs in your agent directory. Its input is the event: `event.content`, `event.metadata`, and the files that came with it, in `storage/workspace/inbox/<event.id>/`.

```ts
import { appendFileSync } from "node:fs";
import type { Workflow } from "@cognisphere-sh/agentx";

const run: Workflow = async (event, ctx) => {
	const total = event.content.match(/Total: (\S+)/)?.[1];
	if (total === undefined) throw new Error("The invoice has no total.");
	appendFileSync("storage/workspace/invoices.csv", `${event.id},${total}\n`);
	await ctx.service("relay", "send", { event: { threadId: "invoices", content: `Filed invoice ${event.id}: ${total}.` } });
};

export default run;
```

- Returning means it worked; throwing means it failed. A failure is reported by itself; a success only when the script sends.
- What it prints goes to `storage/workspace/workflow-logs/<workflow>/<event id>.log`, between agentx's lines saying when the run started and how it ended. Write it for whoever fixes a failed run:
  - Print a line for each step that changes something outside, with the ids it touched, such as `sent invoice 42 to the client`, so the fix knows what is done.
  - Print the facts an outside answer gave that the next step uses, such as a count or an id.
  - Throw with a message that says which step failed, on which item.
  - Never print a secret, nor a whole message or record of a person's.
- A workflow runs one event at a time, or up to its `parallel`. Each run is a new process, so an edit applies to the next event.
- When part of the work needs judgement, do the fixed steps, then send what needs judging, the result or the error, to one of your threads, and judge it there.
- Node runs TypeScript by stripping the types, without checking them: no `enum`, `namespace` or constructor parameter properties, and a relative import names its `.ts` file. A `.js` file is an ES module: use `import`, or name a CommonJS script `.cjs`.

## Call services

`ctx.service(service, route, body)` and `ctx.proxy(api, path, init)` are the script's ways to anything outside it. `ctx.service` calls a route as your `service` tool does (`agentx-services` lists each route and its body). It resolves to the route's answer and throws when the service refuses.

- **Send an event:** `ctx.service("relay", "send", { event: { threadId, content, key } })`. It goes out from the babysitter thread, so answers come there. A send that cannot be delivered throws. `doNotSteer: true` makes it wait for the thread's next run instead of cutting into one in progress: use it for an error or a report. `isSilent: true` starts no run: it goes along with the thread's next event, for what the thread should know but need not act on alone.
- **Run a Composio tool**, as you, with your connected accounts: `const { data } = await ctx.service("composio", "execute", { tool: "GMAIL_SEND_EMAIL", arguments: { recipient_email, subject, body } })`. Find the tool's slug and arguments first, from a thread, as the `composio` skill says. It throws when the tool fails or needs a person, so connect accounts before a workflow needs them.
- **Any other service**, such as `ctx.service("telegram", "bot/sendMessage", { chat_id, text })`.
- **Call an outside API** through the proxy, which adds its key: `const answer = await ctx.proxy("<name>", "<path>", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) })`. It answers as `fetch` does, whatever the API's status, so check `answer.ok`, and read its body, such as with `await answer.json()`, or cancel it (the `proxy` skill).
- **Answer a webhook's caller**, for a webhook made with `"respond": "workflow"` (the `webhooks` skill): `await ctx.respond({ status: 200, body: { orders } })`, once a run, as soon as the answer is ready. It resolves to false when the caller stopped waiting.

A script you run yourself, outside a workflow, calls services the same way, with your rights. Run it from your directory:

```ts
import { callService } from "@cognisphere-sh/agentx";

const answer = await callService(process.cwd(), "<service>", "<route>", { /* body */ }, { thread: "<thread>" });
```

It resolves to the route's answer and throws its refusal. The fifth argument names the thread the call comes from, which hears back; without it, `main` does. `callProxy(process.cwd(), "<name>", "<path>", init)` calls an outside API as `ctx.proxy` does.

## When a run fails

A failed run is never run again by itself, since it may have done part of its work. An event on the babysitter thread says why and where its log is. A run also fails when it takes longer than `timeoutSeconds`, when the agent's process stopped during it ("cut off"), or when you have no workflow of its name, as when an event is sent to `workflow.<name>` before the workflow is written or after it was removed ("workflow not found", told on `main`).

1. Read the log and the script.
2. Fix the script.
3. Check what the failed run already did, so the next run does not do it twice.
4. Send the event to `workflow.<name>` again. Its folder, `storage/workspace/inbox/<failed event id>/`, keeps its content and metadata under `event` in `event.json`, and its files: pass them in `files`, and drop the `Files:` line from the end of the content, since the new event gets its own. Give it a new key or none: a key sent before adds nothing.
