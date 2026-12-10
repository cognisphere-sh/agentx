---
name: workflow-answers
title: A webhook answers its caller with what its workflow says, so a page or a service gets data back in the same request
description: A webhook's call is only delivered today, and the caller gets the event's id; a workflow that answers in the request lets a page show live data and lets an outside service get a reply.
type: feature
priority: none
status: idea
modules: [coordinator-runtime/services, agent-runtime/workflows, agent-runtime/events, web-app]
created: 2026-12-10
updated: 2026-12-10
---

Today a webhook's request is answered as soon as its event is in the agent's inbox, with `{ event }` or the fixed answer `respond` sets ([a request](../../architecture/coordinator-runtime/services/webhooks.md#a-request)). Nothing the agent does can reach that caller. A page that wants data, such as a dashboard that asks for this week's orders, has to be put again with the data in its HTML.

The feature: a webhook whose request waits for its workflow's answer. A page calls it with `window.agentx.webhook(name, data)` and shows what comes back; an outside service gets the answer as the response.

## How it works

1. **The webhook says it.** `create` takes `"respond": "workflow"`, only with `workflow` (a Pi thread answers in seconds or minutes, too slow to hold a request). `verify` and `files` work as they do now; an echo does not apply.
2. **The request waits.** The webhooks service delivers the event as now, then holds the request, keyed by the event's id, in memory.
3. **The workflow answers.** A new `ctx.respond({ status?, body })`, at most once a run: `status` 200 to 499, default 200; `body` any JSON value. It is a call to a new agent route, `POST /services/webhooks/respond` `{ event, status, body }`, through the agent's token, the one way a script reaches the coordinator, so it holds in a sandbox. The route checks the event is the calling agent's and a request still waits for it. The run may go on after it, such as to save what it answered.
4. **The caller gets it**: the status and the body as JSON. For a page, the web app's route passes it on, and `agentx.webhook` resolves to `{ ok: true, event, answer }`, or rejects with the body's `error` on a 4xx.

When there is no answer:

| What happened | The caller gets |
|---|---|
| The run failed before `respond` | 502 "The workflow failed", and the babysitter hears why, as now |
| The run ended without `respond` | 502 "The workflow gave no answer" |
| No answer in the wait | 504; the run goes on, and a late `respond` throws "no request waits for this event", which its log shows |
| `agentx serve` restarted while it waited | The connection closes; the event is still handled |

## Limits to settle

- **Time.** The request waits as long as its workflow's run may take: the workflow's `timeoutSeconds` in `workflows.json`, which the agent sets from what the run is expected to take, plus 5 s for the run to start. A responding workflow's `timeoutSeconds` is at most 60, so no caller waits more than 65 s: `create` refuses a longer one, and a run of a workflow changed since gets the 60 s wait. The web app's call to `agentx serve` waits a little longer than the webhook, so the page gets the 504's reason.
- **Size.** An answer is 1 MB of JSON at most, the API server's body limit.
- **Latency.** An event reaches a workflow through two loops that each look once a second, then a child process starts: up to about 2.5 s before the script runs. The router loop and the workflow runner should wake when a file lands in the inbox and when the queue gets an event (`fs.watch`, with the 1 s poll kept as the fallback), so a call waits on the script, not on the polls.
- **One run at a time per workflow**, as now: a responding workflow's calls queue behind each other, so ten viewers of a dashboard wait in line, each within its own wait. The skill says it, and that a responding workflow should answer in a second or two.
- **Abuse.** Each call runs a script, so a public page or URL can keep the agent busy. A page's calls already have 10 a minute per page and address. Add a cap on the requests that wait at once per agent, such as 20, past which a call gets 503 "busy, try again", and say in the skill that a responding workflow reads and answers, and leaves slow work to an event of its own.
- **Records.** Each call is still an event, in the inbox, the queue and the run's log, so a busy page makes many. Whether done events of responding webhooks are pruned sooner is a question for the queue.

## Changes

- **webhooks service**: `respond: "workflow"` in `create`; the waiting requests; the `respond` route; the cap; its doc's request steps and limits.
- **workflows**: `ctx.respond` in `WorkflowContext`; the runner's wake-up; the `workflows` doc.
- **events**: the router loop's wake-up; the events doc.
- **web app**: the page route passes the answer and waits up to the timeout; the bridge resolves to `{ ok, event, answer }`; the default template's comment shows a page that loads data on open; `web-app.md`.
- **skills**: `webhooks` (making one that answers), `workflows` (`ctx.respond`), `pages` (a page that shows live data).
- **tests**: an answer, a status, a run that fails, one that never answers, a timeout, a late answer, another agent's event, the cap, and a page's call in the browser.
- **CHANGELOG**: an Added line; a Breaking line for the page bridge's answer only if its shape changes for existing pages.

## Later: several runs of one workflow at once

Not in this task. A workflow would say `"parallel": n` in `workflows.json`, and its events run up to `n` at a time, out of order, within the runner's 4 runs in all. The queue needs no change: the runner's one process already holds the thread's lease, and may claim several of its events under it. The change is in `workflow-runner.ts`, about 40 lines: its runs are kept per event, not per thread; a thread is offered again while it has fewer than `n` runs; and its lease is given up when its last run ends. Then the `workflows` doc and skill, and tests for the order and the cap. A few hours.

## Open questions

- Whether a page's call to a responding webhook should be a GET-like read that the app may cache for a few seconds, for dashboards many people open.
- Whether `ctx.respond` should also take a file, such as a CSV export, or only JSON.
