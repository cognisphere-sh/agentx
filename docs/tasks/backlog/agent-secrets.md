---
name: agent-secrets
title: Secrets a person submits for an agent's APIs and webhooks, and sending and Composio through service calls
description: An agent asks the api or webhooks service for a secret with what it is for; a person submits it on a page of that service, which keeps it and uses it only for that; webhooks are made through the webhooks service and can check a signature and answer; an agent's API is the scope the person saw.
type: feature
priority: none
status: in-progress
modules: [coordinator-runtime, coordinator-runtime/services/webhooks, coordinator-runtime/services/api, coordinator-runtime/services/relay, coordinator-runtime/services/composio, agent-runtime/events, agent-runtime/functions, agent-runtime/pi/pi-package/composio, cli]
created: 2026-11-27
updated: 2026-11-27
---

# Secrets a person submits for an agent's APIs and webhooks, and sending and Composio through service calls

Builds on [agent-service-routes](agent-service-routes.md).

## Notes while building

Built, with its docs (D118 to D121, D127 to D130; D101 to D103 rewritten): a store per service for the secrets people submit (`secret-store.ts`) and one page and one way to ask (`secret-page.ts`); the api service's `request`, `list` and `delete`, an agent's own API scoped to a base URL, paths and methods, and calls with a body and files; the webhooks service's agent routes with `verify`, `respond` and `secret`, each webhook's token per machine in storage, and an event on `main` when a webhook's URL is new or changed. `agentx webhook` is gone, and the webhooks skill is version 8. `test/coordinator.test.mjs` covers each: a link opened twice and used once, another webhook's secret, a path or a method out of scope, a form signed over its bytes, another agent's secret, an agent's secret named as an API of `agentx.json`, and a new address telling of each webhook's URL.

Built after that, with its docs (D45, D48, D60 and D68 rewritten): sending as a plain call to the relay's `send` route, with `agentx event send` gone and the calling thread on every agent call (`agentx-thread`, `request.thread`). The workflows skill is version 6. The project's secrets stay in `agentx/.env` ([D121](../../architecture/coordinator-runtime/README.md#d121), [config-values](../done/16-config-values.md)).

Also built: a call says what is missing. An agent's call to a service that is off answers why. A secret of the project's own services is the developer's, in `agentx/.env`: no agent asks for one.

Built last, with its docs (D122, D123; D39, D40, D41 and D43 rewritten, D82 gone): Composio through the coordinator, with the Composio service's `session`, `execute` and `mcp/<session>` routes, the project's `COMPOSIO_API_KEY` in `agentx/.env`, and the coordinator's secrets left out of the agents' processes; and a workflow's one contract, `ctx.service`, with `ctx.send` and `ctx.composio` gone. The skills are workflows 7, schedules 4 and webhooks 5. Composio's MCP address was checked on 2026-11-27: it takes only POST, and answers each one whole.

Built after that, with its docs (D124, D125; D28 gone): the model's `service` tool and the `agentx-services` section of its prompt, in the Pi package's services extension, with no `agentx service` command: the CLI is the developer's, and no process of an agent runs it; and no `agentx chat`: every Pi session is the Pi runner's, a person tests with `agentx dev`, and logs in with `agentx login`.

Built after that, with its docs (D45 and D46 rewritten): the CLI as the developer's alone. No `agentx run`: an agent runs only as the process the coordinator starts. `agentx login`, `agentx event deliver` and `agentx remove-thread` run in the project root, `agentx/` or `agentx/agents/`, the last two with `--agent <name>`. The package exports `callService`, for a script an agent runs.

Left before done: a live run of an agent's Composio tools through the coordinator, and a live run with a real service's signed webhook and a real API's key, each submitted through its link, and a webhook's URL set again through an API of the agent's after a new address.

Migration, for a project made before this change:

1. `agentx webhook create|list|rotate|delete` is the `webhooks` service's routes `create`, `list`, `rotate` and `delete`, called with the `service` tool (the `webhooks` skill, version 6). A prompt or a skill of the agent's own that names the command needs the same change.
2. `.pi/knowledge/webhooks/webhooks.json` keeps each webhook's config; a `token` in it is not read. At its first start, each webhook gets a URL of this machine's, and an event on `main` asks the agent to set it at the service that calls it. A webhook with `verify` needs its signing secret again: the webhooks service's route `secret`.
3. The api and webhooks services are always on ([D126](../../architecture/coordinator-runtime/README.md#d126)), and each asks a person for its agents' secrets itself; asking needs `publicUrl`. An agent's own API is asked for again with the api service's `request`, with `baseUrl`, and `paths` and `methods` when it needs fewer than all.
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

1. **Secrets kept by the service that uses them.** The api and webhooks services each ask a person for their agents' secrets: a link at the project's public address, good once and for a day, to a page that shows the agent, the description and the use, where the person submits the value. Each service keeps its secrets in a file of its own in `agentx/storage/`, outside every agent's storage, with their use, and tells the agent's thread. `list` and `delete` show names and uses, never values.
2. **Webhooks through the service.** `agentx webhook` goes; the webhooks service gets the agent routes `create`, `secret`, `list`, `rotate` and `delete`. A webhook may have `verify` (a bearer token, a header, or an HMAC-SHA256, with its own signing secret) and `respond` (a fixed status and body, or an echo of a field of the body or of the query, for a handshake). Its config is in `webhooks.json`; its URL's token is each machine's own, in storage, and the agent hears at start of each URL that is new or changed, to set it where its service calls it, through Composio or an API of its own.
3. **APIs an agent adds.** The agent asks for an API's secret with its scope: a base URL, the paths below it, the methods and how it authenticates, which the person sees. `POST /services/api/<name>` calls it within that scope, with a JSON body and files from the agent's folders. An API of agentx.json wins on the same name, with the paths and methods it lists for the agent, and takes its secret only from `agentx/.env`; an agent's takes it only from that agent's stored secrets.
4. **Sending is a plain call.** `agentx event send` goes: the model sends with its `service` tool, `relay` `send`. Every agent call names the thread it comes from, so the relay names the sending thread and a service tells the thread that asked for a secret.
5. **The project's secrets are the developer's.** A service's config names them as `"$NAME"`, from the environment or `agentx/.env` ([config-values](../done/16-config-values.md)); no agent asks for one.
6. **A call says what is missing.** A call to a service that is off answers why and what to ask for.
7. **Composio through the coordinator.** The Composio service makes each thread's session and passes the model's MCP requests and a workflow's tools on with the project's key; no agent holds one.
8. **One contract for workflows.** `ctx.service` only: sending and Composio are calls to the relay and the Composio service.

## Not in this task

- **An answer the agent computes** for a webhook, which holds the request open until a workflow answers.
- **A helper for a project's own service to call an API.** The package exports types only.
- **Composio's triggers**: the [Composio task](../done/17-composio-service.md).
