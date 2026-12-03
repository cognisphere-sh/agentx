# agentx

agentx is a harness around the [pi coding agent](https://github.com/earendil-works/pi). It creates projects that hold a Next.js app and Pi agents, and runs each agent with only its own config: its events, router, workflows, schedules and webhooks.

- **An agent is a folder.** Its prompt, skills, router, workflows, schedules and webhooks live in its `.pi/`, checked in. The agent and its developer both write them.
- **Everything reaches an agent as an event.** A router picks the thread. A workflow handles it with a script, or Pi does with the model.
- **The agents run on their own.** `agentx serve` runs every agent of a project, restarts one that stops, delivers between agents, fires schedules, and takes Telegram messages and webhooks.
- **Each agent comes with tools.** Gmail, Calendar, Drive and more through Composio, a browser that stays signed in, and a memory of its past work.
- **It runs anywhere.** `agentx dev` runs a project on a laptop, and `agentx server` runs it on an Ubuntu server with HTTPS.

## Quick start

You need Node 26 or later, pnpm and git.

```sh
pnpm add -g @cognisphere-sh/agentx      # once: the agentx command
agentx init-project my-project          # or, without installing: npx @cognisphere-sh/agentx init-project my-project
cd my-project
pnpm install                            # installs agentx/ and web/
agentx init-agent main
pnpm dev                                # the agents, and the app on http://localhost:3000
```

`pnpm dev` runs `agentx dev`, which logs you in to the model provider when the project has no login.

Nobody watches an agent's session, and no command gives it an event: it works on the events that reach it, such as a message to its [Telegram bot](docs/architecture/coordinator-runtime/services/telegram.md), and answers on the channel an event came on. For Gmail, Calendar and other services, put a [Composio](https://composio.dev) key in `agentx/.env`, `COMPOSIO_API_KEY=...`, and run the project with `agentx dev`.

Inside a project, `agentx` always runs the version the project pins. Without a global install, use `pnpm agentx <command>` in the project root.

Do not run `npx agentx`: `agentx` on npm is someone else's package.

## Commands

Every command is in the [CLI doc](docs/architecture/cli.md#commands). `agentx` with no command prints every option.

## A project

```
my-project/
  web/                     the Next.js app
  agentx/                 the agents' package, which pins agentx
    agentx.json            the agents, and the config of each service
    agents/main/           one agent
      .pi/settings.json    its Pi packages, and agentx's settings for it
      .pi/knowledge/       its prompt, skills, router, workflows, schedules and webhooks
    storage/               every agent's runtime state (gitignored)
  deploy/                  the project's own steps for agentx dev and agentx server
```

The docs are in [docs/](docs/README.md), starting with the [quick start](docs/README.md#quick-start). The old docs are in `docs_archived/`, kept as they were.

## Repository layout

```
.github/                  CI, which tests every pull request and publishes the version pnpm run release merges; the pull request template.
CHANGELOG.md              What each release changes, by kind, with its pull requests, and what is not released yet.
CLAUDE.md                 Goals, mental model, and how docs are kept current.
docs/                     What agentx is, the quick start, the design, a doc per module, working on agentx, and tasks.
docs_archived/            The old docs and tasks, kept as they were.
src/
  index.ts                The package's types, for the routers, workflows and services a project writes.
  cli/                    The agentx command: entry point, the hand-over to the pinned copy, one file per command, and what the upgrade adds from the templates.
    deploy/               agentx dev and agentx server: the model logins they check, the tunnel, the server's setup, units and Caddy config.
  agent-runtime/          Everything that runs one agent.
    supervisor/           The agent's process, which the coordinator starts: three loops, their limits, stopping.
    events/               The queue (SQLite), the inbox, sending, and the router loop.
    workflows/            Events handled by a script.
    functions/            Calls a router or workflow in a child process; their types; a workflow's Composio tools and its calls to the coordinator's services.
    pi/                   Starting Pi, whether the agent's model can be reached, the Pi runner, and pi-package/, which Pi loads into every agent: extensions, and skills such as how to write a workflow.
  coordinator-runtime/    agentx serve: every agent of a project, the API server, with the routes agents call, and the services, agentx's and the project's own, each with its config from agentx.json and the values its "$NAME"s name.
    services/             One folder per service: relay/ (the events agents send), scheduler/ (schedules), composio/ (the agents' Composio sessions, tools and triggers, and Composio's webhook), telegram/ (Telegram bots), webhooks/ (each agent's webhooks, with their signing secrets), api/ (outside APIs that need a secret, with the agents' own), bucket/ (each agent's files in the project's S3 bucket).
scripts/release.mjs       pnpm run release: the pull request that raises the version and puts CHANGELOG.md's Unreleased lines under it.
test/                     The queue, and end to end the agent's process, agentx serve, agentx dev, Composio and the upgrade, against a fake model and a fake Composio; what agentx server writes.
templates/                project/ for init-project, agent/ for init-agent.
```

To work on agentx, see [develop agentx](docs/develop.md).

## License

[MIT](LICENSE)
