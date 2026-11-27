---
name: composio-service
title: Make each agent's Composio triggers
description: The Composio service, which already takes Composio's webhook and is the agents' way to Composio's tools, makes the triggers declared for each agent, with the project's key, which no agent holds.
type: feature
priority: none
status: idea
modules: [coordinator-runtime/services/composio, agent-runtime/agent, agent-runtime/pi/pi-package/composio]
created: 2026-11-13
updated: 2026-11-27
---

# Make each agent's Composio triggers

Part 2 of the [Composio service](../../architecture/coordinator-runtime/services/composio/README.md). Built of the service: its webhook ([part 1](../done/5-composio-webhook.md)), and the agents' sessions, tools and MCP requests through it, with the project's key ([agent-secrets](agent-secrets.md), [D122](../../architecture/coordinator-runtime/services/composio/README.md#d122)). What remains is the triggers.

## The triggers

A Composio trigger makes Composio send an event when something happens in a service, such as a new email in a mailbox. Its webhook (part 1) brings each event to the agent whose Composio user id the trigger was made for, and the agent's [router](../../architecture/agent-runtime/events/README.md) decides what it becomes. Part 2 makes the triggers.

### How triggers are made

Through Composio's trigger API, with a key that has the **Triggers** permission, or by hand with Composio's CLI (`composio dev triggers create`); the dashboard turns triggers on and off. A session gives the model no way. In a check on 2026-11-13, agentx's default session had no trigger tool. With Composio's own `composio` toolkit turned on, the session's search found `COMPOSIO_ENABLE_TRIGGER`, but running it was refused: "Cannot execute meta tool COMPOSIO_ENABLE_TRIGGER directly".

The same check, with a full project key and Gmail's `GMAIL_NEW_GMAIL_MESSAGE`:

- `POST /api/v3.1/trigger_instances/{slug}/upsert` with `user_id` and `trigger_config` makes the trigger on the user id's connected account for the toolkit, and answers 201 with `trigger_id`, `type` and `fallback_reason`. The same config again answers 200 with the same id, and turns the trigger back on if it was off. Another config makes a second trigger and leaves the first running. A user id with no account for the toolkit gets 404, code 1810.
- `GET /api/v3.1/trigger_instances/active` lists triggers, each with its `user_id`, `connected_account_id` and config, the config's defaults filled in. `PATCH /api/v3.1/trigger_instances/manage/{id}` with `{"status": "disable"}` turns one off, and `DELETE` on the same path deletes it.

### Where the key lives

A Composio key belongs to the whole Composio project, and no key can be limited to one user id. A trigger call names any user id, or only a trigger id, and the key accepts it. All agents of a project share one Composio project, each with its own user id. So a key that can make triggers can make, change or delete any agent's triggers, or send their events elsewhere with `egress_url`.

- No agent holds a Composio key: `COMPOSIO_API_KEY` is the coordinator's, in `agent-x/.env`, and the Composio service adds it to the agents' calls ([D122](../../architecture/coordinator-runtime/services/composio/README.md#d122)).
- Pick: **that key, with Triggers added to its permissions**. The Composio service always sends the agent's own user id.
- Rejected: tools in agentx's Pi package that call the trigger API with that key. The key would be in the agent's process by design, so even sandboxes could not keep it from the agent. agentx would also own tools over Composio's REST API, which [D40](../../architecture/agent-runtime/pi/pi-package/composio/README.md#d40) avoids.
- Rejected: a command the developer runs to make triggers. The key would move to laptops, and nothing would turn triggers back on after a person reconnects an account.

### Who declares an agent's triggers

The coordinator makes Composio match a list of triggers for each agent. The list can come from:

1. **The developer**, under `agentx.composio.triggers` in the agent's `.pi/settings.json`, checked in. Every environment gets the same triggers, and no model can add event costs.
2. **The agent's knowledge** (pick), in `.pi/knowledge/composio_triggers/composio_triggers.json`: one list that the agent and its developer own alike, as every kind of knowledge, with no copy of an entry overriding another ([D35](../../architecture/agent-runtime/agent/README.md#d35)). Either can start watching something, the agent when a person asks, as it keeps its router and workflows. The coordinator still sends only the agent's user id, a slug and a config, so the agent reaches nothing beyond its own triggers. The agent finds trigger types and their configs in the toolkit pages of Composio's docs.

### Plan

1. **Declarations**, keyed by a name the developer or the agent picks:

   ```json
   {
   	"support-email": { "slug": "GMAIL_NEW_GMAIL_MESSAGE", "config": { "labelIds": "INBOX" } }
   }
   ```

   `config` is the trigger's config in Composio's names, as `GET /api/v3.1/triggers_types/{slug}` describes it. agentx adds `user_id` and sends nothing else, so no declaration can set `egress_url`. Composio puts the trigger on the user id's first active account for the toolkit.
2. **The coordinator makes Composio match** the declarations of each agent that has any, in the Composio service that also takes its webhooks, so the two share the trigger ids: in `onStart`, before it takes events; for every such agent on each `composio.connected_account.activated` event, which names no user id that Composio still supports; and when the agent's file changes, which it checks every 5 s with `context.every`.
   - Each declared trigger is upserted with the agent's `user_id`. Without an account for the toolkit, the call fails, the coordinator logs it, and the next match tries again. Two names that get the same trigger id are one trigger, because Composio fills in a config's defaults, so the coordinator logs the second name and skips it. An answer with `type: "poll"` is logged with its `fallback_reason`.
   - The agent's other active triggers are turned off, not deleted, so a mistake can be undone in Composio's dashboard, and declaring the old config again turns it back on. The coordinator lists them with `user_ids` set to the agent's, follows `next_cursor`, and turns off only those whose own `user_id` is the agent's. A changed config makes a new trigger, so this is how the old one stops. If any upsert of the agent failed, this match turns off nothing: a failed upsert returns no id, and a declared trigger would look undeclared.
   - An agent with no declarations keeps the triggers its user id has. An empty list turns them all off.
   - When Composio refuses one of the agent's declarations, the coordinator adds an event for the agent with the name and Composio's answer, so the agent learns of it.
   - The coordinator keeps each trigger id it got back, with its agent, name and connected account, in memory. An event whose trigger id it does not know is added as the webhook adds any event, without waiting. After the answer, the coordinator matches that agent once more, once per unknown id.
   - Without the coordinator's Composio key, or with Composio out of reach, `serve` logs it and starts anyway. Events are still delivered, and the next match tries again.
3. **Events of declared triggers** carry `trigger-name: <name>` in their metadata, so a router can tell them apart. The trigger id also finds the agent when an event's `user_id` is null.
4. **Composio's other events.** The subscription also sends `composio.trigger.disabled` (Composio turned a trigger off, for example because the account's login expired), `composio.connected_account.expired` and `composio.connected_account.activated`, all V3 only. Their `data` names a trigger or an account by `data.id`, and the user id in the two account events is one Composio marks as going away. So the coordinator finds the agent by the trigger ids and connected accounts it knows from matches and from earlier events, and adds the first two as events for that agent, so its router can tell a person. The third starts a match, which turns triggers back on once a person has reconnected the account: Composio does not.
5. **Tests.** The fake Composio gets the trigger routes. For an agent that declares a trigger: `serve` upserts it with the agent's user id; another active trigger of that user id is turned off, but not when an upsert fails, and a trigger of another user id is left alone; a changed config turns the old trigger off; a declaration the agent adds to its file is upserted; an event of the declared trigger carries its name; an `expired` event for its account reaches the agent; an `activated` event upserts again. An agent without declarations keeps its triggers. A change of triggers keeps each thread's Composio session, since it is not in the settings.
6. **Check against Composio by hand**, through `serve`, with a scoped key that has only Triggers read and write: a Gmail trigger declared in an agent's knowledge, and an email that reaches its router. It settles what the 2026-11-13 check left open: whether such a key can upsert, list, turn off and delete; whether `user_ids` filters the list (two user ids, each with triggers); whether reconnecting an account keeps its id; what the three lifecycle events carry; and whether Composio's dashboard can choose the subscription's events.
7. **Docs.** The agent doc's knowledge table and [customize an agent](../../user_guides/customize_an_agent.md); a triggers section and decisions in the Composio doc; the coordinator's doc; the harness prompt (the agent's declarations); the server guide. The guide says:
   - Create the coordinator's key in Composio's dashboard (Settings, API Keys; the docs give no other way): `COMPOSIO_API_KEY` with Triggers read and write beside its session permissions.
   - Add the three events to the webhook subscription. If the dashboard cannot choose events, that takes one `PATCH /api/v3.1/webhook_subscriptions/{id}` with all four in `enabled_events`, made by hand with a key that has Webhooks write.
   - A trigger the coordinator logs as `poll` keeps polling until it is deleted by hand once; the next match then makes it again, realtime where Composio can.

### To decide

- **Who declares triggers**: above.
- **The other triggers of an agent with declarations.** Turned off (pick), so the declarations are the whole truth and a changed or removed declaration stops its old trigger. Left alone, every change of config would leave a trigger running.

### Costs

- From Composio's pricing page (composio.dev/pricing/platform, 2026-11-13), for accounts made since 2026-08-15; older accounts keep their plan until 2026-12-31. Composio bills each trigger event it delivers to the webhook. Its Hobby plan includes 50,000 a month, at most 10,000 of them from Composio-managed apps, and then pauses. On Pro, a polling event costs twice a realtime one.
- Gmail triggers are realtime since 2026-11-12 with Composio's own Gmail app: in the check, a new trigger answered `type: webhook` and its event came 23 s after the email, though the trigger type still says `poll`. A trigger made before that keeps polling until it is deleted and made again, because an upsert keeps an existing trigger and its type. Polling triggers check every 2 minutes by default.
- Every trigger event of an agent goes through its router, and a message costs a model run, so a broad trigger such as every email of a mailbox is cheaper with a router or a workflow that drops what the agent does not need.

### Known limits

- Until sandboxes, an agent can read the coordinator's key the way it reads any file or process of its OS user, such as `agent-x/.env`.
- A declaration cannot choose among an agent's accounts for one toolkit: the trigger goes on the first active one, which may not be the one its session uses.

### Decisions to record when built

- An agent's triggers are declared in its knowledge, which it and its developer own alike, and the coordinator makes Composio match them for the agent's user id.
- The coordinator's Composio key, with Triggers, is never passed to the agent's process.
