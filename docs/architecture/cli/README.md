# CLI

The `agentx` command, from the npm package `@cognisphere-sh/agentx` ([D12](#d12)). It is the developer's alone: create projects and agents, run a project on a laptop or a server, log it in to a model, and give an agent an event. No process of an agent or of the coordinator runs it, and no command runs in an agent directory. The code is in `src/cli/` and builds to `dist/cli/agentx.js`, which `package.json` `bin` names as `agentx`. What `init-project` creates: [project](project/README.md). Running a project: [deploy](deploy/README.md).

| File | Role |
|---|---|
| `agentx.ts` | Entry point. Hands over to the pinned copy, then runs the command. On failure, prints the error or the usage and exits 1. |
| `copy-template.ts` | Copies `templates/<name>` into a missing or empty directory, naming each `env` and `gitignore` file with a dot. Writes the JSON files the CLI changes, indented with tabs. |
| `pinned-cli.ts` | Finds the CLI the project pins, and runs it ([D15](#d15)); `upgrade-project` runs the copy it installed the same way ([D99](#d99)). |
| `agent-root.ts` | Finds the project's `agentx/` a command runs in. |
| `confirmed.ts` | Asks a person a question: to confirm what `remove-agent` and `remove-thread` delete, or for a login or a key. |
| `template-sync.ts` | Adds what a template has and a project's or agent's file lacks, for `upgrade-project` and `upgrade-agent` ([D100](#d100)), and a line in `agentx/.env` for each variable `agentx.json` names, for `init-agent` and `upgrade-project`. |
| `commands/<name>.ts` | One file per command. |
| `deploy/` | What `dev` and `server` share and do: the questions for logins and keys, the tunnel, the server's setup, files and web builds ([deploy](deploy/README.md)). |

## Commands

| Command | Does |
|---|---|
| `agentx init-project [name]` | Creates `<name>/`, or fills the current directory, which must be empty. Pins `@cognisphere-sh/agentx` at its own version ([D14](project/README.md#d14)) and runs `git init` ([D7](project/README.md#d7)). |
| `agentx init-agent <name>` | In the project root, `agentx/` or `agentx/agents/`. Creates `agentx/agents/<name>` from the template, with its `.env` for its variables ([D43](../agent-runtime/agent/README.md#d43)), its [storage](../agent-runtime/agent/README.md#storage) and the link to it, and lists it in `agentx.json` ([D63](../coordinator-runtime/README.md#d63)), with its [Composio](../coordinator-runtime/services/composio/README.md#each-agents-entry) entry, `{ "userId": "<name>@<project>", "triggers": false, "session": { "toolkits": { "enable": [<seven toolkits>] } } }` ([D38](../coordinator-runtime/services/composio/README.md#d38)), and its [Telegram](../coordinator-runtime/services/telegram/README.md#setup) bot, `{ "botToken": "$TELEGRAM_BOT_TOKEN_<NAME>", "chats": [] }`. Adds to `agentx/.env` a commented-out line, `# NAME=`, for each variable `agentx.json` names that the file lacks, after one that says where. Names use letters, digits and dashes. |
| `agentx remove-agent <name> [--yes]` | In the project root, `agentx/` or `agentx/agents/`. Deletes the agent's folder, its state and its entry in `agentx.json`, with its Telegram entry, which `init-agent` added, and takes it off the other agents' `canSendTo`. Lists them and asks first; only `y` or `yes` deletes, and input that ends unanswered, as with Ctrl-C, keeps them. `--yes` skips the question. Refuses while the agent runs. |
| `agentx upgrade-project` | In the project root, `agentx/` or `agentx/agents/`. Moves `@cognisphere-sh/agentx` to the latest version in the registry and installs it, with pnpm ([D99](#d99)). Then names with `"$NAME"` the secrets that an earlier `agentx.json` gives by a variable's name alone: each Telegram bot's `"$TELEGRAM_BOT_TOKEN_<AGENT>"`, and an API's `auth.secret`; moves each listed agent's `agentx.composio` of an earlier agentx, its user id and session policy, from its `.pi/settings.json` to its entry in `services.composio.agents`, with `"triggers": false`; and takes out `services.composio.webhookSecret` and `COMPOSIO_WEBHOOK_SECRET`'s lines in `agentx/.env`, since the Composio service takes the webhook's secret from Composio. Then adds what the templates have and the project lacks: keys of `agentx.json`, keys of `agentx/.env`, a line in `agentx/.env` for each other variable `agentx.json` names, lines of `.gitignore`; and upgrades every agent, as `upgrade-agent` does ([D100](#d100)). Prints each change. |
| `agentx upgrade-agent <name>` | In the project root, `agentx/` or `agentx/agents/`. Adds to the agent's `.pi/settings.json` the `agentx` settings it lacks, with the template's values, and to its `.env` the keys it does not name; moves the Pi packages it lists to the versions the template pins ([D100](#d100)). Changes no other value. Prints each change. |
| `agentx serve [--host <host>] [--port <port>]` | In the project root, `agentx/` or `agentx/agents/`. Runs every agent and the services of the [coordinator](../coordinator-runtime/README.md), and serves its API on `127.0.0.1:3100` unless told otherwise. Logs each agent with no login for its model provider. |
| `agentx dev` | In the project root, `agentx/` or `agentx/agents/`, on a laptop: asks for the logins and keys the project lacks, runs `deploy/check.sh`, opens an ngrok tunnel to the agents, and runs them, as `serve` does, and the web app with `next dev` ([deploy](deploy/README.md#agentx-dev)). |
| `agentx server setup\|start\|restart\|stop\|status\|logs` | The same, on the project's Ubuntu server: sets it up, with Caddy for HTTPS, and runs the agents and the web app as systemd user services ([deploy](deploy/README.md#agentx-server)). |
| `agentx login [<provider>]` | In the project root, `agentx/` or `agentx/agents/`. Logs the project in to a model provider, or without one to each `defaultProvider` its agents name, with Pi's own login in this terminal ([Pi](../agent-runtime/pi/README.md#the-model-login)). Every agent of the project uses the login. Refuses to run in the agent's processes. |
| `agentx remove-thread <thread-id> --agent <name> [--yes]` | In the project root, `agentx/` or `agentx/agents/`. Deletes a Pi thread of the agent `<name>`: its sessions, `storage/sessions/<thread-id>/`, and its episodes in the agent's [memory](../agent-runtime/pi/pi-package/memory/README.md) ([D94](#d94)). Says what it deletes and asks first, as `remove-agent` does; `--yes` skips the question. Refuses in the agent's processes, while a process holds the thread, and while events wait for it, before the question and again after. |
| `agentx event deliver --agent <name> [options] [--] <content>` | In the project root, `agentx/` or `agentx/agents/`. A person gives the agent `<name>` an event, straight into its inbox, with no `agentx serve`, and makes the agent's storage when it is missing, as after a fresh clone. Refuses to run in the agent's processes. |

`agentx event deliver` takes `--agent <name>` (the agent it is for, always), `--thread-id <id>` (without it, the router picks), `--key`, `--do-not-steer`, `--silent`, `--meta <name>=<value>` ([D30](#d30)) and `--file <path>` (from where the person stands). It adds `source: cli` unless `--meta source=…` says otherwise, and prints the event's id ([Events](../agent-runtime/events/README.md#sending-and-delivering)).

Every command but `init-project` runs in the project root, `agentx/` or `agentx/agents/`. Flags are lower case with dashes, like Pi's; `--thread-id` names the folder of the thread's Pi sessions ([D21](../agent-runtime/pi/README.md#d21)).

## Where the command comes from

The pinned agentx is in `agentx/node_modules`. Start it with `pnpm exec agentx` in `agentx/` or `agentx/agents/`, `pnpm agentx` in the project root, or a global `agentx`.

Whichever copy starts, the pinned copy does the work ([D15](#d15)). `pinnedCli` looks in the current directory and each parent for the package that pins `@cognisphere-sh/agentx`.

- Not installed: the command stops and says to run `pnpm install`.
- Another copy: agentx runs the pinned one with the same arguments and exits with its status. While it runs, the outer copy ignores `SIGINT`, so the pinned copy decides what Ctrl-C means, and passes `SIGTERM` on.
- Outside a project, and for `init-project`, the running copy does the work.

## Conventions

- `serve` and `event` only read their arguments and call the coordinator runtime. `init-project`, `init-agent`, `remove-agent`, `upgrade-project`, `upgrade-agent`, `remove-thread`, `login`, `dev` and `server` are the developer's tools, and keep their logic in the CLI; `dev` runs the coordinator as `serve` does. The runtimes never import the CLI.
- Commands throw an `Error` with a message for the user; only `agentx.ts` prints it and exits.
- `event` and `service` read their options with Node's `parseArgs` in strict mode, so an unknown option is an error.

## Decisions

<a id="d12"></a>
### D12. npm package `@cognisphere-sh/agentx`; the command is `agentx`

- **Decision.** The package is `@cognisphere-sh/agentx`, in its publisher's scope. Its command is `agentx`, which `npx @cognisphere-sh/agentx` and `pnpm dlx @cognisphere-sh/agentx` run, since it is named after the package.
- **Why.** `agentx` on npm is someone else's package, so `npx agentx` would run their code. npm refuses an unscoped name that differs from an existing one only by punctuation, such as `agentx`; a scope has no such check.
- **Consequence.** A project's code imports agentx's types from `@cognisphere-sh/agentx`, and `pinned-cli.ts` names the package once, as `agentxPackage`.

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

- **Decision.** The CLI is the developer's, to make a project, run it and look after it. Every command but `init-project` runs in the project root, `agentx/` or `agentx/agents/`, and one that is about a single agent names it with `--agent`. `event deliver` is a person's way to give an agent an event, and the only one the CLI has ([D124](../agent-runtime/agent/README.md#d124)). An agent runs only as the process the coordinator starts for it ([supervisor](../agent-runtime/supervisor/README.md)); it sends with a call to the relay's `send` route, as it calls every service, and runs no command of the CLI.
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
