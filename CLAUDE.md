# CLAUDE.md

## Project

agentx is a meta harness around the [pi coding agent](https://github.com/earendil-works/pi). The `agentx` CLI creates projects that hold a Next.js full-stack app and Pi agents, runs each agent with only its own config, and gives each agent an event queue, its router, workflows and schedules. The project is built incrementally; [docs/](docs/README.md) records each component and every decision.

### Design goals

1. **Minimal, readable code.** A reader understands any file without jumping around. Prefer less code over more features. Every line traces to a requirement.
2. **The agent directory is the source of truth.** An agent's settings and MCP servers live in its `.pi/`, and everything else that lasts (system prompt, skills, extensions, router, workflows, schedules, webhooks) in its `.pi/knowledge/`, one source that the developer and the agent both write; all of it is checked in. agentx's Pi package comes from the agentx version the project pins, and `storage/` holds only state and working files. Nothing checked in is generated or changed when the agent starts.
3. **Use Pi as it is.** Configure Pi through its own mechanisms (`.pi/settings.json`, extensions, env vars, CLI flags). No forks, no patches, no copies of Pi config.
4. **One pinned Pi.** Agents run the Pi version that agentx depends on, never a global `pi`.

### Mental model

```
agentx (this repo, npm package `@cognisphere-sh/agentx`, command `agentx`)
  CLI        init-project, init-agent, remove-agent, upgrade-project, upgrade-agent, serve, dev, login, event deliver, remove-thread, server setup|start|restart|stop|status|logs
  templates  copied by the CLI into a user's project
  pi-package `src/agent-runtime/pi/pi-package`, loaded by Pi into every agent: system prompt extension and harness prompt, event queue extension, Composio extension (each thread's Composio tools, through the coordinator's Composio service, which makes the thread's session for the agent's Composio user id in agentx.json and holds the key, and its search answers, trimmed), skills extension (each skill a section with its version, read on every run), episode extension (episodes, each of Pi's runs, ended by a message with its id and the tokens it added, from the model's usage), context extension (folds of episodes the agent makes when a fold nudge after an episode asks and says how; Pi compacts by itself), memory extension (an index of every thread's episodes, `storage/memory/index.db`, which each session updates with its own file when a run settles, and the agent searches by keyword and reads back), services extension (the `service` tool, the model's calls to the coordinator's services, and the routes it may call, a section of the system prompt read on every run); its skills: the browser, Telegram, and how to write a router, a workflow, a schedule or a webhook, which the harness prompt names instead of explaining
  queue      an agent's event queue (SQLite), `src/agent-runtime/events/queue.ts`, used by the CLI, both runtimes and the event queue extension, which imports it from source
  runtime    always-running side. `src/agent-runtime`: everything that runs one agent, by function: `supervisor/` (the agent's process, with its AgentSupervisor), `events/` (the queue, sending, the EventRouter), `workflows/` (the WorkflowRunner), `functions/` (calling the router and workflows, and a workflow's one way out, `ctx.service`, its calls to the coordinator's services: sending, Composio, and the rest), `pi/` (starting Pi, the PiRunner, the pi-package), `browser/` (`agentx-browser`, the agent's browser command). `src/coordinator-runtime`: the coordinator that `agentx serve` runs, with an AgentManager per agent, `deliverEvent`, and its services (`services/`, one folder each, on one `Service` class), each with its config from agentx.json and the values its `"$NAME"`s name (`config-values.ts`): agentx's, always on, the relay, the scheduler, Composio, Telegram, the agents' webhooks and outside APIs, the last two with the secrets people submit for agents in a store each (`secret-store.ts`, `secret-page.ts`), and the project's own from `agentx/services/`, which agentx.json turns on

my-project/ (created by init-project)
  web/                  Next.js app; its own package
  agentx/              its own package, installed and deployed apart from web/; pins agentx
  agentx/agents/<agent>/  one Pi agent = one directory
    .pi/                the agent's definition; the agent's process adds agentx's Pi package
      settings.json mcp.json   Pi project config, the developer's alone and read-only to the agent; agentx's own settings for the agent are under `agentx` in settings.json
      knowledge/        the agent's knowledge, a folder per kind, which the developer and the agent both write; checked in
        system_prompt/*.md  the agent's prompt, a Pi section per file after the harness's; the harness's preamble replaces Pi's default
        skills/ extensions/ the agent's, apart from the Pi package's; loaded through the agent's settings
        router/event_router.ts   the event router; a new agent's sends every event to main
        workflows/      workflows.json and the scripts: workflows handle events without the model
        schedules/schedules.json   cron patterns that send the agent events
        webhooks/webhooks.json     the agent's webhooks, which the webhooks service keeps for it; their tokens are each machine's own
    .env                variables of the agent's own processes, such as a bucket's name; no secret, since the agent can read it; gitignored; the environment wins
    storage             a link to agentx/storage/<agent>/, the agent's gitignored runtime state: sessions/<thread>/ (a folder per thread), workspace/ (with workflow, router and webhook logs, inbox/, and browser/, its browser profiles), event_queue.db, heartbeat, schedule-state.json, coordinator.json (the coordinator's address and the agent's token for it),
                        memory/index.db (the index of its episodes)
  agentx/storage/      every agent's runtime state, a folder per agent, which each agent's storage links to (a mount in a sandbox later); the coordinator uses it directly, and keeps there `.api-secrets.json` and `.webhooks-secrets.json`, the secrets people submitted for the agents' own APIs and webhooks, each with its use, and `.webhook-tokens.json`, this machine's token of each webhook; gitignored
  agentx/agentx.json   all of the project's config, the same on every machine: the agents, each one's description and canSendTo, which agentx serve runs; `publicUrl`, `apiToken` and each service's config under `services`, with what it gives each agent, such as its Composio user id, triggers and toolkits, with each machine's values and every secret as `"$NAME"`
  agentx/.pi/          Pi's agent directory for all agents: login, Pi's state; gitignored
  agentx/.env          this machine's values of the variables agentx.json names, a commented-out line for each until it is set; no agent reads it; gitignored; the environment wins
  agentx/services/<name>/index.ts  the project's own coordinator services, written by its developer; on when agentx.json lists them
  deploy/check.sh setup.sh  the project's own steps, which agentx dev and agentx server run
```

- An agent is a directory. Running it means starting Pi with that directory as `cwd` and the project's `agentx/.pi` as Pi's agent directory (`PI_CODING_AGENT_DIR`).
- Pi reads config from only two places: its agent directory and `<cwd>/.pi/`. agentx uses `<cwd>/.pi/` for config and `agentx/.pi` for Pi's state.
- What reaches an agent is an event. Every event comes through the agent's inbox, `storage/workspace/inbox/` (a folder per event, with its files, and a marker per event that waits), and only its router adds events to its queue, `storage/event_queue.db`. Only the agent sends: every event, to itself too, is a call to the coordinator's relay (the model's `service` tool, a workflow's `ctx.service`), with the sending thread, which answers with the event's id or why it refuses. Only the host delivers, with the coordinator runtime's `deliverEvent`, the only code that writes an inbox: the coordinator, for what agents send (naming the agent by its token), schedules and Composio's webhook, and a person's `agentx event deliver`. `serve` and `event deliver` only call the coordinator runtime, and no runtime imports the CLI: it is the developer's alone, every command runs in the project root, `agentx/` or `agentx/agents/`, one about an agent takes its name, and one about a thread or an event of an agent names the agent with `--agent`. An event's thread decides who takes it: none, the router, which picks the thread (`.pi/knowledge/router/event_router.ts`, when it exists), else `main`; `workflow.<name>`, that workflow, a script listed in `.pi/knowledge/workflows/workflows.json`; `pass`, nobody, and it stays on the queue as `passed`; any other, Pi.
- A Pi thread is a folder of Pi sessions, `storage/sessions/<thread>/`, and its latest session goes on: the Pi runner passes the folder to Pi as `--session-dir`, with `--continue`. One process at a time holds a thread. No command opens a Pi session for a person: a person reaches an agent only through events, and tries a project with `agentx dev`; `agentx login` logs the project in to a model provider.
- Events reach a session through the event queue extension in it, which claims the thread's events, starts a run or steers them into one, settles them, and ends the session when its thread has no work.
- An agent runs as one process, which the coordinator starts in its directory: an `AgentSupervisor` with three loops. The `EventRouter` takes the inbox oldest first and adds each event to the queue, calling the router in a child process for each event without a thread. The `PiRunner` starts a Pi process in RPC mode for each Pi thread that has events, oldest event first, a limited number at a time; such a session ends itself when its thread is empty, and the runner touches an event only when the process ends with a failure. The `WorkflowRunner` runs each workflow event in a child process, one at a time per workflow, never retries, and reports a failure to a thread.
- `agentx serve` runs the coordinator: an `AgentManager` per agent starts its process, starts it again with a backoff, kills it when its heartbeat stops, and marks it failed after repeated restarts; the process ends with the coordinator. The coordinator owns the API server: its own routes report, start and stop the agents, and each service's routes are served under `/services/<name>/`; every route is declared with its access, `private` (the API token, held by the web app's server), `public` (`/health`, and webhooks, which check their caller) or `agent` (an agent of the project, with the token the coordinator makes for it at each start and writes to its `storage/coordinator.json`), and people sign in to the web app, never to the coordinator. An agent's processes call the agent routes with `callService`: the model's `service` tool, which reads the routes it may call in its prompt, and a workflow's `ctx.service`, which is its one way out, for sending, Composio and every other service; a call names the thread it comes from, and the workflow when one calls, which a route may answer; the service adds its credentials, so the agent holds none for them, and a file a call names must be inside the agent's directory or storage. Everything else the coordinator does is a service: a class with `onStart`, `routes` and `onStop`, which polls with `context.every`, gets its config (and the project's `publicUrl`) from agentx.json, with the value of each `"$NAME"` in it from the environment or `agentx/.env`, and is off, alone, when it fails to start, until `agentx serve` starts again. Services stop after the agents, the last started first. An agent's call to a service that is off answers why. The coordinator leaves every variable agentx.json names out of the environment of the agent processes it starts. The relay service's `send` route delivers each event an agent sends into the receiver's inbox, the sender's own too, with `agentX-FromAgent` and `agentX-FromThread`, when the sender's `canSendTo` in agentx.json allows it, or answers why not. The scheduler service fires each agent's schedules into its inbox, polling the schedule files. The Composio service is the agents' way to Composio: with the project's key, its `apiKey`, which no agent holds, it makes and keeps each thread's session for the user id and policy of the agent's entry in its config (`agents.<agent>`), runs a workflow's tools in it (`execute`), and passes the model's MCP requests on to it (`mcp/<session>`), only for a session of the calling agent's own; for an agent whose entry turns triggers on, it makes, lists and deletes the agent's triggers (`triggers/…`), always for the agent's own user id. It also takes Composio's webhook: at each start it points the Composio project's webhook subscription at itself, with `publicUrl`, and takes its secret from Composio, then checks each event's signature with it and delivers each trigger event to the agent whose user id it names, keyed by its `webhook-id`, with its data as `data.json`. The Telegram service sets the webhook of each listed agent's bot, by the `botToken` its entry names, and delivers the messages of the chats the agent lists, with their files, and taps on the buttons the agent put under its questions; the agent answers through the service's `bot/<method>` route, which calls any method of Telegram's Bot API as its bot, to those chats, with the token no agent holds. The api service calls the outside APIs agentx.json names under `services.api`, each with its base URL, its authentication (a bearer token, a header or an HMAC of the body, with the secret its `auth.secret` names) and each agent's scope, paths (exact or `<path>/*`) and methods; an agent adds an API of its own with the service's `request`, which gives a person a link, good once, to a page that shows the base URL, scope and authentication, and keeps the secret they submit with them in `agentx/storage/.api-secrets.json`; a call sends a JSON body, or a form with files from the agent's folders, signed over the bytes sent. The webhooks service takes each agent's webhooks, which the agent makes and keeps through the service's routes in `.pi/knowledge/webhooks/webhooks.json`, each a URL with a random token of this machine's, which the agent sets at an outside service with a Composio tool or an API of its own, and hears of again at a start when it is new on this machine: a request with the token goes to the workflow the webhook names, with its body and headers as files, and gets 200 once it is in the inbox; a webhook may check each request with a signing secret of its own, which a person submits through a link the agent asks for (a bearer token, a header or an HMAC), and set a fixed answer or a handshake's echo; without a check the token is the only one, so the workflow fetches what a request names through Composio before it acts. No agent sees a secret, and each is used for nothing but its use. The project's own secrets, every `"$NAME"` of agentx.json, are the developer's, in the environment or `agentx/.env`, never in a store. A project's own services, `agentx/services/<name>/index.ts`, have the same contract (`ServiceDefinition`, types from `@cognisphere-sh/agentx`, checked by shape; the package's one value is `callService`, with which a script an agent runs calls the services as the agent), start after agentx's, and run in the coordinator's process. Routers, workflows and services are `.ts`, which Node runs by stripping the types. The agent's browser is the agent-browser agentx pins, which the model runs with `agentx-browser` on one of its profiles, each a Chrome profile in `storage/workspace/browser/profiles/`, so a sign-in lasts. A workflow sends from its babysitter thread, which hears of everything about it. With a person's `agentx event deliver`, which delivers as it does, the coordinator is the only way into an agent from outside it; sandboxes come later.
- `agentx dev` runs a project on a laptop: it logs the person in for each agent with no model login, starting nothing without one, and asks for the keys the project lacks (`agentx serve` only logs a missing login), runs the project's `deploy/check.sh`, opens an ngrok tunnel whose address it gives the run as `AGENTX_PUBLIC_URL`, over `publicUrl`, the one variable it sets, and runs the coordinator and `next dev`. `agentx server` does it on an Ubuntu server: `setup` makes it ready, with Caddy for HTTPS (`/services/*` to the agents, the rest to the web app), Chrome and the project's `deploy/setup.sh`; `start` builds the web app beside the running one, in `.next-a` and `.next-b` in turn, and runs both as systemd user services.

What is built and what is planned: [docs/high_level_design.md](docs/high_level_design.md#status).

### Documentation

Docs are part of every change. A change is not done until the docs match the code, and nothing in them is stale or said twice.

| What | Where |
|---|---|
| Goals and mental models, briefly | this file |
| Overall design, components, flows, status | `docs/high_level_design.md` |
| A module's behavior, then its "Decisions" section | `docs/architecture/`, in the same hierarchy as `src/`: `cli/`, one `README.md` for all of it, and `agent-runtime/` and `coordinator-runtime/`, each with a `README.md`, and inside each a folder with a `README.md` for every independent module. Images and diagrams go in the module's folder |
| A small part of a module | a section in the module's README |
| How to use something | `docs/user_guides/` |
| Work on agentx, one file per task with YAML frontmatter, format in its README: not done yet in `backlog/`, finished in `done/` | `docs/tasks/` |
| Index of all of the above and of all decisions | `docs/README.md` |

After creating a module or sub-module:

1. Add its doc as above.
2. Add it to the tables in `docs/README.md`, and to the modules table and diagram in `docs/high_level_design.md`.
3. Update the status table in `docs/high_level_design.md`, this file's mental model if it changed, and the repository layout in `README.md`.

After any other change: update the docs it affects and delete what it made obsolete. The docs describe the design as it is. Do not leave history ("previously", "was removed", "superseded") anywhere in them, decisions included; git keeps how the design got there. The one exception is `docs/tasks/done/`: a finished task keeps its original plan and notes on how it was built, as `docs/tasks/README.md` describes.

Decisions: one short entry per choice of the current design, in the "Decisions" section of the affected module's README, as `<a id="dN"></a>` + `### DN. Title` + bullets **Problem**, **Decision**, **Why**, and **Rejected** or **Consequence** where they apply. **Rejected** lists only alternatives that were never the design. Numbers are global; take the next free number from `docs/README.md` and add the entry to its table. When a choice changes, rewrite its entry, or delete the entry and its row; a deleted number is not used again.

### Working on this repo

- Read [docs/high_level_design.md](docs/high_level_design.md) first, then the doc of the module you change.
- Check Pi's behavior in its source or docs (`node_modules/@earendil-works/pi-coding-agent`) before relying on it, and record what we rely on in [docs/architecture/agent-runtime/pi/](docs/architecture/agent-runtime/pi/pi-reference/README.md).
- Code: TypeScript, ESM, Node >= 24.12, tabs. One concept per file, a first-line comment saying what the file is for, a one-line doc comment on every export. Comments explain why, not what. No `any`, no inline imports. Exact dependency versions.
- After code changes: `pnpm run check`, and `pnpm test` when the queue, the agent's process, `agentx serve` or the Pi package changed. `pnpm run build` writes `dist/`, which the CLI runs from.
- Instructions, the CLI's hints and the docs use pnpm, and name the command itself (`agentx dev`), not a package script.
- Every change reaches `main` through a pull request from a branch of its own; merging one that raises `version` releases it ([develop agentx](docs/user_guides/develop_agentx.md#branches-pull-requests-and-releases)).
- Never commit unless asked.

---

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.
