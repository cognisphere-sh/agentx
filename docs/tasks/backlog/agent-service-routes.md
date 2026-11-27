---
name: agent-service-routes
title: Let agents call the coordinator's services, and move sending, Telegram and outside APIs onto those calls
description: Each service declares routes an agent may call, with a token the coordinator makes per agent; sending an event, the Telegram Bot API and outside APIs with a secret go through them, so an agent holds no credential for them.
type: feature
priority: none
status: in-progress
modules: [coordinator-runtime, coordinator-runtime/services/relay, coordinator-runtime/services/telegram, coordinator-runtime/services/api, agent-runtime/events, agent-runtime/functions, agent-runtime/agent, cli]
created: 2026-11-26
updated: 2026-11-27
---

# Let agents call the coordinator's services, and move sending, Telegram and outside APIs onto those calls

## Notes while building

Built, with its docs (D114 to D117; D48, D60 and D72 rewritten; D61 and D77 gone): the `agent` access and each agent's token in `storage/coordinator.json`, `callService`, the model's `service` tool ([agent-secrets](agent-secrets.md)), `ctx.service`, the relay's `send` route in place of the outbox, Telegram's `bot/<method>` route in place of the Composio connection, and the `api` service. `pnpm test` covers each against fakes of Telegram and of an outside API.

Left before done:

- A live run: a real bot through `bot/<method>` (a message, an album, a topic), and a real API through `api`. ntf-agentx is moved onto both on its branch `agent-service-routes`, and runs once it pins an agentx version with this change.
- The release: this change breaks projects (below), so it raises the minor version.

Migration, for a project made before this change:

1. Nothing an agent sends waits any more: the model's send, its `service` tool with `relay` and `send` ([agent-secrets](agent-secrets.md)), and a workflow's send need `agentx serve` or `agentx dev` running, and fail at once without it. A send the relay refuses throws in the workflow, where it came back as an event before. `storage/workspace/outbox/` is not read; delete it.
2. Telegram: the agent answers with its `service` tool, `telegram` and `bot/<method>` (the `telegram` skill, version 4), and a workflow with `ctx.service("telegram", "bot/<method>", …)`. Take `telegram` out of the agent's Composio toolkits, `session.toolkits.enable` in its entry under `services.composio.agents` in agentx.json once `agentx upgrade-project` has moved it there ([composio-service](../done/17-composio-service.md)), a prompt's or skill's mention of Composio's Telegram tools out of the agent's knowledge, and `COMPOSIO_COORDINATOR_API_KEY` out of `agentx/.env`. The bot's Composio account, alias `agentx-telegram-…`, may be deleted in Composio.
3. A secret an agent's workflows used for an outside API moves to `agentx/.env` as `API_SECRET_<NAME>`, with the API under `services.api` in agentx.json and `"secret": "$API_SECRET_<NAME>"` in its `auth`; the workflow calls `ctx.service("api", "<name>", { path, body })`.

## Why

An agent's processes hold credentials they should not need. Pixel (ntf-agentx) has its bot's token and a product gateway's secret in its `.env`, because its workflows call both directly; the model's shell can read them. The coordinator already holds such secrets for its services, but an agent can reach a service only by leaving an event in its outbox, which gives no answer back.

The aim: an agent's runtime is exposed to as few credentials as possible, ready for sandboxes. Composio stays the general connector, with the agent's own session-only key. Everything else that needs a credential is a call to a service, which adds the credential.

## Plan

1. **Agent routes.** A route's access may be `agent`, next to `private` and `public`. At each start the coordinator makes a random token per agent and writes it, with its own address, to `storage/coordinator.json` in the agent's storage. An `agent` route gets the caller from the token, never from the request. `GET /agent/routes` lists the routes an agent may call.
2. **One client.** `callService(agentRoot, service, route, body)` in the agent runtime reads that file and POSTs. The model uses it as its `service` tool, with the routes listed in its prompt; a workflow as `ctx.service(service, route, body)`.
3. **Sending is a call.** The relay gets `POST /services/relay/send`: it checks the event as it checked an outbox's, delivers it into the receiver's inbox and answers with its id, or with why it refuses. A workflow's `ctx.service` calls it, and the model with its `service` tool. The outbox and the relay's polling go. The inbox stays files: there events must outlive a restart.
4. **Telegram sends through the service.** `POST /services/telegram/bot/<method>` calls the Bot API as the calling agent's bot: any method but those that would move or read the bot's updates, to the chats the agent lists, with files given as paths in the agent's directory. The Telegram skill teaches it. The service no longer connects the bot in Composio, and `COMPOSIO_COORDINATOR_API_KEY` goes.
5. **Outside APIs.** An `api` service: `services.api` in agentx.json names APIs, each with its base URL, how it authenticates (a bearer token, a header, or an HMAC of the body) with a secret from `agentx/.env`, and the paths each agent may call. `POST /services/api/<api>` makes the call and answers with the API's status and body.

Then ntf-agentx: the desk's Telegram calls and its product gateway calls move to `ctx.service`, and Pixel's `.env` keeps no secret ([agent-secrets](agent-secrets.md) moves `COMPOSIO_API_KEY` to the coordinator).

## Not in this task

- **Webhooks through the service, and secrets a person submits**: [agent-secrets](agent-secrets.md).
- **Composio triggers** are [their own task](../done/17-composio-service.md), which added agent routes to the Composio service.
- **Composio's tools and the model's login** still use credentials the agent can read. A model proxy belongs with sandboxes.
- **Per-environment config** (`agentx.dev.json`, an agent's variables in its prompt) is a separate proposal.
