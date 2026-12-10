---
name: agent-service-blocks
title: Each agent's settings for each service sit in the agent's own block of agentx.json
description: An agent's Telegram bot, Composio account, db grants and every other service setting of its own move from services.<service>.agents.<name> into agents.<name>.services.<service>, so one block holds all of an agent, while services keeps what is the project's.
type: feature
priority: medium
status: done
modules: [coordinator-runtime, coordinator-runtime/services, cli, contract, agent-runtime/pi-package]
created: 2026-12-08
updated: 2026-12-10
---

# Each agent's settings for each service sit in the agent's own block of agentx.json

Built on 2026-12-08. The design: [an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks), and the config of each service that keeps something for one agent: [Telegram](../../architecture/coordinator-runtime/services/telegram.md#config), [Composio](../../architecture/coordinator-runtime/services/composio.md#config), [`api`](../../architecture/coordinator-runtime/services/api.md#config), [`db`](../../architecture/coordinator-runtime/services/db.md#config) and [`pages`](../../architecture/coordinator-runtime/services/pages.md#config).

## What was built

[#25](https://github.com/cognisphere-sh/agentx/pull/25), squashed into `4c139d3` on `main`. On its branch: `5f39fd1` the feature, `ec37e7e` the changelog link to #25.

- **The layout** in `agentx.json`: an agent's settings for a service are its block in its own entry, `agents.<agent>.services.<service>`. Its scope for an API is `agents.<agent>.services.api.<api>`, with `paths` and `methods`. `services.<service>` keeps what is the project's, such as Composio's API key, or an API's `baseUrl` and `auth`. The project template lists `composio`, `telegram`, `db` and `pages` with no `agents` key.
- **The gathering** (`src/coordinator-runtime/project/service-config.ts`):
  - `serviceConfig` gives each service `services.<service>` with `agents`, each agent's block for it; for `api`, each API gets its own. A service that `services` does not list gets `{}`. An `agents` key under `services.<service>`, or under `services.api.<api>`, throws, which leaves that service off.
  - `blocksNotRead` lists each block no service reads, which the coordinator logs at start.
- **The coordinator** makes each service's context inside its start: `ServiceRunner.start` takes a function, so a throw of the gathering leaves that service off, its routes answering 503 with why.
- **The services**, `api`, Composio, Telegram, `db` and `pages`, read `agents` as before. Their errors and answers name the new paths, such as `agents.main.services.db in agentx.json names an agent agentx serve does not run.`
- **The CLI**: `init-agent` writes the new agent's blocks for Composio and Telegram inside its entry, and lists both services under `services` when they are missing. The `.env` comments are made from the path, so they name the new one, such as `# The value of agents.main.services.telegram.botToken in agentx.json.`
- **`promptVars`**: `promptVars` of `AgentConfig` in `src/contract/agent-config.ts` is required, and the system prompt reads it with no default.
- **Skills**: `api` and `pages` name no old path. `pages` says the developer adds `"pages": {}` to the agent's `services`.
- **Docs**: the section "An agent's blocks" in `services.md`, the config of each service above, and the lines on `agentx.json` in the coordinator's runtime, `agents.md`, the CLI and the Pi package.
- **Tests**: the tests' configs moved to the new layout, most through a helper, `withServices` in `test/project.mjs`. A new test of the coordinator covers the gathering, the blocks logged and the old layout.

## Decisions

- **One entry holds all of an agent.** Its settings for a service are its block, `agents.<agent>.services.<service>`, and `services.<service>` keeps what is the project's. So a page for one agent's config can come later: [an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks).
- **The `api` service's blocks are per API**: `agents.<agent>.services.api.<api>` holds the agent's `paths` and `methods`, and `services.api.<api>` the API's `baseUrl` and `auth`: [`api` config](../../architecture/coordinator-runtime/services/api.md#config).
- **The services read their config as before.** The coordinator gathers `agents` from the blocks, for agentx's services and a project's own alike: [the contract](../../architecture/coordinator-runtime/services/services.md#the-contract) and [an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks).
- **Only a service that `services` lists gets the blocks**, agentx's too. A block for another service, or for an API that `services.api` does not list, is logged at start and not read: [an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks).
- **The relay, the scheduler, webhooks and the bucket keep nothing for one agent**, so a block for one of them is logged, listed or not: [an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks).
- **No backward compatibility.** Nothing reads the old layout, and `upgrade-project` moves nothing. An `agents` key under `services.<service>` or `services.api.<api>`, even `{}`, leaves that service off, and the log and its routes say where each entry goes: [an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks) and [an upgrade adds](../../architecture/cli.md#design).
- **Messages name the new paths**: the services' errors, such as `agents.main.services.db` for a block of an agent not run, and the start log's lines for a missing variable: [the agents a config names](../../architecture/coordinator-runtime/services/services.md#the-agents-a-config-names) and [`agentx.json`](../../architecture/coordinator-runtime/runtime.md#agentxjson).
- **`init-agent` writes a new agent's Composio and Telegram blocks in its entry**: [commands](../../architecture/cli.md#commands) and [Telegram's config](../../architecture/coordinator-runtime/services/telegram.md#config).
- **To stop one agent, take its entry out of `agents`.** Its blocks go with it, so no service is left naming it: [how each agent is](../../architecture/coordinator-runtime/agents.md#how-each-agent-is).
- **`agent.json` always has `promptVars`**, so the agent reads it with no default: [`agent.json`](../../architecture/contract.md#agentjson) and [values](../../architecture/agent-runtime/pi-package.md#values).

## Changes from the plan

- **An old-layout key turns its service off.** The plan said only that nothing reads the old layout. Built: such a key, even `{}`, leaves its service off and says where each entry goes. Projects made before have such keys, so their developer is told what to move, rather than the services running with no agent's settings.
- **Only a listed service gets blocks.** The plan gave each service `agents` from the blocks. Built: one rule for agentx's services and a project's own, a service that `services` lists, and for an API, one that `services.api` lists; a block for any other is logged, not read. So `init-agent` also lists `composio` and `telegram` under `services`, and the move by hand keeps each service's entry, `{}` when it holds nothing else.
- **"Services do not change" held for how they read their config**, not for their words or checks: their errors and answers name the new paths, and their checks that `agents` is an object went, as the coordinator gives an object or none.
- **More than the docs changed their words**: the `api` and `pages` skills, with their versions raised, and the CHANGELOG's lines of #23 and #24, not yet released, no longer name the old paths.
- **Not in the plan:** a block for the relay, the scheduler, webhooks or the bucket is logged as not read, whether `services` lists it or not.

## Migration

- **New projects** get the layout from `init-project` and `init-agent`.
- **Every project made before** has an `agents` key, `{}` at least, under `composio` and `telegram`, and under `db` and `pages` when it has them. So `agentx serve` leaves those services off until the key is gone, and the `api` service too when an API under `services.api` has `agents`. `upgrade-project` moves nothing: it adds missing keys and removes none. By hand, in `agentx/agentx.json`:
  1. Move each `services.<service>.agents.<agent>` to `agents.<agent>.services.<service>`, and each `services.api.<api>.agents.<agent>` to `agents.<agent>.services.api.<api>`.
  2. Delete each `agents` key under `services`. Keep the service's entry, `{}` when it holds nothing else: a block for a service that `services` does not list is not read.
  3. Start `agentx serve` again. Its log should have no line with `is no longer read` or `is not read`.
- **A project's own service**, in `agentx/services/`, finds its agents' blocks in `config.agents`, where it found its own `agents`. An `agents` key in its entry under `services` leaves it off too: move those entries to blocks the same way.
- **The comments in `agentx/.env`** keep the old paths, such as `services.telegram.agents.main.botToken`: `upgrade-project` and `init-agent` add a line only for a variable the file lacks. They are only comments; fix them by hand.
- **An agent** changes nothing: the coordinator writes its `agent.json`, with `promptVars`, at each start.

## Verification

- `pnpm run check`, and `pnpm test`, 170 tests, on Node 26.0.0 and on 26.13.1: all 170 pass with Postgres 15, and 166 without it, which skips its 4 tests. They cover:
  - each service's `agents` from the blocks, each API's its own, and a project's own service's;
  - the blocks logged as not read: for a service or an API not listed, for webhooks and the bucket, and a `services` in an agent's entry that is not an object;
  - an `agents` key under a service or an API turning that service off, saying where to move the entries, and the service's routes answering 503 with why;
  - `init-agent`'s blocks, and `upgrade-project` keeping the blocks and naming their paths in the `.env` comments;
  - an `agent.json` with no values: no section for them in the prompt.
- **By hand**, on a fresh project from the built CLI, with two agents, under `agentx serve` with a fake model:
  - `db`, `pages`, `api` with two APIs, and Composio and Telegram against fakes, each worked only for the agents with a block, and webhooks and the bucket were used too;
  - missing variables were logged by their new paths, and blocks nothing reads were logged;
  - an old-layout key turned its service off with the message;
  - `upgrade-project` left `agentx.json` byte for byte as it was.
- A search for the old paths across the docs, skills, templates, CLI hints, messages and tests.
- **Not checked:** the real Composio and Telegram, and a real model; a project made before, moved by hand, as the checks ran on a fresh one.

## Follow-ups

- A page in the web app that shows or edits one agent's config, which this layout was made for. It is not built, and has no backlog task yet.
- An `agents` key under the relay's, the scheduler's, webhooks' or the bucket's entry turns that service off, saying to move the entries to blocks, which are then logged as not read. No template wrote one ([an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks)).
- A block of an agent that `agentx serve` does not run leaves its service off, for every agent ([limits](../../architecture/coordinator-runtime/services/services.md#limits)).

## Original plan

The developer's request: "in agentx.json would it be better to have service config at agent level. Each agent has it's own config block for each service? So that in future we can create agent level config page." They agreed to it, without the config page, and asked for it to be built beside the [web-app-access task](4-web-app-access.md).

Today an agent is split across `agentx.json`: `agents.<name>` holds its description, `canSendTo`, `env`, `promptVars` and `runner`, and each `services.<service>.agents.<name>` holds what that service keeps for it, such as its Telegram bot and chats, its Composio user id and toolkits, and its `db` grants.

### Plan

1. **The layout.** `agents.<name>.services.<service>` holds the agent's settings for that service, as `services.<service>.agents.<name>` does now. The `api` service, whose agents are listed per API, `services.api.<api>.agents.<name>`, gets `agents.<name>.services.api.<api>`, the agent's `paths` and `methods` for that API; `services.api.<api>` keeps the API's `baseUrl` and `auth`. `services.<service>` keeps only what is the project's, such as Composio's API key or the bucket's URL and keys. An agent with no block for a service has none of it, as now.
2. **Services do not change.** The coordinator gives each service the config it gets today: `services.<service>`, with `agents` gathered from each agent's block. agentx's services and a project's own, in `agentx/services/`, read it as they do.
3. **The CLI.** `init-agent` writes the new agent's service blocks inside its entry. The `.env` lines' comments name the new paths.
4. **`promptVars` without a fallback.** `agent.json`, which the coordinator writes at each start, always has `promptVars`: the agent reads it with no default for a file written before.
5. **Docs**, **tests** and a **CHANGELOG** line under Breaking Changes, saying how to move the blocks by hand. Nothing reads the old layout, and `upgrade-project` does not move it: no change needs to be backward compatible yet.

After the [Postgres task](2-postgres.md), which also changes how the `db` and `pages` services read their config. Not in this task: a page in the web app that shows or edits an agent's config, which is a task of its own, as `agentx.json` is in git and its secrets stay in `agentx/.env`.
