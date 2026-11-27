# Quick start

You need Node 24.12 or later, pnpm and git.

```sh
pnpm add -g @cognisphere-sh/agentx      # once: the agentx command
agentx init-project my-project          # or, in an empty folder: agentx init-project
cd my-project
pnpm install                            # installs agentx/ and web/
agentx init-agent main
pnpm dev                                # agentx dev: the agents, and the app on http://localhost:3000
```

`pnpm dev` runs `agentx dev`. It asks for the keys the project lacks, such as the project's Composio key (press Enter to skip one), and, when the agent's model provider has no login, logs you in to it: it starts nothing without one. With [ngrok](https://ngrok.com/download) installed and logged in, it opens a tunnel, so Telegram and webhooks reach the agents. Ctrl-C lets the agents finish their running work. On a server, see [run on a server](run_on_a_server.md).

In a second terminal:

```sh
cd my-project
agentx event deliver --agent main "Say hello in storage/workspace/hello.md"    # give the agent an event
```

Nobody watches an agent's session: it works on events, and answers on the channel an event came on, such as its [Telegram bot](run_on_a_server.md#telegram). See [send events](send_events.md).

The model login `agentx dev` asks for is saved in `agentx/.pi/auth.json` (gitignored), and all agents of the project share it. `agentx login <provider>`, in the project, logs in to another provider, or again. The first session also installs the agent's [Pi packages](customize_an_agent.md#packages) from npm, which takes up to half a minute.

For Gmail, Calendar, Drive and other services, put the Composio project's key in `agentx/.env` (gitignored), `COMPOSIO_API_KEY=...`, or give it when `agentx dev` asks: `agentx serve` adds it to the agent's calls, so the agent has these tools while it runs. See [External services](customize_an_agent.md#external-services-composio).

What you get:

- `web/`: a Next.js app with `GET /api/health`.
- `agentx/agents/main/`: an agent.
- `agentx/agentx.json`: all of the project's config, checked in, with every secret and each machine's own value, such as its address, as `"$NAME"`; and `agentx/.env`, gitignored, this machine's values, a commented-out line for each until you set it ([config and keys](run_on_a_server.md#config-and-keys)).

`web/` and `agentx/` are separate packages, so you can deploy them apart. `pnpm install` in the root installs both; inside one, only that one. npm works too, but use one package manager per project.

`agentx` works in the project root, in `agentx/` and in `agentx/agents/`, and always runs the version the project pins. Before `pnpm install`, it stops and asks you to run it. Without a global `agentx`, create the project with `npx @cognisphere-sh/agentx init-project my-project`, then use `pnpm exec agentx <command>` in `agentx/`, `agentx/agents/` or an agent, and `pnpm agentx <command>` in the root. Never `npx agentx`: that is someone else's package.

Next: [run an agent and send it events](send_events.md), [customize an agent](customize_an_agent.md).
