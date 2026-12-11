# agentx

agentx is a harness around the [pi coding agent](https://github.com/earendil-works/pi). The `agentx` command creates a project that holds a Next.js app and Pi agents, and runs each agent on its own, with events, a router, workflows, schedules, webhooks, tools and a memory.

## Quick start

You need Node 26 or later, pnpm and git, and [ngrok](https://ngrok.com/download), installed and logged in, for the tunnel [`agentx dev`](architecture/cli.md#agentx-dev) opens.

```sh
pnpm add -g @cognisphere-sh/agentx      # once: the agentx command
agentx init-project my-project
cd my-project
pnpm install                            # installs agentx/ and web/, and the agents' Chrome
pnpm create-admin                       # the web app's first admin
agentx init-agent main
agentx login                            # the model login, for all agents; or later, in the web app's Settings › Models
pnpm dev                                # the agents, and the app on http://localhost:3000
```

`pnpm dev` runs [`agentx dev`](architecture/cli.md#running-a-project); on a server, [`agentx server`](architecture/cli.md#agentx-server) runs the project. A new agent names [its model](architecture/cli.md#the-project) in its `.pi/settings.json`: to use another of Pi's providers, change `defaultProvider` and `defaultModel` there. An admin signs the project in to a provider, and enables the models agents may run on, in the web app's [Settings › Models](architecture/web-app.md#models-and-logins) ([logins](architecture/cli.md#logins)). Every command is in the [CLI doc](architecture/cli.md#commands).

[No command talks to an agent](architecture/cli.md#design). It answers on the channel each event came on, such as a Telegram chat. Give it a first event through its [Telegram bot](architecture/coordinator-runtime/services/telegram.md#set-up-a-bot) or a [schedule](architecture/coordinator-runtime/services/scheduler.md#config).

Without a global `agentx`, create the project with `npx @cognisphere-sh/agentx init-project my-project`, then run `pnpm agentx <command>` in its root. Do not run `npx agentx`: `agentx` on npm is someone else's package.

## Design

1. **Minimal, readable code.** Less code over more features; a file reads on its own.
2. **An agent is a directory.** Its settings, prompt, skills, router, workflows, schedules and webhooks are files in it, checked in, which the agent and its developer both edit.
3. **Pi as it is.** agentx configures Pi through Pi's own settings, extensions, variables and flags. No fork, no patch.
4. **One pinned Pi.** Agents run the Pi that agentx depends on, never a global one.
5. **The coordinator is the only way in and out.** It holds the project's config and every secret. An agent reads neither: it gets what it needs when it starts, and calls the coordinator's services for everything outside.

## How it works

```mermaid
flowchart LR
  DEV["developer"] -- "agentx commands" --> CLI
  CLI -- "starts" --> COORD["coordinator (agentx serve)"]
  OUT["outside: Telegram, Composio, webhooks, schedules"] --> COORD
  COORD -- "writes agent.json, then starts" --> AGENT["an agent's process"]
  COORD -- "delivers events into the inbox" --> AGENT
  AGENT -- "calls services" --> COORD
  AGENT --> PI["Pi, one process per thread"]
  AGENT --> WF["workflows, one process per run"]
```

- **A project** holds `web/`, the Next.js [web app](architecture/web-app.md), and `agentx/`, the agents ([the project](architecture/cli.md#the-project)).
- **The coordinator**, `agentx serve`, is the one always-running process. It runs the services (the relay, the scheduler, Composio, Telegram, webhooks, outside APIs, the bucket, the web app's database, agents' pages) and a process per agent ([the contract](architecture/contract.md)).
- **An agent's process** routes the agent's events, runs a Pi process for each thread with events, and runs workflows ([agent runtime](architecture/agent-runtime/runtime.md)).
- **An event** is the only thing that reaches an agent: the coordinator puts it in the inbox, the router picks its thread, and Pi or a workflow handles it.
- **Sending** is a call to the coordinator's relay, which delivers the event or says why not ([a send](architecture/contract.md#a-send-from-an-agent)).

## The docs

One file per module, each fact in one file. The rules for code and docs are in [CLAUDE.md](../CLAUDE.md).

| Doc | Covers |
|---|---|
| [CLI](architecture/cli.md) | The developer's commands: create, upgrade and run a project |
| [Web app](architecture/web-app.md) | The Next.js app a project starts with: sign-in, the app launcher, Settings, its database, and the operations and API routes agents call |
| [The contract](architecture/contract.md) | What passes between the coordinator and an agent; read it before either runtime |
| [Coordinator runtime](architecture/coordinator-runtime/runtime.md) | `agentx serve`: its parts, `agentx.json`, the API server |
| [Agents](architecture/coordinator-runtime/agents.md) | The coordinator's side: keeping the agents running, how each is, delivering events |
| [Services](architecture/coordinator-runtime/services/services.md) | What a service is, what services share, and agentx's nine, each with a doc of its own |
| [Agent runtime](architecture/agent-runtime/runtime.md) | What runs one agent: its process, its time, its browser |
| [Events](architecture/agent-runtime/events.md) | An agent's inbox, its queue and its router |
| [Workflows](architecture/agent-runtime/workflows.md) | Events handled by a script, with no model |
| [Pi](architecture/agent-runtime/pi.md) | Events handled by the model: a Pi process per thread |
| [Pi package](architecture/agent-runtime/pi-package.md) | What Pi loads into every agent: the prompt, extensions and skills |
| [Pi reference](architecture/agent-runtime/pi-reference.md) | What agentx relies on in Pi, checked in Pi's source |
| [Develop agentx](develop.md) | Working on agentx itself: build, tests, a local build, pull requests and releases |

Not moved here yet, in `docs_archived/`: [the agent's directory](../docs_archived/architecture/agent-runtime/agent/README.md), and the guides to [customize an agent](../docs_archived/user_guides/customize_an_agent.md), [send it events](../docs_archived/user_guides/send_events.md), [give it a browser](../docs_archived/user_guides/give_an_agent_a_browser.md), [write a service](../docs_archived/user_guides/write_a_service.md) and [upgrade agentx](../docs_archived/user_guides/upgrade_agentx.md).
