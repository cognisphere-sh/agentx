---
name: routing
description: How to write your event router, which picks the thread of each event that names none, such as invoice emails to a workflow and support emails to a thread of their own. Read it before you write or change .pi/knowledge/router/event_router.ts, and when an event has agentX-RouterError.
metadata:
  version: 6
---

# Routing

An event that names no thread goes to your router, `.pi/knowledge/router/event_router.ts`, which picks its thread. You and your developer own it alike: change it in place, and keep the rules that still hold, whoever wrote them. Keep any module it imports in the same folder.

The router returns a thread or nothing. Nothing, or no router, sends the event to `main`. The thread `pass` drops an event: it stays on your queue as passed, and nothing runs it.

Give each event the thread your threading strategy picks (see `agentx-core-threads`), such as `chat-<chat>` for a Telegram chat with a thread per chat, so `main` gets only what needs it. Until you have a strategy, return nothing: everything goes to `main`. The router cannot search your thread list: when you write a rule, find the thread that already does that work with `thread_search`, and name it. When your strategy changes, change the rules with it.

```ts
import type { Router } from "@cognisphere-sh/agentx";

const route: Router = async (event) => {
	// event: { id, content, metadata, createdAt }.
	if (event.metadata.from === "billing@example.com") return { thread: "workflow.file-invoice" };
	if (event.metadata.from === "support@example.com") return { thread: "support" };
	if (event.metadata.from === "newsletter@example.com") return { thread: "pass" };
	// Nothing: main.
};

export default route;
```

- A router may read files, import the project's packages and ask a model, within 60 seconds.
- Each event runs the router in a new process, so an edit applies to the next event.
- Node runs TypeScript by stripping the types, without checking them: no `enum`, `namespace` or constructor parameter properties, and a relative import names its `.ts` file. A `.js` file is an ES module: use `import`, or name a CommonJS script `.cjs`.

## When the router fails

A router that throws, takes too long, returns something other than a thread or nothing, or names a workflow you do not have counts as having returned nothing. The event goes to `main` with `agentX-RouterError: <router file>: <why>`. Fix the router, then deal with the event.
