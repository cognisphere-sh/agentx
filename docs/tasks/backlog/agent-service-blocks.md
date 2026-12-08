---
name: agent-service-blocks
title: Each agent's settings for each service sit in the agent's own block of agentx.json
description: An agent's Telegram bot, Composio account, db grants and every other service setting of its own move from services.<service>.agents.<name> into agents.<name>.services.<service>, so one block holds all of an agent, while services keeps what is the project's.
type: feature
priority: medium
status: in-progress
modules: [coordinator-runtime, coordinator-runtime/services, cli]
created: 2026-12-08
updated: 2026-12-08
---

# Each agent's settings for each service sit in the agent's own block of agentx.json

The developer's request: "in agentx.json would it be better to have service config at agent level. Each agent has it's own config block for each service? So that in future we can create agent level config page." They agreed to it, without the config page, and asked for it to be built beside the web-app-access task.

Today an agent is split across `agentx.json`: `agents.<name>` holds its description, `canSendTo`, `env`, `promptVars` and `runner`, and each `services.<service>.agents.<name>` holds what that service keeps for it, such as its Telegram bot and chats, its Composio user id and toolkits, and its `db` grants.

## Plan

1. **The layout.** `agents.<name>.services.<service>` holds the agent's settings for that service, as `services.<service>.agents.<name>` does now. The `api` service, whose agents are listed per API, `services.api.<api>.agents.<name>`, gets `agents.<name>.services.api.<api>`, the agent's `paths` and `methods` for that API; `services.api.<api>` keeps the API's `baseUrl` and `auth`. `services.<service>` keeps only what is the project's, such as Composio's API key or the bucket's URL and keys. An agent with no block for a service has none of it, as now.
2. **Services do not change.** The coordinator gives each service the config it gets today: `services.<service>`, with `agents` gathered from each agent's block. agentx's services and a project's own, in `agentx/services/`, read it as they do.
3. **The CLI.** `init-agent` writes the new agent's service blocks inside its entry. The `.env` lines' comments name the new paths.
4. **`promptVars` without a fallback.** `agent.json`, which the coordinator writes at each start, always has `promptVars`: the agent reads it with no default for a file written before.
5. **Docs**, **tests** and a **CHANGELOG** line under Breaking Changes, saying how to move the blocks by hand. Nothing reads the old layout, and `upgrade-project` does not move it: no change needs to be backward compatible yet.

After the [Postgres task](postgres.md), which also changes how the `db` and `pages` services read their config. Not in this task: a page in the web app that shows or edits an agent's config, which is a task of its own, as `agentx.json` is in git and its secrets stay in `agentx/.env`.
