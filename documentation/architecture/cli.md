# CLI

The `agentx` command, from the npm package `@cognisphere-sh/agentx`. A developer uses it to create a project and its agents, upgrade the project, and run it on a laptop or a server. The code is `src/cli/`, built to `dist/cli/agentx.js`: `agentx.ts` is the entry point, `commands/<name>.ts` each command, and `deploy/` the parts of `dev` and `server`.

## Commands

Every command but `init-project` runs in the project root, `agentx/` or `agentx/agents/`.

| Command | Does |
|---|---|
| `agentx init-project [name]` | Creates `<name>/` from the project template, or fills the current directory if it is empty. Pins agentx at its own version and runs `git init`, so Pi loads no skills from the folders above ([Pi reference](agent-runtime/pi-reference.md#skills-discovery)). |
| `agentx init-agent <name>` | Creates `agentx/agents/<name>` (letters, digits and dashes) from the agent template, with its storage. Lists it in `agentx.json` with [its defaults](contract.md#agentjson), a Composio user id `<name>@<project>` and the variable for its Telegram bot's token, and adds a commented-out line to `agentx/.env` for each new variable. |
| `agentx upgrade-project` | Installs the latest agentx, then lets that copy add what its templates have and the project lacks ([below](#design)). Prints each change. |
| `agentx login [<provider>] [--api-key] [--no-browser]` | Logs the project in to a model provider with Pi's own login, which every agent uses. With no provider, to each `defaultProvider` the agents name. `--api-key` saves a key instead; `--no-browser` signs in without a browser. |
| `agentx serve [--port <port>]` | Runs the coordinator ([how it starts and stops](contract.md#the-coordinator)): every agent and the services, with the API on `127.0.0.1:3100` (`--port 0` picks a free port). Asks nothing; logs each agent with no [model login](#logins-and-the-api-token). |
| `agentx dev` | Runs the project on a laptop ([below](#agentx-dev)). |
| `agentx server setup\|start\|stop [--force]\|status\|logs\|backup\|restore [<backup>] [--yes]` | Runs the project on an Ubuntu server, and backs up its storage ([below](#agentx-server)). |
| `agentx remove-thread <thread-id> --agent <name> [--yes]` | Deletes a thread of an agent: its sessions, and its episodes in the agent's memory. Asks first unless `--yes`. Refuses while the thread runs or has events waiting. |

## The project

What `init-project` creates from `templates/project/`:

```
my-project/
  package.json          scripts: install (both packages and the agents' Chrome), dev, build, agentx
  .gitignore
  deploy/               check.sh and setup.sh, the project's own steps
  web/                  the Next.js app; its own package
  agentx/               the agents; its own package, which pins agentx
    agentx.json         the project's config, the same on every machine
    .env                this machine's values for the "$NAME"s in agentx.json; gitignored
    .pi/                Pi's directory, shared by all agents; gitignored
    agents/<name>/      one folder per agent
    services/           the project's own coordinator services
    storage/<name>/     each agent's runtime state; gitignored
    .backup/            what backups use on a server; gitignored
```

What `init-agent` creates from `templates/agent/` ([the agent directory](../../docs/architecture/agent-runtime/agent/README.md)):

```
agents/<name>/
  .pi/settings.json     Pi's settings, with the model (openai, gpt-6.2-sol), and agentx's under "agentx"
  .pi/mcp.json          MCP servers
  .pi/knowledge/        system_prompt/, router/, workflows/, schedules/, webhooks/, skills/, extensions/
  storage               a link to agentx/storage/<name>/
```

The agent's storage is in [the contract](contract.md#storage). `web/` and `agentx/` are separate packages with no workspace: they deploy apart, and the app must not pull in Pi. `agentx/pnpm-workspace.yaml` lists the install scripts pnpm skips.

## Running a project

A project is two processes: the agents (`agentx serve`) and the web app (`next`). `agentx dev` runs both on a laptop, `agentx server` on a server.

<a id="logins-and-the-api-token"></a>

Before they start the project, both check:

- **Each agent's model login.** The provider is `defaultProvider` in the agent's `.pi/settings.json`, else in `agentx/.pi/settings.json`. The login is the project's, in `agentx/.pi/auth.json`, checked and made with Pi's own `auth check` and `auth login`. A missing one runs Pi's login (with `--no-browser` over SSH). While it is still missing, or with no terminal to log in, nothing starts. An agent that names no provider runs on any login ([Pi reference](agent-runtime/pi-reference.md#config-locations)), so the project must have at least one. With none, the login is to the provider the agent template names.
- **The API token.** They make it in `agentx/.env` when it is missing.

A missing service key stops nothing: the coordinator logs it, and that service alone is off.

Then they run the project's `deploy/check.sh`; a failure stops them.

### `agentx dev`

1. Opens an ngrok tunnel to the agents and sets `AGENTX_PUBLIC_URL` to its address for this run. With no tunnel, the run has no public address, and the services that need one are off.
2. Does the checks above.
3. Runs the coordinator and `next dev`. If `web/` is not installed, only the agents run.

Ctrl-C stops everything at once ([what that means for running work](agent-runtime/runtime.md#the-agents-process)). A Telegram bot and a Composio project each send to one address, so a laptop's `agentx/.env` needs its own bots and Composio key, never the server's.

### `agentx server`

For Ubuntu. Run it as the project's user, without sudo; it calls `sudo` when it needs root. Caddy serves HTTPS. The agents and the web app are systemd user services, `<project>-agents` and `<project>-web`, which restart after a crash. The [server guide](../../docs/user_guides/run_on_a_server.md) says what a server needs first.

<a id="setup"></a>

| Action | Does |
|---|---|
| `setup` | Does what the server lacks, so it can run again: lingering, so the services start at boot; Caddy, with a certificate for the domain of `publicUrl`, which must be `https://<domain>` with its DNS pointing here; the system libraries of the agents' Chrome; restic and the [backups'](#backups) repository; the logins and the token; then `deploy/setup.sh`. |
| `start` | Refuses until `setup` has run for `publicUrl`. Does the checks, builds the web app, and starts or restarts both services. Running agents finish their work first. Starts the backups' timer, or removes it when backups are off. |
| `stop [--force]` | Stops both and the backups' timer, and they stay stopped after a reboot. The agents finish their running work first, for up to 10 minutes; with `--force` they stop at once. |
| `status` | Shows both services and the backups with their latest log lines. |
| `logs [journalctl options]` | Follows the logs of both and of the backups, such as with `--since today`. |
| `backup` | Backs up `agentx/storage/` now. Refuses while a backup or a restore runs. |
| `restore [<backup>] [--yes]` | Lists the backups, or replaces `agentx/storage/` with the one named, by its ID or `latest`. Refuses while the agents, the backups' timer or a backup run, and asks first unless `--yes`. |

Caddy sends `/services/*` to the agents, on `127.0.0.1:3100`, and everything else to the web app, on `127.0.0.1:3000`. A deploy is `git pull`, `pnpm install`, `agentx server start`.

### Backups

A server backs up `agentx/storage/`, every agent's state, to an S3 bucket, such as Contabo's Object Storage, with [restic](https://restic.net). `backup` in `agentx.json`:

```json
"backup": {
	"url": "$AGENTX_BACKUP_URL",
	"accessKey": "$AGENTX_BACKUP_ACCESS_KEY",
	"secretKey": "$AGENTX_BACKUP_SECRET_KEY",
	"password": "$AGENTX_BACKUP_PASSWORD",
	"everyHours": 24,
	"keep": 7
}
```

| Key | Default | Meaning |
|---|---|---|
| `url` | none | The bucket and a path, `https://<endpoint>/<bucket>/<path>`, such as `https://eu2.contabostorage.com/my-bucket/my-project`. With no value, as on a laptop, there are no backups. Give each server a path of its own: the backups at a path are counted together for `keep` |
| `accessKey`, `secretKey` | none | The bucket's S3 keys. Needed once `url` has a value |
| `password` | none | What restic encrypts the backups with. Needed once `url` has a value. Keep a copy off the server: without it, no backup can be restored |
| `everyHours` | 24 | How often a backup runs |
| `keep` | 7 | How many backups `url` keeps; each backup forgets the older ones |

- **When it runs.** The timer `start` writes, `<project>-backup`, runs `agentx server backup` when the timer starts or changes, then every `everyHours`, and 15 minutes after each boot. A backup that runs 6 hours fails, so the next one can run. One backup or restore runs at a time, by a lock in `agentx/.backup/` that a killed one does not leave behind.
- **What a backup holds.** All of `agentx/storage/`, which must be a folder, not a link, but the caches of the agents' Chrome, such as `Cache` and `Code Cache`. The agents write their SQLite files, such as the queue, while it runs, so a copy of a file could be torn: each `*.db` file is taken whole with SQLite's backup into `agentx/.backup/databases/`, and the live `.db`, `-wal`, `-shm` and `-journal` files are left out. Any other file, such as the SQLite files of the browser's profile, is taken as it is when restic reads it, and one that goes meanwhile is left out of that backup, which says so in its log. A backup holds `storage/` and `.backup/databases/` as relative paths, so it restores on another server, at another path.
- **Only what changed is uploaded.** restic uploads each piece of a file once; forgetting a backup deletes the pieces no kept backup uses. A lock that a killed backup left in the bucket is removed by the next.
- **A restore.** `agentx server stop`, then `agentx server restore` to list the backups, `agentx server restore <ID>`, and `agentx server start`. It restores into `agentx/.backup/restoring/`, puts each database in its place, then moves the storage it replaces to `agentx/.backup/storage-<time>/`, which it never deletes. On a new server: clone, `pnpm install`, set the backup's values in `agentx/.env` with the old password, `agentx server setup`, then restore and start.

## Design

- **For people only.** The CLI refuses to run inside an agent's processes, and no command gives an agent an event: a person reaches an agent through the coordinator's services, such as Telegram. The runtimes never import the CLI.
- **The pinned copy does the work.** Any `agentx` hands over to the copy installed in the project's `agentx/`, so a project runs its own agentx, Pi and templates. In a fresh clone, run `pnpm install` first.
- **One shape for every command.** A function of its directory and arguments, in its own file. It throws an `Error` for the user; only the entry point prints it and exits.
- **An upgrade adds.** `upgrade-project` adds what the templates have and the project lacks: keys in `agentx.json` and in the `agentx` settings of each agent's `.pi/settings.json`, lines in `agentx/.env` and `.gitignore`, or those files. The one value it changes is a Pi package's version, to the one the template pins. Running it again changes nothing; `git diff` shows what it did. A project that pins agentx as a link stays on it.
- **Running a project is agentx's.** `dev` and `server` hold the steps every project needs, so each fix comes with agentx. What one project alone needs goes in `deploy/check.sh` and `deploy/setup.sh`.

## Limits

- One project per server: the Caddyfile and the two ports are the project's.
- Only Ubuntu, with apt and systemd.
- `server start` builds into `web/.next` while the old app serves it, so pages may fail until the app restarts.
- A failed backup shows only in `status` and `logs`: nothing sends word of it.
- A backup holds `agentx/storage/` only. The model login, in `agentx/.pi/`, and `agentx/.env` are the server's own: keep their values elsewhere.
