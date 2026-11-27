---
name: agent-secrets
title: Secrets a person submits, in one store, webhooks and sending through service calls, and APIs an agent adds
description: An agent asks for a secret with what it is for; a person submits it on a page of the coordinator, which keeps it and uses it only for that; webhooks are made through the webhooks service and can check a signature and answer; an agent's secret for an API is an API it can call.
type: feature
priority: none
status: in-progress
modules: [coordinator-runtime, coordinator-runtime/services/secrets, coordinator-runtime/services/webhooks, coordinator-runtime/services/api, coordinator-runtime/services/relay, coordinator-runtime/services/composio, agent-runtime/events, agent-runtime/functions, agent-runtime/pi/pi-package/composio, cli]
created: 2026-11-27
updated: 2026-11-27
---

# Secrets a person submits, in one store, webhooks and sending through service calls, and APIs an agent adds

Builds on [agent-service-routes](agent-service-routes.md).

## Notes while building

Built, with its docs (D118 to D120; D101 to D103 rewritten): the secret store and the `secrets` service with its page, the webhooks service's agent routes with `verify` and `respond`, an agent's own APIs in the api service with `method`, and `query`, `type` and `jsonBody` in the API server. `agentx webhook` is gone, and the webhooks skill is version 4. `test/coordinator.test.mjs` covers each: a link opened twice and used once, a secret for another webhook, a path that leaves the base URL, another agent's secret, and an agent's secret named as an API of `agentx.json`.

Built after that, with its docs (D121; D45, D48, D60 and D68 rewritten): sending as a plain call to the relay's `send` route, with `agentx event send` gone and the calling thread on every agent call (`agentx-thread`, `request.thread`); and the one store, with the project's secrets beside the agents', a request without `use` for a secret the project lacks, and the restart of the services that declare it. The workflows skill is version 6. `test/coordinator.test.mjs` covers an API of agentx.json without its secret, the request, the restart, the next start from the store, and `agentx/.env` winning.

Also built: a call says what is missing. An agent's call to a service that is off answers why, and names the secret the agent may ask a person for; one to a service that is not turned on says how a person turns it on.

Built last, with its docs (D122, D123; D39, D40, D41 and D43 rewritten, D82 gone): Composio through the coordinator, with the Composio service's `session`, `execute` and `mcp/<session>` routes, the project's `COMPOSIO_API_KEY` in `agentx/.env`, and the coordinator's secrets left out of the agents' processes; and a workflow's one contract, `ctx.service`, with `ctx.send` and `ctx.composio` gone. The skills are workflows 7, schedules 4 and webhooks 5. Composio's MCP address was checked on 2026-11-27: it takes only POST, and answers each one whole.

Built after that, with its docs (D124, D125; D28 gone): the model's `service` tool and the `agentx-services` section of its prompt, in the Pi package's services extension, with no `agentx service` command: the CLI is the developer's, and no process of an agent runs it; and no `agentx chat`: every Pi session is the Pi runner's, a person tests with `agentx dev`, and logs in with `agentx login`.

Built after that, with its docs (D45 and D46 rewritten): the CLI as the developer's alone. No `agentx run`: an agent runs only as the process the coordinator starts. `agentx login`, `agentx event deliver` and `agentx remove-thread` run in the project root, `agentx/` or `agentx/agents/`, the last two with `--agent <name>`. The package exports `callService`, for a script an agent runs.

Left before done: a live run of an agent's Composio tools through the coordinator, and a live run with a real service's signed webhook, a real API's key, and a Telegram bot's token submitted through the link.

Migration, for a project made before this change:

1. `agentx webhook create|list|rotate|delete` is the `webhooks` service's routes `create`, `list`, `rotate` and `delete`, called with the `service` tool (the `webhooks` skill, version 6). A prompt or a skill of the agent's own that names the command needs the same change.
2. `.pi/knowledge/webhooks/webhooks.json` and every webhook's URL work as they are.
3. To let an agent ask for secrets, add `"secrets": {}` under `services`, with `"api": {}` for the APIs it adds.
4. `agentx event send …` is the `service` tool with `relay`, `send` and `{"to"?, "event": {"content", "threadId"?, …}, "files"?}` (the harness prompt, and the `workflows` skill, version 8). A prompt, a skill or a script of the agent's own that runs the command needs the same change.
5. An API of agentx.json without its secret no longer turns the api service off: a call to it is refused, and says how to ask for the secret.
6. Move `COMPOSIO_API_KEY` from each agent's `.env` to `agentx/.env`: one key for the project, with Session management and Session tool execution. An agent has Composio's tools only while `agentx serve` or `agentx dev` runs.
7. In a workflow, `ctx.send(content, opts)` is `ctx.service("relay", "send", { event: { content, threadId, key, metadata, isSilent }, to, files })`, which answers `{ id }` and adds no `source` to the metadata; `opts.agent` is `to`. `ctx.composio(tool, args)` is `ctx.service("composio", "execute", { tool, arguments: args })`, which answers `{ data }` (the `workflows` skill, version 7).
8. The model calls a service with its `service` tool (`service`, `route`, `body`), as the `telegram` (version 4), `webhooks` (6) and `workflows` (8) skills say. A prompt or a skill of the agent's own that names `agentx service call` needs the same change. A script of the agent's that ran the command imports `callService` from `@cognisphere-sh/agentx`, or becomes a workflow, which calls with `ctx.service`.
9. `agentx chat` is gone. Log in with `agentx login [<provider>]` in the project, and talk to an agent through its events, under `agentx dev`. A prompt, a script or a README that names `agentx chat` needs the change.
10. `agentx run` is gone: run the project with `agentx dev` or `agentx serve`. `agentx event deliver` and `agentx remove-thread` run in the project and need `--agent <name>`; a `--file` path is from where you stand. A README or a deploy script that runs them in an agent's directory needs the change.
11. A script an agent runs calls a service with `callService` from `@cognisphere-sh/agentx`: `await callService(process.cwd(), service, route, body, { thread }?)`.
12. The project's `agent-x/` folder is `agentx/`. Rename it with `git mv agent-x agentx`, and the paths that name it: the root `package.json` scripts, `.gitignore`, `deploy/` scripts and the README. On a server, run `agentx server setup` and `agentx server start` again, for Caddy and the systemd units. Pi continues a thread's session only when the session was made in the same folder, so give each session the new path, or every thread starts a new session: in `agentx/storage/`, `sed -i '1s#/agent-x/agents/#/agentx/agents/#' */sessions/*/*.jsonl` (on macOS, `sed -i ''`).


An agent meets services nobody set up for it: an API with a key, a webhook that signs its requests. Today the key would have to go into the agent's hands, or a developer has to edit agentx.json and `agentx/.env`. The agent should be able to ask a person for the secret without ever seeing it, and the coordinator should use it only where the person agreed.

## Plan

1. **The secret store and the secrets service.** An optional service, `secrets`. An agent calls `request` with a name, a description and the secret's use: an API (an https base URL and how it authenticates) or one of its webhooks. The service answers with a link at the project's public address, good once and for a day. The page shows the agent, the description and the use; the person submits the value. The coordinator keeps it in `agentx/storage/.secrets.json`, outside every agent's storage, with its use, and tells the agent's thread. `list` and `delete` show names and uses, never values. One lookup gives a value, and only for the use it was submitted for.
2. **Webhooks through the service.** `agentx webhook` goes; the webhooks service gets the agent routes `create`, `list`, `rotate` and `delete`. A webhook may have `verify` (a bearer token, a header, or an HMAC-SHA256, with a secret of the store submitted for that webhook) and `respond` (a fixed status and body, or an echo of a field of the body or of the query, for a handshake). A webhook keeps its token in `webhooks.json`: the agent must know the URL to set it anyway, and live URLs stay.
3. **APIs an agent adds.** A secret submitted for an API is an API of that agent: `POST /services/api/<name>` calls any path below the base URL the person saw, with the authentication they saw. An API of agentx.json wins on the same name, and takes its secret only from the project's secrets; an agent's takes it only from that agent's stored secrets. A call may name its method.
4. **Sending is a plain call.** `agentx event send` goes: the model sends with its `service` tool, `relay` `send`. Every agent call names the thread it comes from, so the relay names the sending thread and the secrets service tells the thread that asked.
5. **One store.** The store holds the project's secrets too. A service gets its secrets from the environment, `agentx/.env` and the store. An agent asks for one the project lacks by its variable; once it is submitted, the services that declare it start again.
6. **A call says what is missing.** A call to a service that is off, or not turned on, answers why and what to ask for.
7. **Composio through the coordinator.** The Composio service makes each thread's session and passes the model's MCP requests and a workflow's tools on with the project's key; no agent holds one.
8. **One contract for workflows.** `ctx.service` only: sending and Composio are calls to the relay and the Composio service.

## Not in this task

- **An answer the agent computes** for a webhook, which holds the request open until a workflow answers.
- **A helper for a project's own service to call an API.** The package exports types only.
- **Composio's triggers**: the [Composio task](composio-service.md).
