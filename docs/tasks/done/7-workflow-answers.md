---
name: workflow-answers
title: A webhook answers its caller with what its workflow says, so a page or a service gets data back in the same request
description: A webhook's call was only delivered, and the caller got the event's id; a workflow that answers in the request lets a page show live data and lets an outside service get a reply. A workflow may run several of its events at once.
type: feature
priority: medium
status: done
modules: [coordinator-runtime/services, agent-runtime/workflows, agent-runtime/events, contract, web-app]
created: 2026-12-10
updated: 2026-12-10
---

A webhook's request was answered as soon as its event was in the agent's inbox, with `{ event }` or the fixed answer `respond` set. Nothing the agent did could reach that caller, so a page that wanted data had to be put again with the data in its HTML.

## What was built

- **`"respond": "workflow"`** on a webhook with a `workflow` holds the request until the run calls `ctx.respond({ status?, body? })`. `create` needs the workflow in `workflows.json` with a `timeoutSeconds` of 60 at most ([an answer from its workflow](../../architecture/coordinator-runtime/services/webhooks.md#an-answer-from-its-workflow)).
- **The wait** is the workflow's `timeoutSeconds` and 5 s for its run to start: the agent sets it from what the run is expected to take.
- **No answer:** 502 when the run fails or ends without one, which the workflow runner tells the webhooks service; 504 when the wait runs out. A late `ctx.respond` resolves to false and fails no run, so a caller that gave up cannot make the agent's runs fail.
- **20 requests wait at most** per agent; one more gets 503.
- **A page** gets `{ ok: true, event, status, answer }` from `agentx.webhook`; the default page template shows a page that loads data on open.
- **`parallel`** in `workflows.json` runs up to 4 of a workflow's events at once, out of order. The runner's process holds the thread while it has runs of it, and takes its next events under that hold.
- **Wake-ups:** the router watches the inbox's markers and wakes the workflow runner when it adds events; a run's end wakes it too. The 1 s polls stay as the fallback.
- **`workflows.json`'s reader** moved to `src/contract/workflows.ts`, as the coordinator reads a workflow's `timeoutSeconds` too.

## Later

- Whether a page's call to a responding webhook should be a read the app may cache for a few seconds, for dashboards many people open.
- Whether `ctx.respond` should take a file, such as a CSV export, or only JSON.
- A page has 10 calls a minute per page and address, which a page that loads a lot of data may reach.
