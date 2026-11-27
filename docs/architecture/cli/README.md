# CLI

The `agentx` command, from the npm package `@cognisphere-sh/agentx` ([D12](#d12)). It is the developer's alone ([D45](#d45)): it creates and upgrades projects and agents, runs a project on a laptop or a server, logs it in to a model, and gives an agent an event. The code is in `src/cli/` and builds to `dist/cli/agentx.js`, which `package.json` `bin` names as `agentx`.

## Files

| File | Role |
|---|---|
| `agentx.ts` | Entry point: the usage, the hand-over to the pinned copy ([D15](#d15)), and the table of commands, each a function of the directory it runs in and its arguments. |
| `project.ts` | Finds the project's `agentx/` from where a command runs, and the CLI it pins, and runs that CLI; `upgrade-project` runs the copy it installed the same way ([D99](#d99)). Names the npm package. |
| `templates.ts` | Copies `templates/<name>` into a missing or empty directory, naming each `env` and `gitignore` file with a dot. For the upgrade commands, adds what a template has and a file lacks, in JSON, env and line files ([D100](#d100)), and a line in `agentx/.env` for each variable `agentx.json` names. |
| `confirmed.ts` | Asks a person a question in the terminal: to confirm a delete, or for a key. |
| `commands/<name>.ts` | One file per command. |
| `deploy/ask-setup.ts` | Gets what the project lacks to run: each agent's model login, without which nothing starts, and the values the services' config names; makes the API token ([D108](#d108)) |
| `deploy/project-scripts.ts` | Runs the project's own `deploy/check.sh` and `deploy/setup.sh` |
| `deploy/ports.ts` | The two ports: the agents' 3100 and the web app's 3000, on 127.0.0.1 |
| `deploy/tunnel.ts` | The ngrok tunnel of `agentx dev` |
| `deploy/server-setup.ts` | `agentx server setup`: DNS, lingering, Caddy with HTTPS, Chrome, logins and keys |
| `deploy/server-files.ts` | What `agentx server` writes: Caddy's config and the two systemd units. Pure functions |
| `deploy/web-build.ts` | The web app's builds beside the running one ([D107](#d107)) |
| `deploy/system.ts` | Runs the server's commands, as the user or as root through sudo |

## Commands

| Command | Does |
|---|---|
| `agentx init-project [name]` | Creates `<name>/`, or fills the current directory, which must be empty. Pins `@cognisphere-sh/agentx` at its own version ([D14](#d14)) and runs `git init` ([D7](#d7)). |
| `agentx init-agent <name>` | Creates `agentx/agents/<name>` from the template, with its `.env` for its variables ([D43](../agent-runtime/agent/README.md#d43)), its [storage](../agent-runtime/agent/README.md#storage) and the link to it, and lists it in `agentx.json` ([D63](../coordinator-runtime/README.md#d63)), with its [Composio](../coordinator-runtime/services/composio/README.md#each-agents-entry) entry, `{ "userId": "<name>@<project>", "triggers": false, "session": { "toolkits": { "enable": [<seven toolkits>] } } }` ([D38](../coordinator-runtime/services/composio/README.md#d38)), and its [Telegram](../coordinator-runtime/services/telegram/README.md#setup) bot, `{ "botToken": "$TELEGRAM_BOT_TOKEN_<NAME>", "chats": [] }`. Adds to `agentx/.env` a commented-out line, `# NAME=`, for each variable `agentx.json` names that the file lacks, after one that says where. Names use letters, digits and dashes. |
| `agentx remove-agent <name> [--yes]` | Deletes the agent's folder, its state and its entry in `agentx.json`, with its Telegram entry, which `init-agent` added, and takes it off the other agents' `canSendTo`. Lists them and asks first; only `y` or `yes` deletes, and input that ends unanswered, as with Ctrl-C, keeps them. `--yes` skips the question. Refuses while the agent runs. |
| `agentx upgrade-project` | Moves `@cognisphere-sh/agentx` to the latest version in the registry and installs it, with pnpm ([D99](#d99)). Then names with `"$NAME"` the secrets that an earlier `agentx.json` gives by a variable's name alone: each Telegram bot's `"$TELEGRAM_BOT_TOKEN_<AGENT>"`, and an API's `auth.secret`; moves each listed agent's `agentx.composio` of an earlier agentx, its user id and session policy, from its `.pi/settings.json` to its entry in `services.composio.agents`, with `"triggers": false`; and takes out `services.composio.webhookSecret` and `COMPOSIO_WEBHOOK_SECRET`'s lines in `agentx/.env`, since the Composio service takes the webhook's secret from Composio. Then adds what the templates have and the project lacks: keys of `agentx.json`, keys of `agentx/.env`, a line in `agentx/.env` for each other variable `agentx.json` names, lines of `.gitignore`; and upgrades every agent, as `upgrade-agent` does ([D100](#d100)). Prints each change. |
| `agentx upgrade-agent <name>` | Adds to the agent's `.pi/settings.json` the `agentx` settings it lacks, with the template's values, and to its `.env` the keys it does not name; moves the Pi packages it lists to the versions the template pins ([D100](#d100)). Changes no other value. Prints each change. |
| `agentx serve [--host <host>] [--port <port>]` | Runs every agent and the services of the [coordinator](../coordinator-runtime/README.md), and serves its API on `127.0.0.1:3100` unless told otherwise. Logs each agent with no login for its model provider. |
| `agentx dev` | On a laptop: asks for the logins and keys the project lacks, runs `deploy/check.sh`, opens an ngrok tunnel to the agents, and runs them, as `serve` does, and the web app with `next dev` ([below](#agentx-dev)). |
| `agentx server setup\|start\|restart\|stop\|status\|logs` | The same, on the project's Ubuntu server: sets it up, with Caddy for HTTPS, and runs the agents and the web app as systemd user services ([below](#agentx-server)). |
| `agentx login [<provider>]` | Logs the project in to a model provider, or without one to each `defaultProvider` its agents name, with Pi's own login in this terminal ([Pi](../agent-runtime/pi/README.md#the-model-login)). Every agent of the project uses the login. |
| `agentx remove-thread <thread-id> --agent <name> [--yes]` | Deletes a Pi thread of the agent `<name>`: its sessions, `storage/sessions/<thread-id>/`, and its episodes in the agent's [memory](../agent-runtime/pi/pi-package/memory/README.md) ([D94](#d94)). Says what it deletes and asks first, as `remove-agent` does; `--yes` skips the question. Refuses while a process holds the thread, and while events wait for it, before the question and again after. |
| `agentx event deliver --agent <name> [options] [--] <content>` | A person gives the agent `<name>` an event, straight into its inbox, with no `agentx serve`, and makes the agent's storage when it is missing, as after a fresh clone. |

`agentx event deliver` takes `--agent <name>` (the agent it is for, always), `--thread-id <id>` (without it, the router picks), `--key`, `--do-not-steer`, `--silent`, `--meta <name>=<value>` ([D30](#d30)) and `--file <path>` (from where the person stands). It adds `source: cli` unless `--meta source=…` says otherwise, and prints the event's id ([Events](../agent-runtime/events/README.md#sending-and-delivering)).

## Conventions

- No command runs in an agent's process: `agentx.ts` refuses when `AGENTX_AGENT` is set.
- A command throws an `Error` with a message for the user; only `agentx.ts` prints it, or the usage, and exits 1.
- `serve` and `event deliver` only read their arguments and call the coordinator runtime; the other commands keep their logic in the CLI. The runtimes never import the CLI.
- Flags are lower case with dashes, like Pi's; `--thread-id` names the folder of the thread's Pi sessions ([D21](../agent-runtime/pi/README.md#d21)). An unknown option is an error.

## The pinned copy

The pinned agentx is in `agentx/node_modules`. Start it with `pnpm exec agentx` in `agentx/` or `agentx/agents/`, `pnpm agentx` in the project root, or a global `agentx`. Whichever copy starts, the pinned one does the work ([D15](#d15)): in the project root, `agentx/` or `agentx/agents/`, agentx runs the copy installed in `agentx/` with the same arguments and exits with its status. While it runs, the outer copy ignores `SIGINT`, so the pinned copy decides what Ctrl-C means, and passes `SIGTERM` on.

## The project

What `agentx init-project [name]` creates from `templates/project/`.

```
my-project/
  .gitignore            node_modules/, web/.next/, the server's web/.next-a/, web/.next-b/ and web/.agentx-web.env, web/next-env.d.ts, agentx/.pi/, agentx/.env,
                        agentx/storage/, and per agent its .env, its storage link, .pi/npm/, .pi/git/
  package.json          scripts only: install, dev (agentx dev), build, agentx
  deploy/               the project's own check.sh and setup.sh, which agentx dev and agentx server run; stubs, a comment each (D105)
  web/                  Next.js (App Router); its own package
    app/api/health/route.ts   GET -> { ok: true }
    next.config.ts      distDir from AGENTX_WEB_DIST_DIR, else .next, so a server builds beside the running app (D107)
    tsconfig.json       lists the types folders of .next, .next-a and .next-b, so no build changes it
  agentx/              agentx's part of the project; its own package
    package.json        depends on @cognisphere-sh/agentx, at an exact version; `"type": "module"`, for the routers, workflows and services, which are `.ts` (D74)
    pnpm-workspace.yaml pnpm's settings for this package: the dependencies whose install scripts it does not run (allowBuilds), which pnpm 11 otherwise refuses (D111)
    agentx.json         all of the project's config, the same on every machine (coordinator D68): the agents, with description and canSendTo (D63);
                        publicUrl and apiToken; each service's config under `services`; each machine's values and every secret as "$NAME"
    .pi/                Pi's agent directory, shared by all agents; gitignored
    .env                the values of the variables agentx.json names, this machine's own, which no agent reads; gitignored; starts with each
                        of the template's commented out, with what it is for
    agents/<name>/      one folder per agent, with its keys in its own .env (agent D43)
    services/           the project's own coordinator services, a folder each (coordinator D75); empty
    storage/<name>/     each agent's runtime state; gitignored
```

The templates ship `gitignore`, `agentx/env` and the agent's `env`, which `init-project` and `init-agent` copy with a dot before their names, because npm drops `.gitignore`, and may drop `.env` files, from published packages. `agentx upgrade-project` adds to `agentx.json`, `agentx/.env` and `.gitignore` what a later version's templates add ([D100](#d100)).

### Packages

`web/` and `agentx/` are separate packages ([D14](#d14)): each installs and deploys alone. The app is the Next.js server; the agents run under `agentx serve`.

`agentx/` depends on `@cognisphere-sh/agentx` as a normal dependency, so a production install keeps it. Agents are plain folders, not packages.

The root has scripts only: `install` installs both packages, `dev` runs [`agentx dev`](#agentx-dev), the agents and the app, `build` runs the app's, and `agentx` runs the pinned CLI ([the pinned copy](#the-pinned-copy)).

### Not decided yet

How the app talks to agents. The coordinator's [API](../coordinator-runtime/README.md#the-api-server) reports and controls them with a token the web app's server holds; sending them events from the app, and how answers get back, are [planned](../../tasks/backlog/web-app-api.md).

## Running a project

A project has two processes: the agents (the [coordinator](../coordinator-runtime/README.md), as `agentx serve` runs it) and the web app (`next`). `agentx dev` runs both on a laptop, and `agentx server` on an Ubuntu server ([D105](#d105)).

## `agentx dev`

In the project's root, `agentx/` or `agentx/agents/`; the template's root `dev` script runs it, so `pnpm dev` does too.

1. Opens an ngrok tunnel to port 3100 on the ngrok account's domain, and reads its address from ngrok's log. Without ngrok, or when ngrok stops, such as without its login, it goes on with no tunnel and says why.
2. Sets `AGENTX_PUBLIC_URL` to the tunnel's address, or to nothing, in its own environment, which the coordinator reads before `publicUrl` in `agentx.json` ([D109](../coordinator-runtime/README.md#d109)). It is the one variable `agentx dev` sets; every other value comes from `agentx.json` and `agentx/.env`.
3. Asks for logins and keys ([below](#logins-and-keys)), then runs `deploy/check.sh`; a missing login or a failing check stops it before anything starts.
4. Runs the coordinator in its own process, on `127.0.0.1:3100`, and `next dev` in `web/`, which warns and is skipped when `web/` is not installed.

The first Ctrl-C lets the agents finish their running work, as with `agentx serve`; ngrok and `next dev` stop at once, and with the process however it ends. Telegram sends a bot's messages to one address, so `agentx dev` takes each bot it starts away from the server: a laptop's `agentx/.env` holds bots of its own. A Composio project sends its trigger events to one address too, which the Composio service points at the tunnel, so a laptop's `agentx/.env` holds the key of a Composio project of its own.

## `agentx server`

On the server, as the user who runs the project, in the project's root, `agentx/` or `agentx/agents/`. It refuses on another system than Linux and as root; it runs `sudo` itself for what needs root, which asks for the password in the terminal ([D106](#d106)).

Before it, once per server: Node 24 from NodeSource's apt repository, pnpm from `npm -g`, the project cloned and installed, the project's `publicUrl` set to `https://<domain>`, in `agentx/.env` as `AGENTX_PUBLIC_URL`, the variable a new project's `agentx.json` names, and the domain's DNS records pointing at the server. The [server guide](../../user_guides/run_on_a_server.md) has the commands.

### `setup`

Each step does only what is missing, so it runs again any time, such as after the domain changes:

1. Stops with the install commands when pnpm is missing.
2. DNS: `systemd-resolved` also asks 1.1.1.1 and 8.8.8.8 (`/etc/systemd/resolved.conf.d/public-dns.conf`), as a hosting provider's resolvers can be slow or not answer, which times out logins and API calls.
3. Lingering (`loginctl enable-linger`), so the user's services start at boot and outlive the login.
4. Checks that `publicUrl`, with its value from the environment or `agentx/.env`, is `https://<domain>`, with no port, path or query, and that the domain resolves to this server's addresses only, as Let's Encrypt checks it by connecting; a tunnel's domain does not.
5. Installs Caddy from its apt repository when it is missing, writes `/etc/caddy/Caddyfile` once `caddy validate` takes it, opens 80 and 443 when ufw is on, reloads Caddy, and waits up to two minutes for the certificate. A Caddyfile agentx did not write is kept as `Caddyfile.before-agentx`.
6. Chrome for the agents' browser: the pinned agent-browser's `install --with-deps`, which puts Chrome in the user's `~/.agent-browser/` and installs its libraries through sudo. When it fails, setup says so and goes on.
7. Logins and keys.
8. `deploy/setup.sh`.

Caddy sends `/services/*` to agentx serve and everything else to the web app, with Let's Encrypt as its only certificate authority. The coordinator's own routes (`/health`, `/agents`, `/routes`) are not reachable from outside, and the web app must not serve paths under `/services/`.

### `start`, `restart`, `stop`, `status`, `logs`

| Action | Does |
|---|---|
| `start` | Refuses until Caddy serves `publicUrl`. Asks for logins and keys, and stops while an agent lacks its login, runs `deploy/check.sh`, builds the web app, writes the units when they changed (then `daemon-reload`), enables both, restarts the web app on its new build and starts the agents. |
| `restart` | As `start`, but restarts the agents too, which first finish their running work. |
| `stop` | Disables and stops both, so they stay stopped after a reboot. The agents finish their running work first. |
| `status` | `systemctl --user status` of both, with their latest log lines. |
| `logs [journalctl options]` | Follows both journals. |

The units, in `~/.config/systemd/user/`, are named after the project's folder: `<project>-agents` runs the pinned `agentx/node_modules/@cognisphere-sh/agentx/dist/cli/agentx.js serve` with the Node that runs `agentx server`, with `KillMode=mixed` and `TimeoutStopSec=600`, so a stop reaches `agentx serve` alone and lets running work finish; `<project>-web` runs `next start` on `127.0.0.1:3000` in `web/`. Both put that Node's folder first on their PATH, so the commands the agents run use it too, restart on failure after 10 s, and start at boot.

A deploy is `git pull`, `pnpm install`, `agentx server restart`.

### The web app's builds

`next start` serves the files of its build folder, so a build into that folder would break the running app. Builds take turns between `web/.next-a/` and `web/.next-b/` ([D107](#d107)):

1. `next build` writes into the folder the app is not serving, with `AGENTX_WEB_DIST_DIR` naming it; the template's `web/next.config.ts` sets `distDir: process.env.AGENTX_WEB_DIST_DIR ?? ".next"`, so `next dev` keeps `.next`.
2. A build that fails, or a `BUILD_ID` in the folder older than the build, as when `next.config.ts` ignores the variable, stops the command; the running app keeps its build.
3. `web/.agentx-web.env` names the new folder, and the web unit, which reads it, starts again on it. The other folder keeps the previous build until the next one.

`next build` adds to `tsconfig.json` the types folders of its build folder that `include` lacks, and never removes one. The template's `tsconfig.json` lists those of `.next`, `.next-a` and `.next-b`, with the other settings Next adds, so a build on the server changes no checked-in file.

## Logins and keys

`agentx dev`, `agentx server setup`, `start` and `restart` check, before they start anything ([D108](#d108)):

- **Each agent's model login.** The provider is `defaultProvider` in the agent's `.pi/settings.json`, else in `agentx/.pi/settings.json`; Pi's `auth check` for it runs as the agent runs Pi, so a key in the agent's `.env` counts, and refreshes an expired login. A missing one runs Pi's `auth login`, with `--no-browser` over SSH, as `agentx login` does, and the check runs again: while it fails, as after a cancelled login or without a terminal, the command stops before anything starts, with a line that names `agentx login`. An agent that names no provider is said, and not checked.
- **The API token**, the variable `apiToken` in `agentx.json` names, `AGENTX_API_TOKEN` in a new project: made in `agentx/.env`, at random, when missing or empty.
- **The services' values**: each variable that `services` in `agentx.json` names as `"$NAME"` and that has no value ([values](../coordinator-runtime/README.md#config-and-values)), such as `COMPOSIO_API_KEY` or an agent's `TELEGRAM_BOT_TOKEN_MAIN`.

A key is missing when nothing gives it a value and `agentx/.env` does not answer it: a commented-out line, `# NAME=`, is no answer. The question shows what the env template says of the key, else where `agentx.json` names it, and writes the answer into the file, on the line that names it in a comment, else at the end. An empty answer writes `NAME=`, which answers it, so it is not asked again; Ctrl-C at a question stops the command before anything starts. Without a terminal, each missing key is listed, and the command goes on.

`agentx serve` asks nothing: under systemd it has no terminal. After it starts, it logs each agent with no login for its provider, which nothing else reports before the agent runs; the services say why they are off themselves.

## The project's own scripts

`init-project` writes `deploy/check.sh` and `deploy/setup.sh`, each a comment saying when it runs and a commented-out example. The commands run them with bash in the project's root, so they need no executable bit; a missing one is skipped.

- `deploy/check.sh` runs before `agentx dev`, `agentx server start` and `restart` start anything, for what only the project needs, such as a key that one of its extensions reads. A non-zero exit stops the command.
- `deploy/setup.sh` runs at the end of `agentx server setup`, for what else the project needs on the server. It runs with each setup, so it does only what is missing.

## Limits

- One project per server: the Caddyfile, and ports 3000 and 3100, are the project's.
- Only Ubuntu, with apt and systemd; other hosts are later targets.
- `upgrade-project` adds no files and changes no `web/` file ([D100](#d100)). When `next build` writes elsewhere than the folder it was given, `agentx server start` stops and names the line `web/next.config.ts` needs.

## Decisions

<a id="d7"></a>
### D7. `init-project` runs `git init`, which bounds Pi's search for skills

- **Decision.** `init-project` runs `git init`, and stops with an error if it fails.
- **Why.** Pi searches for `.agents/skills` in the working directory and each parent up to the git root. Without a repository, folders above the project would add skills to its agents.
- **Consequence.** `~/.agents/skills` still loads, but the system prompt extension hides it from the model.

<a id="d12"></a>
### D12. npm package `@cognisphere-sh/agentx`; the command is `agentx`

- **Decision.** The package is `@cognisphere-sh/agentx`, in its publisher's scope. Its command is `agentx`, which `npx @cognisphere-sh/agentx` and `pnpm dlx @cognisphere-sh/agentx` run, since it is named after the package.
- **Why.** `agentx` on npm is someone else's package, so `npx agentx` would run their code. npm refuses an unscoped name that differs from an existing one only by punctuation, such as `agentx`; a scope has no such check.
- **Consequence.** A project's code imports agentx's types from `@cognisphere-sh/agentx`, and `project.ts` names the package once, as `agentxPackage`.

<a id="d14"></a>
### D14. `web/` and `agentx/` are independent packages

- **Decision.** No workspaces: `web/` and `agentx/` each have their own `package.json`, lockfile and `node_modules`; the root has only scripts.
- **Why.** The app and the agents deploy apart, and the app must not pull in Pi.

<a id="d15"></a>
### D15. Any `agentx` hands over to the copy the project pins

- **Decision.** Every command but `init-project` runs the agentx installed in the project, and stops with "run pnpm install" if it is not installed.
- **Why.** A global `agentx` may be another version, with another Pi and other templates.
- **Consequence.** In a fresh clone, nothing but `init-project` works until `pnpm install`.

<a id="d30"></a>
### D30. `agentx event` takes metadata as repeated `--meta name=value`

- **Decision.** Each fact is one `--meta <name>=<value>`; the value may contain `=`.
- **Why.** No JSON to quote in the shell, and a misspelt option is an error instead of a stray fact.

<a id="d45"></a>
### D45. Every command is the developer's and runs in the project; `event deliver` gives an agent an event

- **Decision.** The CLI is the developer's, to make a project, run it and look after it. Every command but `init-project` runs in the project root, `agentx/` or `agentx/agents/`, A command about an agent takes its name (`init-agent`, `remove-agent`, `upgrade-agent`); one about a thread or an event of an agent names the agent with `--agent`. `event deliver` is a person's way to give an agent an event, and the only one the CLI has ([D124](../agent-runtime/agent/README.md#d124)). An agent runs only as the process the coordinator starts for it ([supervisor](../agent-runtime/supervisor/README.md)); it sends with a call to the relay's `send` route, as it calls every service, and runs no command of the CLI.
- **Why.** One place to stand for every command, and the agent's directory holds nothing a person runs. A person delivers and the agent sends, which go different ways ([D48](../agent-runtime/events/README.md#d48)). An agent run alone could call no service, so `agentx serve` and `agentx dev` are how agents run.

<a id="d94"></a>
### D94. A person removes a thread with `agentx remove-thread`, which takes its episodes out of the memory index too, and only while the thread is idle

- **Problem.** A person may want a thread gone, with what the agent remembers of it. Its sessions are Pi's files, its episodes are rows in the memory index, and the agent's process can start the thread whenever an event comes.
- **Decision.** `agentx remove-thread` refuses in the agent's processes, while a process holds the thread and while events wait for it. It holds the thread's lease while it deletes the thread's folder, then the thread's rows in the index, in one transaction. It opens the index through `index-db.ts`, which loads nothing of Pi.
- **Why.** The lease keeps a session from starting on the thread meanwhile, and waiting events would start it again. Only the thread's own session indexes its files ([memory](../agent-runtime/pi/pi-package/memory/README.md#d91)), so nothing adds its episodes back. What the agent remembers is for a person to remove, not the agent. Loading Pi takes most of a second, which every command would pay, since the CLI imports its commands up front.
- **Consequence.** The thread's settled events stay on the queue. An event for the thread later starts it again, with new sessions.

<a id="d99"></a>
### D99. `agentx upgrade-project` installs the latest agentx, and the new copy brings the files up to its own templates

- **Problem.** A project pins one agentx, and every command runs that copy ([D15](#d15)), which has the old templates. A new version may add settings and keys that the project's files lack.
- **Decision.** `upgrade-project` asks pnpm for `@cognisphere-sh/agentx@latest`. When the project pins another version, it installs the latest with `pnpm add --save-exact`, then runs the new copy's `upgrade-project`, which finds itself the latest and brings the files up to its own templates. A pin that is not a version, such as a `link:` to a checkout, is not looked up: the files are brought up to the agentx installed.
- **Why.** Only the new version knows its templates. The same command hands over with no hidden flag: the second run finds nothing to install.
- **Consequence.** A project that pins a version without `upgrade-project` upgrades once by hand: `pnpm add --save-exact @cognisphere-sh/agentx@latest` in `agentx/`, then `agentx upgrade-project`.

<a id="d100"></a>
### D100. An upgrade adds what the templates have and the files lack, and changes no value

- **Problem.** A new version adds settings and keys. The project's and the agents' files are the developer's: checked in, or holding secrets.
- **Decision.** `upgrade-project` adds to `agentx.json` the keys of its template that it lacks, to `agentx/.env` each paragraph of the template that names a variable the file does not, and a commented-out line for each other variable `agentx.json` names, and to `.gitignore` the template's lines it lacks. For each agent it does what `upgrade-agent` does: it adds to `.pi/settings.json` each `agentx` setting the agent lacks, at any depth, with the template's value, and moves each Pi package the agent lists to the version the template pins for it; it adds to the agent's `.env` the template's keys it does not name. A missing `.env` is written from the template. Values, lists, Pi's other settings and packages the agent does not list stay as they are. What an earlier agentx kept in another place moves, with its value, to where this one reads it: a listed agent's `agentx.composio` with a user id, to its entry in `services.composio.agents`. What this one no longer reads goes: `services.composio.webhookSecret`, and `COMPOSIO_WEBHOOK_SECRET`'s lines in `agentx/.env`.
- **Why.** Running it again changes nothing, and what it changes shows in `git diff`. Pi's settings in the template are a start the developer changes, not defaults, so a package the developer removed stays removed. A setting the developer deleted comes back with the template's value, so a setting is turned off by its value, such as `"systemPrompt": []`.
- **Rejected.** Comparing the old version's templates with the new one's, to add only what is new: the old templates are gone once the new version is installed, and `upgrade-agent` alone has no old version. Copying every template file the agent lacks: a developer may have removed `system_prompt/1-role.md` or `event_router.ts` on purpose.

<a id="d105"></a>
### D105. Running a project on a laptop or a server is agentx's, and a project adds only its own scripts

- **Problem.** Every project needs the same steps to run its web app and agents locally and on a server, and wrote them as scripts of its own.
- **Decision.** `agentx dev` and `agentx server` do them. What only one project needs goes into its `deploy/check.sh` and `deploy/setup.sh`, which the commands run.
- **Why.** A project gets the steps, and every fix to them, with the agentx it pins. The checks agentx can know, such as each agent's login, stay out of the project's scripts.
- **Rejected.** Scripts in the project template: copied once at `init-project` and never upgraded, as `upgrade-project` adds no files ([D100](#d100)).

<a id="d106"></a>
### D106. A server is Ubuntu, with Caddy for HTTPS and systemd user services

- **Decision.** `agentx server` targets Ubuntu. Caddy is the reverse proxy, and gets and renews the certificate. The two processes are systemd user services, with lingering on. Node comes from NodeSource's apt repository.
- **Why.** Caddy's config is a few lines and needs no certificate tooling. systemd is on every Ubuntu, logs to the journal with rotation, and drains a stop with `KillMode=mixed` and `TimeoutStopSec`. User services need no sudo to start and stop. NodeSource puts Node in `/usr/bin`, where `apt upgrade` patches it.
- **Rejected.** nginx with certbot and a renewal timer. pm2, which starts at boot through a systemd unit anyway, and whose stop settings would need changing to let running work finish. Docker, which needs volumes for storage, Pi's login and the browser's profiles, and an image per deploy. nvm, whose Node is on the PATH of interactive shells only.

<a id="d107"></a>
### D107. The web app builds beside the running one, in two folders in turn

- **Problem.** `next build` rewrites the build folder that a running `next start` serves.
- **Decision.** Builds alternate between `web/.next-a/` and `web/.next-b/`, which `next.config.ts` takes from `AGENTX_WEB_DIST_DIR`; the web unit reads the serving one from `web/.agentx-web.env`, and starts again on the new build.
- **Why.** The app is down only while `next start` starts, and the previous build stays until the next. Each build is served from the folder it was built in. Next's cache in the folder is kept from one build to the next but one.
- **Rejected.** Stopping the app for the build, which takes minutes. Building into a fresh folder and renaming it: Next records its build folder in the build, such as in `required-server-files.json`.

<a id="d108"></a>
### D108. The commands a person types start nothing without each agent's login, and ask for keys; `agentx serve` only logs a missing login

- **Problem.** A project that lacks a model login or a key starts and fails later, in an agent's run or a service's start.
- **Decision.** `agentx dev`, `agentx server setup`, `start` and `restart` run the login of each agent that lacks one and stop when it still lacks it, ask for each missing key and write it, and make the API token. `agentx serve` logs each agent with no login. A skipped key is written empty, and not asked again.
- **Why.** An agent with no login fails every event that needs its model, while a service without its key is off alone and the rest runs. Under systemd `agentx serve` has no terminal, and under `agentx dev` its questions would mix with Next's output. The keys are the variables the services' config names, and the project template's text says what each is for; the keys of an agent's own processes are its `deploy/check.sh`'s.
- **Rejected.** Every variable `agentx/.env` names in a comment: the file keeps lines for values that no service reads any more.

<a id="d111"></a>
### D111. `agentx/` tells pnpm which install scripts to skip

- **Problem.** pnpm 11 stops an install whose dependencies have install scripts it was not told about. agentx's dependencies have three: Pi's `@google/genai` and `protobufjs`, and `agent-browser`.
- **Decision.** The template's `agentx/pnpm-workspace.yaml` lists them under `allowBuilds` as `false`, as agentx's own `pnpm-workspace.yaml` does.
- **Why.** None of them needs its script: agent-browser links its native binary when it first runs. Skipping them installs nothing a project did not ask for.
- **Consequence.** When agentx gains a dependency with an install script, both files list it. npm reads neither file and runs the scripts.
