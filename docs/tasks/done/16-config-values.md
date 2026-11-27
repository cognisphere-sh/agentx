---
name: config-values
title: Keep all config in agentx.json, with each machine's values and every secret as "$NAME", and run agentx's services always
description: agentx.json holds every setting of a project, the same on every machine, and names its deployment values and secrets as "$NAME", whose values each machine's agentx/.env holds; agentx's services are always on, and a new project has the config and a placeholder for every value they need.
type: feature
priority: none
status: done
modules: [coordinator-runtime, coordinator-runtime/services/composio, coordinator-runtime/services/telegram, coordinator-runtime/services/api, coordinator-runtime/services/webhooks, cli, cli/deploy, cli/project]
created: 2026-11-27
updated: 2026-11-27
---

# Keep all config in agentx.json, with each machine's values and every secret as "$NAME", and run agentx's services always

## What was built

- **Values** (`src/coordinator-runtime/config-values.ts`): `variableOf`; `resolved`, which reads a `"$NAME"` in objects, not in lists; `configVariables`, each variable `agentx.json` names, once, with where it is; `envValues`, from the environment and `agentx/.env`; `publicUrl(agentX)`. The coordinator logs each variable without a value at start, once, and the services do not.
- **The coordinator** gives each service its config with its values in place, starts every one of agentx's services, leaves every variable `agentx.json` names out of the agents' processes, reads `apiToken` from the environment and `agentx/.env`. A service that is off stays off until `agentx serve` starts again.
- **The service contract** has no `secrets`; a project's service that lists them is refused.
- **The services:** Composio's `apiKey` and `webhookSecret`; Telegram's `botToken` per agent, an agent without one having no bot, alone; the api service's `auth.secret` as the secret itself. The agents' own secrets are kept with their use by the services that use them, the api and webhooks services.
- **The CLI:** the templates' `agentx.json` and `env`; `init-agent` lists the agent's Telegram bot and adds a line to `agentx/.env` for each variable; `remove-agent` takes out the agent's Telegram entry; `upgrade-project` names an earlier `agentx.json`'s secrets with `"$NAME"` and adds the lines; `agentx dev` and `agentx server` ask for the variables the services' config names, make the one `apiToken` names, and read `publicUrl` through `config-values.ts`.
- **The harness prompt** (`6-external-services.md`) and the `webhooks` skill, version 8, send an agent to the api service for an API's key and to the webhooks service for a webhook's signing secret, and say no more of a service that is not turned on.

## Decisions

- [D68](../../architecture/coordinator-runtime/README.md#d68): `agentx.json` holds all config, and names each machine's values and every secret as `"$NAME"`.
- [D109](../../architecture/coordinator-runtime/README.md#d109): `AGENTX_PUBLIC_URL` gives one run its own public address, over `publicUrl` and the variable it names.
- [D121](../../architecture/coordinator-runtime/README.md#d121): each service keeps its agents' secrets in a store of its own; the project's are the developer's, in `agentx/.env`.
- [D126](../../architecture/coordinator-runtime/README.md#d126): agentx's services are always on.
- D110 is gone: no service lists its secrets.

## Changes from the plan

- **Placeholders** in `agentx/.env` are commented out, `# NAME=`, so that `agentx dev` asks for each once and a skipped one, written empty, is not asked again.
- **Telegram** keeps going without an agent's token, so a new agent, which `init-agent` lists, turns no other agent's bot off. It needs `publicUrl` only once an agent has a token.
- **A project's secrets** are not asked for through an agent. A first build let an agent ask a person for a value in its own entry under `agents`, or an API's secret that listed it, kept in the store and restarting the services that named it; it was taken out, so every `"$NAME"` comes from the environment or `agentx/.env` alone, and only the agents' own secrets are kept for them. A service that is off stays off until `agentx serve` starts again.
- **The secrets service** went with this change: the api service asks for and keeps its agents' own APIs' secrets, with a scope of paths and methods and calls that may send files, and the webhooks service each webhook's signing secret, each in a store of its own (`secret-store.ts`) with one page (`secret-page.ts`). A webhook's token is each machine's own, in `agentx/storage/.webhook-tokens.json`, and the agent hears of each new URL at a start ([D118](../../architecture/coordinator-runtime/README.md#d118), [D121](../../architecture/coordinator-runtime/README.md#d121), [D127](../../architecture/coordinator-runtime/services/api/README.md#d127) to [D130](../../architecture/coordinator-runtime/services/webhooks/README.md#d130)). A `webhooks.json` that holds tokens is read without them, so each such webhook gets a new URL and the event.
- **`COMPOSIO_BASE_URL`** stays a variable of the coordinator's environment, a test hook, not config.
- **The web app's own config** is left to [web-app-api](../backlog/web-app-api.md).

## Migration

- Run `agentx upgrade-project`. It names each Telegram bot's token as `"$TELEGRAM_BOT_TOKEN_<AGENT>"` and each API's `auth.secret` as `"$API_SECRET_<X>"`, adds `apiToken` and `services.composio`, and adds a commented-out line to `agentx/.env` for each variable it lacks. Values set in `agentx/.env` keep working.
- A literal `publicUrl` keeps working; `"$AGENTX_PUBLIC_URL"`, with the address in the server's `agentx/.env`, lets each machine have its own.
- A project's own service that lists `secrets` is refused: name each in its config as `"$NAME"`, and read it from `context.config`.
- Without `apiToken` in `agentx.json`, private routes answer 503.
- `AGENTX_PUBLIC_URL` no longer reaches the agents' processes; nothing of agentx's read it there.

## Verification

- `pnpm test`: the values of a service's config, one without a value left out; what `agentx dev` asks for; a value that a service's config names comes from `agentx/.env` alone, never from the store; Telegram without a token; a project's service that lists `secrets`; the variables left out of an agent's environment; `upgrade-project` on an earlier `agentx.json`, twice.
- By hand: `init-project` and `init-agent` from the built CLI, and `agentx serve` on the new project, which starts with each service saying what it lacks; `upgrade-project` on a copy of ntf-agentx's `agentx.json` with dummy values, twice.

## Follow-ups

- The web app's address of the coordinator and its API token: [web-app-api](../backlog/web-app-api.md).

## Original plan

### The goal

A new project has the config and a placeholder for every value agentx's services need. Application config is the same everywhere; deployment values (dev, test, prod) and secrets are `$NAME` references in the config file, set as environment variables.

### The steps

1. A `"$NAME"` in `agentx.json` is a variable, from the environment, `agentx/.env` or the store; the coordinator resolves a service's config before it starts it.
2. Services read their secrets from their config; the contract's `secrets` goes, for agentx's services and a project's own.
3. agentx's services are always on, each off alone without what it needs.
4. The templates: `agentx.json` with `publicUrl`, `apiToken` and each service's config; `agentx/.env` with a placeholder for each; `init-agent` adds the agent's bot and its placeholder.
5. `upgrade-project` moves an earlier project's config to `"$NAME"`.
6. `agentx serve` and `agentx dev` set no variable but the tunnel's address.
