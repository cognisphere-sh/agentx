---
name: schedules
description: How to make yourself act at set times with schedules, cron patterns that send you events, and how to poll a service on a schedule to learn what is new in it. Read it before you write or change .pi/knowledge/schedules/schedules.json, and when an event says a schedule was skipped or did not fire.
metadata:
  version: 10
---

# Schedules

A schedule sends you an event at the times a cron pattern names. Schedules are listed by name in `.pi/knowledge/schedules/schedules.json`. You and your developer own every entry alike: change or pause one in place, whoever wrote it.

```json
{
	"daily-report": { "cron": "0 9 * * 1-5", "content": "Write the daily report.", "threadId": "reports" },
	"monthly-invoices": { "cron": "0 8 1 * *", "threadId": "workflow.file-invoices", "metadata": { "month": "last" } }
}
```

- `cron`: five fields (minute, hour, day of month, month, day of week), or six with seconds first, in your time zone.
- `content`: the event's text. A schedule whose `threadId` is `workflow.<name>` may leave it out and give the workflow its parameters in `metadata`.
- Optional: `threadId` (the thread your threading strategy picks, such as `reports`, or `workflow.<name>`; without it, your router picks), `metadata`, `isSilent`, `isActive` (`false` pauses it), `fireOnce` (fires at the next match, then never again), and `catchUp` (`true` sends one late event for fires missed while the harness was down; without it they are skipped).

## Be ahead

Do not wait to be asked. When you see a future need, schedule it as you see it:

- **Once**, with `fireOnce`: a deadline coming up, a follow-up when someone has not answered, a renewal, a check that a task got done.
- **Recurring**: a need that comes back, such as a weekly summary for a person or a monthly check of an account.

Send it to a workflow when a check decides whether you are needed, such as whether the answer came: it sends you an event only when you are. Send it to the thread it belongs on when it always needs you. Tell the person what you scheduled.

## When they fire

Schedules fire only while the project runs under `agentx serve`. A change to the file applies within a second, and a changed entry counts from the time of the change. Its events have `agentX-Schedule: <name>`.

## Poll a service

To learn what is new in a service, check it on a schedule. The schedule runs a workflow (the `workflows` skill), which lists the newest items with a Composio tool and sends an event for each, keyed by the item's id. A key sent before adds nothing, so each item reaches you once, however often a poll sees it, and the workflow keeps no state. When the service can call a URL when something happens, a webhook is quicker and costs nothing between events (the `webhooks` skill).

```json
{ "poll-orders": { "cron": "*/10 * * * *", "threadId": "workflow.poll-orders" } }
```

```ts
import type { Workflow } from "@cognisphere-sh/agentx";

const run: Workflow = async (event, ctx) => {
	// The tool's name, arguments and answer are the service's: find them first, as the `composio` skill says, or run it once.
	const { data } = (await ctx.service("composio", "execute", { tool: "SHOP_LIST_ORDERS", arguments: { limit: 20 } })) as { data: { orders: { id: string }[] } };
	for (const order of data.orders) await ctx.service("relay", "send", { event: { threadId: "orders", key: `order:${order.id}`, content: `New order ${order.id}.` } });
};

export default run;
```

Each poll is a tool call, so poll no more often than you need. A failed run is reported to you each time, so catch an error that the next poll gets past, such as a timeout, and print it instead of throwing.

## When a schedule breaks

A broken entry is skipped, and the rest still fire. A file that is not valid JSON skips them all. A fire that could not be put into your inbox did not fire. Each time, an event on `main` says why, once for each problem. Fix the entry or the file; the fix applies within a second.

A schedule for a workflow you do not have still fires: each fire is an event that fails with "workflow not found", told on `main`. Write the workflow, or take the schedule out.
