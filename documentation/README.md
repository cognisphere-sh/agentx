# agentx

agentx is a harness around the [pi coding agent](https://github.com/earendil-works/pi). The `agentx` command creates a project that holds a Next.js app and Pi agents, and runs every agent on its own: each gets events, a router, workflows, schedules, webhooks, tools and a memory.

These docs are one file per module. Each fact is written in one file, and every other file links to it.

| Doc | Covers |
|---|---|
| [CLI](architecture/cli.md) | The developer's commands: create, upgrade and run a project |
| [The contract](architecture/contract.md) | What the coordinator and an agent agree on; read it before either runtime |
| [Agent runtime](architecture/agent-runtime/runtime.md) | What runs one agent: its directory, its storage, its process |
| [Events](architecture/agent-runtime/events.md) | An agent's inbox, its queue and its router |
| [Workflows](architecture/agent-runtime/workflows.md) | Events handled by a script, with no model |
| [Pi](architecture/agent-runtime/pi.md) | Events handled by the model: a Pi process per thread |
| [Pi package](architecture/agent-runtime/pi-package.md) | What Pi loads into every agent: the prompt, extensions and skills |

The modules not yet moved here are in the old docs, [docs/](../docs/README.md), which are no longer updated.

## Quick start

You need Node 26 or later, pnpm and git.

```sh
pnpm add -g @cognisphere-sh/agentx      # once: the agentx command
agentx init-project my-project
cd my-project
pnpm install                            # installs agentx/ and web/, and the agents' Chrome
agentx init-agent main
pnpm dev                                # the agents, and the app on http://localhost:3000
```

`pnpm dev` runs `agentx dev`, which logs you in to the model provider when the project has no login. Every command is in the [CLI doc](architecture/cli.md#commands).

Do not run `npx agentx`: `agentx` on npm is someone else's package.

## Design

1. **Minimal, readable code.** Less code over more features. A reader understands a file without jumping around.
2. **An agent is a directory.** Its settings, prompt, skills, router, workflows, schedules and webhooks are files in it, checked in. The agent and its developer both write its knowledge.
3. **Pi as it is.** agentx configures Pi through Pi's own settings, extensions, variables and flags. No fork, no patch.
4. **One pinned Pi.** Agents run the Pi that agentx depends on, never a global one.
5. **The coordinator is the only way in and out.** It holds the project's config and every secret. An agent reads neither: the coordinator gives it what it needs when it starts it, and the agent calls the coordinator's services for everything outside.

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

- **A project** holds `web/`, the Next.js app, and `agentx/`, the agents ([the project](architecture/cli.md#the-project)).
- **The coordinator** is the one always-running process. It reads `agentx/agentx.json` and `agentx/.env`, runs its services (the relay, the scheduler, Composio, Telegram, webhooks, outside APIs), and starts a process per agent.
- **An agent's process** routes the agent's events, runs a Pi process for each thread that has events, and runs workflows ([agent runtime](architecture/agent-runtime/runtime.md)).
- **An event** is the only thing that reaches an agent. The coordinator puts it into the agent's inbox; the agent's router picks its thread; a workflow or Pi handles it.
- **Sending** is a call to the coordinator's relay, which delivers the event or answers why not.

## Working on agentx

The rules for code and docs are in [CLAUDE.md](../CLAUDE.md).
