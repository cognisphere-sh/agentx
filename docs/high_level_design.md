# High-level design

agentx is a meta harness around the [pi coding agent](https://github.com/earendil-works/pi). It creates projects that hold a Next.js app and Pi agents. It runs each agent with only its own config, and gives each agent an event queue, a router, workflows and schedules. Its goals and mental model are in [CLAUDE.md](../CLAUDE.md#design-goals).

Not goals: many tenants, a UI for agents, custom model providers.

## Project structure

What `agentx init-project` and `agentx init-agent` make, and who writes each part. Checked in means the developer's, except an agent's `.pi/knowledge/`, which the agent writes too; the rest is gitignored.

```
my-project/
  web/                          Next.js app, its own package (checked in)
  deploy/check.sh setup.sh      the project's own steps, which agentx dev and agentx server run (developer, checked in)
  agentx/                      its own package, which pins agentx (checked in)
    agentx.json                 all config, the same on every machine: the agents, description and canSendTo of each, which agentx serve runs; publicUrl,
                                apiToken and the services' config, with each machine's values and every secret as "$NAME" (developer)
    .env                        this machine's values of the variables agentx.json names, such as AGENTX_API_TOKEN, which no agent reads (developer, gitignored)
    services/<name>/index.ts    the project's own coordinator services, on when agentx.json lists them (developer, checked in)
    .pi/                        Pi's agent directory for all agents: login and Pi's state (Pi, gitignored)
    agents/<agent>/             one agent
      .pi/                      its definition (checked in)
        settings.json mcp.json  Pi's config; agentx's settings under `agentx` (developer; read-only to the agent)
        knowledge/              its knowledge, a folder per kind (developer and agent)
          system_prompt/ skills/ extensions/
          router/event_router.ts  picks the thread of an event that has none
          workflows/            workflows.json and its scripts, which handle events without the model
          schedules/schedules.json  cron patterns that send the agent events
          webhooks/webhooks.json    its webhooks, without their tokens, kept through the webhooks service
      .env                      variables of its own processes, no secret (developer, gitignored)
      storage                   link to agentx/storage/<agent>/
    storage/<agent>/            the agent's runtime state (gitignored)
    storage/.api-secrets.json   the secrets people submitted for the agents' own APIs, and .webhooks-secrets.json for their webhooks, each with its use;
                                .webhook-tokens.json, this machine's token of each webhook (the coordinator)
      workspace/inbox/          events delivered to it (the coordinator and agentx event deliver write it)
      workspace/                its working files (the agent); router and workflow logs (the agent's process); webhook logs (the coordinator)
      workspace/browser/        its browser profiles (the agent)
      event_queue.db            its queue (its router adds, Pi sessions and workflows settle)
      sessions/<thread>/        one folder of Pi sessions per thread (Pi)
      memory/index.db           the index of its episodes (its Pi sessions)
      heartbeat                 written by the agent's process while it works; read by the coordinator
      schedule-state.json       what each schedule has fired (the coordinator)
      coordinator.json          the coordinator's address and the agent's token for it (the coordinator, at each start)
```

The agentx repository itself is laid out in [README.md](../README.md#repository-layout).

## Modules

```mermaid
flowchart TD
  CLI["cli/"] --> DELIV["coordinator-runtime/deliver-event"] & COORD["coordinator-runtime/coordinator"] & LAUNCH["pi/pi-launch"] & MEMDB["pi-package memory/index-db"]
  CLI --> DEP["cli/deploy"] --> COORD & BR
  CLI & DEP --> ML["pi/model-login"]
  COORD --> MGR["agent-manager"] & SVC["service"] & DELY["services/relay"] & SCHED["services/scheduler"] & CMP["services/composio"] & TG["services/telegram"] & WH["services/webhooks"] & API["services/api"]
  DELY & SCHED & CMP & TG & WH & API --> SVC
  DELY & SCHED & CMP & TG & WH & API --> DELIV
  API & WH --> STORE["secret-store"] & PAGE["secret-page"]
  COORD & DEP --> CV["config-values"]
  API & WH --> AUTH
  DELY & TG --> AF["agent-file"]
  COORD --> CALL
  WH --> HOOKS["services/webhooks/hooks"]
  BR["browser/"] --> ST & PC
  MGR -. "spawns agent-process" .-> SUP["supervisor/"]
  SUP --> ER["events/event-router"] & PR["pi/pi-runner"] & WR["workflows/workflow-runner"]
  ER & WR --> FN["functions/"]
  FN --> CALL["coordinator-call"] & PKG
  WR --> CALL
  CALL -. "calls the services' agent routes" .-> COORD
  PR --> LAUNCH
  PR -. "spawns Pi, which loads" .-> PKG["pi/pi-package"]
  ER & DELIV --> MB["events/mailbox"]
  ER & WR & PR & PKG & MB --> Q["events/queue"]
  PKG --> MEMDB
  Q & PKG & MEMDB --> SQL["sqlite"]
  PKG --> PC["project-config"]
  PKG --> CALL
  DELIV & DELY --> PC
  ER & CALL & DELIV & MGR --> ST["storage"]
  ST --> PC --> Q
```

Arrows are imports; dotted ones start a process, or call one. The runtimes never import the CLI. `events/queue.ts`, `sqlite.ts`, `project-config.ts` and `time-zone.ts` import nothing of agentx but each other: Pi loads them as source, through the Pi package.

| Module | Files | Responsibility | Depends on | Doc |
|---|---|---|---|---|
| CLI | `src/cli/` | Parses commands and hands each to a runtime: creates and upgrades projects and agents, removes an agent, removes a thread with its episodes, logs the project in to a model provider, runs one agent or all, sends and delivers events, calls the coordinator's services for an agent. Runs the agentx the project pins | supervisor, coordinator, events, the coordinator call, storage, project config, pi-launch, the model login check, the memory index's file | [cli](architecture/cli/README.md) |
| Deploy | `src/cli/deploy/` | `agentx dev`, a project on a laptop with an ngrok tunnel, and `agentx server`, on an Ubuntu server with Caddy and systemd user services; the logins and keys both ask for, and the web app's builds beside the running one | coordinator, project config, the model login check, browser | [cli/deploy](architecture/cli/deploy/README.md) |
| Project | `templates/` | The generated repo: `web/` and `agentx/` | | [cli/project](architecture/cli/project/README.md) |
| Agent | `agent-env.ts`, `storage.ts`, `project-config.ts`, `time-zone.ts`, `coordinator-call.ts` | An agent's directory, its storage and the link to it, the environment of its processes, its time zone and times as it reads them, the project's agents and canSendTo, and its calls to the coordinator's services, with its own token | queue (for name rules) | [agent](architecture/agent-runtime/agent/README.md) |
| Supervisor | `src/agent-runtime/supervisor/` | The agent's process: the three loops, restarting a loop that crashes, the heartbeat, stopping | event router, Pi runner, workflow runner, storage | [supervisor](architecture/agent-runtime/supervisor/README.md) |
| Events | `src/agent-runtime/events/`, `sqlite.ts` | The queue (SQLite, opened by `sqlite.ts`, as the memory index is), the inbox (`mailbox.ts`), and the EventRouter loop, the only writer of new events to the queue | functions, workflows, storage, the coordinator call | [events](architecture/agent-runtime/events/README.md) |
| Workflows | `src/agent-runtime/workflows/` | Reads the agent's workflows, and the WorkflowRunner loop that runs each workflow event | functions, queue, the coordinator call | [workflows](architecture/agent-runtime/workflows/README.md) |
| Functions | `src/agent-runtime/functions/` | Calls a router or workflow script in a child process, with a time limit; the scripts' types; a workflow's `ctx.service`, its one way to the coordinator's services | agent env, the coordinator call | [functions](architecture/agent-runtime/functions/README.md) |
| Pi | `src/agent-runtime/pi/` | How Pi is started (`pi-launch.ts`); an agent's model login, the check and logging in (`model-login.ts`); the PiRunner loop, a Pi process per thread with events | agent env, queue | [pi](architecture/agent-runtime/pi/README.md) |
| Pi package | `src/agent-runtime/pi/pi-package/` | Loaded by Pi into every agent: the harness prompt, the event queue extension (takes, steers and settles a thread's events), Composio, the `service` tool with the list of the routes an agent may call, skills as sections with versions, and agentx's skills, such as how to write a workflow | queue, sqlite, project config, the coordinator call (as source) | [pi-package](architecture/agent-runtime/pi/pi-package/README.md) |
| Composio | `pi-package/extensions/composio/` | Each thread's Composio tools, through the coordinator's Composio service | | [composio](architecture/agent-runtime/pi/pi-package/composio/README.md) |
| Episodes | `pi-package/extensions/episodes/` | Divides a thread into episodes, each of Pi's runs, ended by a message with its id and the tokens it added, from the model's usage | | [episodes](architecture/agent-runtime/pi/pi-package/episodes/README.md) |
| Context | `pi-package/extensions/context/` | The episodes the agent folds when a fold nudge asks; Pi compacts by itself | episodes | [context](architecture/agent-runtime/pi/pi-package/context/README.md) |
| Memory | `pi-package/extensions/memory/` | The agent's episodic memory: an index of every thread's episodes, which each session updates with its own file when a run settles, and which the agent searches by keyword and reads back | episodes, sqlite | [memory](architecture/agent-runtime/pi/pi-package/memory/README.md) |
| Services | `pi-package/extensions/services/` | The model's `service` tool, its calls to the coordinator's services from its thread, and the routes it may call, a section of the system prompt read on every run | the coordinator call | [services](architecture/agent-runtime/pi/pi-package/services/README.md) |
| Pi reference | | What agentx relies on in Pi | | [pi-reference](architecture/agent-runtime/pi/pi-reference/README.md) |
| Browser | `src/agent-runtime/browser/` | `agentx-browser`, the agent's browser command: the agent-browser agentx pins, on one of the agent's profiles in `storage/workspace/browser/` | agent env, storage, project config | [browser](architecture/agent-runtime/browser/README.md) |
| Coordinator | `src/coordinator-runtime/` | `agentx serve`: an AgentManager per agent, the services, agentx's, always on, and the project's own from `agentx/services/`, each with its config from `agentx.json` and the values its `"$NAME"`s name (`config-values.ts`); the store of a service's agents' secrets and the page a person submits one on (`secret-store.ts`, `secret-page.ts`); the API server with its routes to report and control the agents, and the services' routes under `/services/<name>/`, some for the agents, each with a token of its own; `deliverEvent`, the only code that writes an inbox | storage, project config, mailbox, workflows, the coordinator call (for the connection file) | [coordinator-runtime](architecture/coordinator-runtime/README.md) |
| Relay | `src/coordinator-runtime/services/relay/` | Service: its `send` route, each event an agent sends into the inbox it names, or why not as the call's answer | service, deliverEvent, agent-file, project config | [relay](architecture/coordinator-runtime/services/relay/README.md) |
| Scheduler | `src/coordinator-runtime/services/scheduler/` | Service: each agent's schedules, fired into its inbox | service, deliverEvent, queue | [scheduler](architecture/coordinator-runtime/services/scheduler/README.md) |
| Composio | `src/coordinator-runtime/services/composio/` | Service: makes each thread's Composio session, runs a workflow's tools, passes the model's MCP requests on, and makes the triggers of each agent its entry allows, with the project's key, for each agent's entry; Composio's signed trigger events, from the project's webhook, which it points at itself at start, each into the inbox of the agent with its Composio user id | service, deliverEvent, Composio's policy | [composio](architecture/coordinator-runtime/services/composio/README.md) |
| Webhooks | `src/coordinator-runtime/services/webhooks/` | Service: each agent's webhooks, which the agent keeps through the service's routes in its knowledge, checked in, each with a token of this machine's, and an event to the agent for each URL new here; a request with a webhook's token into the inbox, for the workflow it names, checked with the webhook's signing secret, which a person submits for it, and answered as the webhook says | service, deliverEvent, workflows, auth, the secret store and page | [webhooks](architecture/coordinator-runtime/services/webhooks/README.md) |
| Telegram | `src/coordinator-runtime/services/telegram/` | Service: each listed agent's bot webhook, its chats' messages, with their files, and taps on its buttons into its inbox, and Telegram's Bot API for the agent, as its bot | service, deliverEvent, agent-file | [telegram](architecture/coordinator-runtime/services/telegram/README.md) |
| api | `src/coordinator-runtime/services/api/` | Service: the outside APIs `agentx.json` names, called for the agents each one lists, and each agent's own, whose secret a person submits through a link the agent asks for, each within its scope of paths and methods, with a JSON body or a form with files, and its authentication added from a secret no agent holds | service, auth, agent-file, the secret store and page | [api](architecture/coordinator-runtime/services/api/README.md) |

## Lifecycles

**A project.** `agentx init-project my-project` copies the template, pins `@cognisphere-sh/agentx`, and runs `git init`. `agentx init-agent main` creates `agentx/agents/main`, its storage and the link to it, lists it in `agentx.json` with its Telegram bot, and adds a line to `agentx/.env` for each variable `agentx.json` names that the file lacks. `agentx remove-agent main` deletes the three once you confirm (`--yes` skips the question), and takes it off the other agents' canSendTo; not while it runs. `agentx remove-thread <id>`, in an agent, deletes one thread's sessions and its episodes in the agent's memory, the same way; not while the thread runs or has events waiting. `agentx upgrade-project` moves the project to the latest agentx, then adds the settings, keys and ignored files of its templates that the project and its agents lack; `agentx upgrade-agent main` does it for one agent. `agentx dev` runs the project on a laptop: it asks for the logins and keys it lacks, runs `deploy/check.sh`, opens an ngrok tunnel, and runs the agents and `next dev`. On an Ubuntu server, `agentx server setup` makes the server ready, with Caddy for HTTPS, and `agentx server start` builds the web app beside the running one and runs both as systemd user services.

**The coordinator** (`agentx serve`). It starts, reads `agentx.json` once, and starts its services, each with its config there and the values of the variables it names: agentx's, always on, the relay, the scheduler, Composio, Telegram, webhooks and api, then the project's own in `agentx/services/` that it lists. One that fails to load or start is off; the rest go on. Then it starts its API server, with its own routes, which report, start and stop the agents with the API token, and the services' routes under `/services/<name>/`, writes each listed agent with a folder its address and a token of the agent's own, and starts an AgentManager per agent, whose process gets the coordinator's environment without the variables `agentx.json` names. Each second the scheduler fires the schedules that are due; the relay delivers each event an agent sends as the agent's call asks. The first SIGINT or SIGTERM lets the agents finish their running work, the second stops it, while the services go on, except the scheduler, which fires nothing during a stop. Then the services stop, the last started first, and the server closes.

**An agent's process**, as its AgentManager sees it: `starting` until its first heartbeat, then `running`. When it exits it is `restarting`, after 1 s, doubled up to a minute. After 5 restarts with no 10-minute run between them it is `failed` until it is started again, through the API or by starting `agentx serve` again. A process with no heartbeat for a minute is killed and restarted. On a stop, of the agent through the API or of `agentx serve`, it is `stopping`, then `stopped`.

**The agent's process** (the AgentSupervisor). It runs the EventRouter, the PiRunner and the WorkflowRunner, and starts again a loop that crashes, with the same backoff. It writes the heartbeat every 10 s while every loop has looked for work in the last 30 s. The first stop lets running work finish, the second stops it.

**An event.**

1. Delivered: a folder in the inbox and a marker that waits. From the coordinator (another agent, the agent itself, a schedule, a webhook) or a person's `agentx event deliver`.
2. Routed: the EventRouter takes the inbox oldest first. An event without a thread gets one from the router, else `main`. It goes on the queue as `queued`, and its marker goes. One it cannot read moves to `.rejected/`.
3. Taken: `in_flight`, by the Pi session or the workflow run that holds its thread.
4. Settled: `done`, or `failed`. A Pi event whose process failed goes back to `queued`, three attempts at most. A workflow event is never tried again.
5. What the agent sends is a call to the coordinator's relay, which delivers it, or answers why not.

**A Pi thread.** The PiRunner starts a Pi process in RPC mode for a thread with events, the oldest event's thread first, `maxThreads` at a time. The event queue extension in it takes the events, steers new ones into the running run, and settles them. The session ends itself when the thread is empty. A process that writes nothing for its stall time is stopped. One process holds a thread at a time.

**A workflow run.** One child process per workflow event, one at a time per workflow, with the workflow's time limit. A failure, or a run cut off by a stop, is reported to the workflow's babysitter thread.

**A schedule.** The scheduler reads the schedule files when they change. A due fire becomes an event in the inbox, keyed by its time, so a fire is never put twice. Fires missed while the coordinator was down become one late fire with `catchUp`, else none. A `fireOnce` schedule fires once. `schedule-state.json` remembers what was fired.

**A webhook.** The agent makes it with a call to the webhooks service's `create`, which writes it into its knowledge, gives it a random token on this machine and answers its URL, and sets the URL at the calling service with a Composio tool or an API of its own. At each start, the agent's `main` thread hears of each URL that is new on this machine, to set it the same way. Each request whose URL holds the token, and that passes the webhook's check when it has one, becomes an event for the webhook's workflow, with the request's body and headers as files, and gets 200, or the answer the webhook sets, once it is in the inbox. `rotate` gives it a new URL, `delete` removes it.

**A secret.** The agent asks the service that will use it: the api service's `request`, with an API's base URL, scope and authentication, or the webhooks service's `secret`, for a webhook with `verify`. It gives the person the link it answers. The person reads the use on the page and submits the value, which the service keeps in its store with that use; the agent's thread gets an event. From then the api service calls that API for the agent, or the webhook checks its requests, with the secret. The project's own secrets, such as an agent's bot token, are the developer's, in `agentx/.env`.

**A person.** A person reaches an agent only through events: `agentx event deliver`, its Telegram bot, the web app, a webhook. No command opens a Pi session for a person ([D124](architecture/agent-runtime/agent/README.md#d124)).

## Status

| Built | Planned |
|---|---|
| CLI: `init-project`, `init-agent`, `remove-agent`, `upgrade-project`, `upgrade-agent`, `serve`, `dev`, `server`, `login`, `event deliver`, `remove-thread` | Sandboxes |
| The agent's process: router loop, Pi runner, workflows, with the coordinator's services as their one way out, heartbeat | |
| `agentx serve`: agent processes, restarts, the API server with the API token and agent controls, services: the relay, the scheduler, Composio with each agent's triggers and its webhook, Telegram, the agents' webhooks with their checks and answers and each machine's URLs, outside APIs, with the agents' own, whose secrets people submit, and the project's own in `agentx/services/`; the routes agents call, each agent with a token of its own | The web app's use of the API: agent controls, events from people, answers back |
| Pi package: harness prompt, event queue, Composio, the `service` tool with the list of routes, skills as sections with versions, and skills for the browser, Telegram, routers, workflows, schedules and webhooks | Memory: episodic search by meaning, then dream, task logs and sub-agents; hints later |
| Each agent's state in `agentx/storage/`, and its knowledge in its checked-in `.pi/knowledge/`, which it and its developer write | |
| The agent's browser: `agentx-browser` and its profiles | |
| The agent's context: episodes and the tokens each added, folds of episodes, fold nudges | |
| Episodic memory: every thread's episodes, searched by keyword and read back | |
| A project on a laptop (`agentx dev`, with an ngrok tunnel) and on an Ubuntu server (`agentx server`, with Caddy and systemd), asking for the logins and keys it lacks | Other server targets, such as AWS or GCP |
