# CLI

The `agentx` command, from the npm package `@cognisphere-sh/agentx`. A developer uses it to create a project and its agents, upgrade the project, and run it on a laptop or a server. The code is in `src/cli/` and builds to `dist/cli/agentx.js`.

This file is the only doc of the CLI: a change to the CLI changes this file and no other.

## Design

- **The developer's alone.** No agent runs a command, and no command gives an agent an event: a person reaches an agent through the coordinator's services, such as its Telegram bot. The runtimes never import the CLI.
- **One place to stand.** Every command but `init-project` runs in the project root, `agentx/` or `agentx/agents/`.
- **The pinned copy does the work.** Whichever `agentx` starts, it hands over to the copy installed in the project's `agentx/`, so a project always runs its own version, with its Pi and its templates. In a fresh clone, run `pnpm install` first.
- **One shape for every command.** A command is a function of the directory it runs in and its arguments, in a file of its own. It throws an `Error` with a message for the user; only the entry point prints it and exits.
- **An upgrade only adds.** `upgrade-project` adds what the templates have and the project's files lack. It changes no value and adds no file, so running it again changes nothing, and what it did shows in `git diff`.
- **Nothing starts without a model login.** `dev` and `server` log in each agent that lacks one, and stop while one is still missing. A missing key is asked of nobody: the coordinator logs it, and the service that needs it is off alone.
- **Running a project is agentx's.** `dev` and `server` hold the steps every project needs, so a project gets each fix with the agentx it pins. What only one project needs goes in its two scripts, `deploy/check.sh` and `deploy/setup.sh`.

## Commands

| Command | Does |
|---|---|
| `agentx init-project [name]` | Creates `<name>/` from the project template, or fills the current directory, which must be empty. Pins agentx at its own version and runs `git init`, which keeps Pi from loading skills of the folders above. |
| `agentx init-agent <name>` | Creates `agentx/agents/<name>` from the agent template, with its storage, and lists it in `agentx.json`, with its variables and limits, and its Composio and Telegram entries. Adds a commented-out line to `agentx/.env` for each variable `agentx.json` now names. |
| `agentx upgrade-project` | Installs the latest agentx with pnpm, then lets the new copy add to the project and each agent what its templates have and they lack. Prints each change. |
| `agentx serve [--port <port>]` | Runs the [coordinator](../../docs/architecture/coordinator-runtime/README.md): every agent and the services, with the API on `127.0.0.1:3100`. Asks nothing, and logs each agent with no model login. A SIGTERM, as a service manager's stop, lets running work finish; Ctrl-C stops at once. |
| `agentx dev` | Runs the project on a laptop ([below](#agentx-dev)). |
| `agentx server setup\|start\|stop [--force]\|status\|logs` | Runs the project on an Ubuntu server ([below](#agentx-server)). |
| `agentx login [<provider>]` | Logs the project in to a model provider with Pi's own login, or without a name to each provider its agents use. Every agent uses the login. |
| `agentx remove-thread <thread-id> --agent <name> [--yes]` | Deletes a thread of an agent: its sessions and its episodes in the agent's memory. Asks first, and refuses while the thread is running or has events waiting. |

## Files

| File | Role |
|---|---|
| `agentx.ts` | Entry point: the usage, the hand-over to the pinned copy, the table of commands |
| `project.ts` | Finds the project's `agentx/` and the CLI it pins, and runs that CLI |
| `templates.ts` | Copies a template, and for an upgrade adds what a template has and a file lacks |
| `confirmed.ts` | Asks a person to confirm a delete |
| `model-login.ts` | An agent's model provider, whether Pi has a login for it, and Pi's own login |
| `commands/<name>.ts` | One file per command |
| `deploy/` | The parts of `dev` and `server`: the logins, the project's scripts, the ngrok tunnel, the server's setup, the files it writes, and running its commands |

## The project

What `init-project` creates from `templates/project/`:

```
my-project/
  package.json          scripts only: install (both packages, and the agents' Chrome), dev (agentx dev), build, agentx
  deploy/               the project's own check.sh and setup.sh
  web/                  the Next.js app; its own package
  agentx/               agentx's part of the project; its own package, which pins agentx
    agentx.json         all of the project's config, the same on every machine
    .env                this machine's values of the variables agentx.json names; gitignored
    .pi/                Pi's agent directory, shared by all agents; gitignored
    agents/<name>/      one folder per agent
    services/           the project's own coordinator services
    storage/<name>/     each agent's runtime state; gitignored
```

`web/` and `agentx/` are separate packages with no workspace, since the app and the agents deploy apart and the app must not pull in Pi. `agentx/pnpm-workspace.yaml` tells pnpm which install scripts of agentx's dependencies to skip.

## Running a project

A project is two processes: the agents (`agentx serve`) and the web app (`next`). `agentx dev` runs both on a laptop, and `agentx server` on a server. After `dev` has its tunnel, both check:

<a id="logins-and-the-api-token"></a>

- **Each agent's model login**, for the provider its settings name. A missing one runs Pi's login; while it is still missing, nothing starts.
- **The API token**, which they make in `agentx/.env` when it is missing.

Then they run the project's `deploy/check.sh`, and a failure stops them. `server setup` checks the logins and makes the token too.

### `agentx dev`

1. Opens an ngrok tunnel to the agents and gives its address to the run as `AGENTX_PUBLIC_URL`, the one variable it sets. Without ngrok it goes on with no tunnel.
2. Does the checks above.
3. Runs the coordinator and `next dev`.

Ctrl-C stops everything at once; an event whose run was cut off is tried again at the next start. A Telegram bot and a Composio project each send to one address, so a laptop's `agentx/.env` holds bots and a Composio key of its own.

### `agentx server`

For Ubuntu, as the user who runs the project; it calls `sudo` itself for what needs root. Caddy serves HTTPS, and the agents and the web app are systemd user services, which need no root to start and stop. The [server guide](../../docs/user_guides/run_on_a_server.md) has what a server needs before it, and the commands.

<a id="setup"></a>

| Action | Does |
|---|---|
| `setup` | Makes the server ready, doing only what is missing: lingering, so the services start at boot; Caddy, with a certificate for the domain of `publicUrl`; the system libraries of the agents' Chrome; `deploy/setup.sh`. |
| `start` | Does the checks above, builds the web app, and starts both services, again when they run. Running agents finish their work first. |
| `stop [--force]` | Stops both, and they stay stopped after a reboot. The agents finish their running work first, for up to 10 minutes; with `--force` they stop at once. |
| `status` | Shows both services with their latest log lines. |
| `logs` | Follows both logs. |

Caddy sends `/services/*` to the agents, on `127.0.0.1:3100`, and everything else to the web app, on `127.0.0.1:3000`. A deploy is `git pull`, `pnpm install`, `agentx server start`.

## Limits

- One project per server: the Caddyfile and the two ports are the project's.
- Only Ubuntu, with apt and systemd.
- The web app builds into `web/.next`, which the running app serves, so its pages may fail until `start` starts it again.
