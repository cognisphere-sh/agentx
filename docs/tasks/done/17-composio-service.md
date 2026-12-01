---
name: composio-service
title: Let agents make their Composio triggers through the Composio service, and give each agent's Composio an entry in agentx.json
description: The Composio service makes, lists and deletes an agent's triggers for its own user id when the agent's entry allows it, and each agent's Composio user id, triggers switch and session policy move from its settings to that entry.
type: feature
priority: none
status: done
modules: [coordinator-runtime/services/composio, agent-runtime/agent, agent-runtime/pi/pi-package/composio, cli]
created: 2026-11-13
updated: 2026-11-28
---

# Let agents make their Composio triggers through the Composio service, and give each agent's Composio an entry in agentx.json

## What was built

- **The trigger routes** of the Composio service (`composio-triggers.ts`, routes in `composio.ts`): `triggers/types`, a toolkit's trigger types with each one's config schema, without Composio's long instructions and payload; `triggers/create`, an upsert with the agent's own user id and the config, and nothing else a call says; `triggers/list`, the agent's triggers page by page, those Composio turned off among them; `triggers/delete`, after finding the trigger among the agent's own. A slug or an id that goes into a path must be a word. An agent whose entry leaves triggers off gets 403 with where they are turned on; `create` warns when the service has no `webhookSecret`.
- **Each agent's entry** in the service's config, `services.composio.agents.<agent>`: `userId`, `triggers` and `session` (`composio-agents.ts`), read and checked when `agentx serve` starts. The sessions, the trigger routes and the webhook take the agent's user id and policy from it; `composio-user-id.ts`, which read the user id from the agent's `.pi/settings.json` at each request, is gone. The webhook finds the agent among the entries.
- **One call to Composio's REST API** (`composio-api.ts`), which the sessions and the triggers share.
- **The CLI:** `init-agent` writes the entry, `{ "userId": "<agent>@<project>", "triggers": false, "session": { "toolkits": { "enable": [seven toolkits] } } }`; `remove-agent` deletes it with the agent's Telegram entry; `upgrade-project` moves a listed agent's `agentx.composio` of an earlier agentx, with its user id, into the entry. The agent template's settings have no `composio`; the project template's `services.composio` has `agents`.
- **The harness prompt** (`6-external-services.md`): a Composio trigger is the first way to hear of what happens in a service, when Composio has one and the agent may make it.
- One commit, on the branch `agent-service-routes`.

## Decisions

- [D131](../../architecture/coordinator-runtime/services/composio/README.md#d131): an agent makes its own triggers through the service, when its entry allows it.
- [D38](../../architecture/coordinator-runtime/services/composio/README.md#d38): the user id is written into the agent's entry in agentx.json by `init-agent`; moved from the Pi package's Composio doc to the service's.
- [D76](../../architecture/coordinator-runtime/services/composio/README.md#d76): each agent's entry names its toolkits; moved the same way.
- [D36](../../architecture/agent-runtime/agent/README.md#d36): an agent's settings hold what its own process reads; what a service gives it is in that service's config.
- [D39](../../architecture/agent-runtime/pi/pi-package/composio/README.md#d39), [D40](../../architecture/agent-runtime/pi/pi-package/composio/README.md#d40), [D71](../../architecture/coordinator-runtime/services/composio/README.md#d71), [D122](../../architecture/coordinator-runtime/services/composio/README.md#d122) and [D100](../../architecture/cli/README.md#d100) are rewritten for the entry, the SDK's size today and the upgrade's move.

## Changes from the plan

- **The agent makes its triggers through routes, and Composio keeps them.** The plan had the agent or its developer declare triggers in the agent's knowledge, and the coordinator make each environment's Composio project match them, with Composio's lifecycle events. Its developer asked for the agent to make triggers through the service, an ability turned on per agent in the service's config. Nothing is checked in, so another environment's Composio project has none of an agent's triggers until the agent makes them there.
- **Triggers are off for each agent until its developer turns them on**, `triggers` in its entry, since every event is billed.
- **The agent's Composio moved out of its settings**, at its developer's choice: the user id and the session policy are in the entry beside the switch, written by `init-agent`. A change applies when `agentx serve` starts again, as for every service's config.
- **`triggers/types`** gives the agent each trigger type's config schema, where the plan sent it to the toolkit pages of Composio's docs.
- **Not built:** Composio's other events (`composio.trigger.disabled`, `composio.connected_account.*`) and turning a trigger back on after a person reconnects its account; the agent sees a turned-off trigger in `triggers/list` and makes it again.
- **No Composio SDK**: the calls stay `fetch` ([D40](../../architecture/agent-runtime/pi/pi-package/composio/README.md#d40)). The SDK would take about 80 of the service's 505 lines, and bring 4.9 MB of dependencies, camelCase names for a policy written in Composio's REST names, and its own errors.

## Migration

- Run `agentx upgrade-project`. It moves each agent's `agentx.composio`, for an agent `agentx.json` lists and with a user id, from its `.pi/settings.json` to `services.composio.agents.<agent>`, with `"triggers": false`. The user id moves as it is, so the agent keeps its connected accounts. An agent that is not listed, or settings without a user id, stay as they are.
- A change to an agent's toolkits, policy or switch applies when `agentx serve` starts again.
- An entry for an agent `agentx serve` does not run, or two agents with one user id, leave the Composio service off, and the coordinator says why. `remove-agent` deletes the agent's entry.
- To let an agent make triggers: `"triggers": true` in its entry, Composio's Triggers permissions on the project's key, and the project's webhook set up ([Composio's events](../../user_guides/run_on_a_server.md#composios-events)).
- Taking `telegram` out of an agent's toolkits, from [agent-service-routes](../backlog/agent-service-routes.md), is now done in its entry.
- It breaks projects, so the release raises the minor version.

## Verification

- `pnpm test`, 135 tests: the trigger routes against the fake Composio, which lists one item a page: types without the long fields; a create that sends only the agent's user id and config, whatever the call says; the same trigger again; Composio's refusal; the list with a turned-off trigger, without another agent's; a delete of another agent's trigger refused; slugs and ids that would leave the path refused before any call; an agent with triggers off refused. The entry's checks. A webhook event with no user id, with an agent that has no entry, is ignored. `init-agent`'s entry, `remove-agent` deleting it, and `upgrade-project` moving an earlier agent's settings.
- By hand on 2026-11-27, with a full project key and a user id with Gmail connected: the REST calls with `curl` (upsert 201 and then 200, its refusals for no account, an unknown slug and a bad config; the list's filters and `show_disabled`; a second delete answering 410), and the built trigger functions: Gmail's types 2.5 KB in place of 10.7 KB; create, the same again, list; another user id neither lists nor deletes the trigger; delete. The Composio project was left with no triggers.

## Follow-ups

- A live run through `agentx serve`: an agent with triggers on makes a Gmail trigger when a person asks, and an email reaches its router.
- Which of Composio's key permissions the trigger calls need, with a scoped key.
- The same triggers in every environment, and Composio's lifecycle events: [the service's known limits](../../architecture/coordinator-runtime/services/composio/README.md#known-limits).

## Original plan

Part 2 of the [Composio service](../../architecture/coordinator-runtime/services/composio/README.md). Built of the service: its webhook ([part 1](5-composio-webhook.md)), and the agents' sessions, tools and MCP requests through it, with the project's key ([agent-secrets](../backlog/agent-secrets.md), [D122](../../architecture/coordinator-runtime/services/composio/README.md#d122)). What remains is the triggers.

### The triggers

A Composio trigger makes Composio send an event when something happens in a service, such as a new email in a mailbox. Its webhook (part 1) brings each event to the agent whose Composio user id the trigger was made for, and the agent's [router](../../architecture/agent-runtime/events/README.md) decides what it becomes. Part 2 makes the triggers.

#### How triggers are made

Through Composio's trigger API, with a key that has the **Triggers** permission, or by hand with Composio's CLI (`composio dev triggers create`); the dashboard turns triggers on and off. A session gives the model no way. In a check on 2026-11-13, agentx's default session had no trigger tool. With Composio's own `composio` toolkit turned on, the session's search found `COMPOSIO_ENABLE_TRIGGER`, but running it was refused: "Cannot execute meta tool COMPOSIO_ENABLE_TRIGGER directly".

The same check, with a full project key and Gmail's `GMAIL_NEW_GMAIL_MESSAGE`:

- `POST /api/v3.1/trigger_instances/{slug}/upsert` with `user_id` and `trigger_config` makes the trigger on the user id's connected account for the toolkit, and answers 201 with `trigger_id`, `type` and `fallback_reason`. The same config again answers 200 with the same id, and turns the trigger back on if it was off. Another config makes a second trigger and leaves the first running. A user id with no account for the toolkit gets 404, code 1810.
- `GET /api/v3.1/trigger_instances/active` lists triggers, each with its `user_id`, `connected_account_id` and config, the config's defaults filled in. `PATCH /api/v3.1/trigger_instances/manage/{id}` with `{"status": "disable"}` turns one off, and `DELETE` on the same path deletes it.

#### Where the key lives

A Composio key belongs to the whole Composio project, and no key can be limited to one user id. A trigger call names any user id, or only a trigger id, and the key accepts it. All agents of a project share one Composio project, each with its own user id. So a key that can make triggers can make, change or delete any agent's triggers, or send their events elsewhere with `egress_url`.

- No agent holds a Composio key: `COMPOSIO_API_KEY` is the coordinator's, in `agentx/.env`, and the Composio service adds it to the agents' calls ([D122](../../architecture/coordinator-runtime/services/composio/README.md#d122)).
- Pick: **that key, with Triggers added to its permissions**. The Composio service always sends the agent's own user id.
- Rejected: tools in agentx's Pi package that call the trigger API with that key. The key would be in the agent's process by design, so even sandboxes could not keep it from the agent. agentx would also own tools over Composio's REST API, which [D40](../../architecture/agent-runtime/pi/pi-package/composio/README.md#d40) avoids.
- Rejected: a command the developer runs to make triggers. The key would move to laptops, and nothing would turn triggers back on after a person reconnects an account.

#### Who declares an agent's triggers

The coordinator makes Composio match a list of triggers for each agent. The list can come from:

1. **The developer**, under `agentx.composio.triggers` in the agent's `.pi/settings.json`, checked in. Every environment gets the same triggers, and no model can add event costs.
2. **The agent's knowledge** (pick), in `.pi/knowledge/composio_triggers/composio_triggers.json`: one list that the agent and its developer own alike, as every kind of knowledge, with no copy of an entry overriding another ([D35](../../architecture/agent-runtime/agent/README.md#d35)). Either can start watching something, the agent when a person asks, as it keeps its router and workflows. The coordinator still sends only the agent's user id, a slug and a config, so the agent reaches nothing beyond its own triggers. The agent finds trigger types and their configs in the toolkit pages of Composio's docs.

#### Plan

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

#### To decide

- **Who declares triggers**: above.
- **The other triggers of an agent with declarations.** Turned off (pick), so the declarations are the whole truth and a changed or removed declaration stops its old trigger. Left alone, every change of config would leave a trigger running.

#### Costs

- From Composio's pricing page (composio.dev/pricing/platform, 2026-11-13), for accounts made since 2026-08-15; older accounts keep their plan until 2026-12-31. Composio bills each trigger event it delivers to the webhook. Its Hobby plan includes 50,000 a month, at most 10,000 of them from Composio-managed apps, and then pauses. On Pro, a polling event costs twice a realtime one.
- Gmail triggers are realtime since 2026-11-12 with Composio's own Gmail app: in the check, a new trigger answered `type: webhook` and its event came 23 s after the email, though the trigger type still says `poll`. A trigger made before that keeps polling until it is deleted and made again, because an upsert keeps an existing trigger and its type. Polling triggers check every 2 minutes by default.
- Every trigger event of an agent goes through its router, and a message costs a model run, so a broad trigger such as every email of a mailbox is cheaper with a router or a workflow that drops what the agent does not need.

#### Known limits

- Until sandboxes, an agent can read the coordinator's key the way it reads any file or process of its OS user, such as `agentx/.env`.
- A declaration cannot choose among an agent's accounts for one toolkit: the trigger goes on the first active one, which may not be the one its session uses.

#### Decisions to record when built

- An agent's triggers are declared in its knowledge, which it and its developer own alike, and the coordinator makes Composio match them for the agent's user id.
- The coordinator's Composio key, with Triggers, is never passed to the agent's process.
