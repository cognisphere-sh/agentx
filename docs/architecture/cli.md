# CLI

The `agentx` command, from the npm package `@cognisphere-sh/agentx`. A developer uses it to create a project and its agents, upgrade the project, and run it on a laptop or a server. The code is `src/cli/`, built to `dist/cli/agentx.js`: `agentx.ts` is the entry point, `commands/<name>.ts` each command, and `deploy/` the parts of `dev` and `server`.

## Commands

Every command but `init-project` runs in the project root, `agentx/` or `agentx/agents/`.

| Command | Does |
|---|---|
| `agentx init-project [name]` | Creates `<name>/` from the project template, or fills the current directory if it is empty. Pins agentx at its own version and runs `git init`, so Pi loads no skills from the folders above ([Pi reference](agent-runtime/pi-reference.md#skills-discovery)). |
| `agentx init-agent <name>` | Creates `agentx/agents/<name>` (letters, digits and dashes; not `web` in any case, whose storage is the web app's) from the agent template, with its storage. Lists it in `agentx.json` with [its defaults](contract.md#agentjson), and [blocks](coordinator-runtime/services/services.md#an-agents-blocks) for Composio, with a user id `<name>@<project>`, and for Telegram, with the variables for its bot's token and [the developer's chat](coordinator-runtime/services/telegram.md#config), and adds a commented-out line to `agentx/.env` and `agentx/.env.example` for each new variable. |
| `agentx upgrade-project` | Installs the latest agentx, then lets that copy add what its templates have and the project lacks ([below](#design)). Prints each change. |
| `agentx login [<provider>] [--api-key] [--no-browser]` | Logs the project in to a model provider with Pi's own login, which every agent uses. With no provider, to the provider each agent runs on ([logins](#logins)). `--api-key` saves a key instead; `--no-browser` signs in without a browser. |
| `agentx serve [--port <port>]` | Runs the coordinator ([how it starts and stops](contract.md#the-coordinator)): every agent and the services, with the API on `127.0.0.1` at [the agents' port](#ports), or at `--port` (`--port 0` picks a free port). Asks nothing; once it runs, logs each agent with no [model login](#logins). |
| `agentx dev` | Runs the project on a laptop ([below](#agentx-dev)). |
| `agentx server setup\|start\|stop [--force]\|status\|logs\|backup\|restore [<backup>] [--yes]` | Runs the project on an Ubuntu server, and backs up its storage ([below](#agentx-server)). |
| `agentx remove-thread <thread-id> --agent <name> [--yes]` | Deletes a thread of an agent: its sessions, and its episodes and its entry in the agent's memory. Asks first unless `--yes`. Refuses while the thread runs or has events waiting. |
| `agentx --version`, `-v` | Prints the version of agentx. Inside a project, the version the project pins prints it, as for every command, so an agentx from before this flag answers there with the usage. |

## The project

What `init-project` creates from `templates/project/`:

```
my-project/
  package.json          scripts: install (both packages and the agents' Chrome), dev, build, create-admin (the web app's first admin), agentx
  pnpm-workspace.yaml   pnpm's settings for the root
  .gitignore
  deploy/               check.sh and setup.sh, the project's own steps
  web/                  the Next.js app: sign-in, the app launcher and Settings; its own package
  agentx/               the agents; its own package, which pins agentx
    agentx.json         the project's config, the same on every machine
    .env                this machine's values for the "$NAME"s in agentx.json, each commented out with what it is for; gitignored
    .env.example        the same lines with no values, checked in: a new machine copies it to .env
    .pi/                Pi's directory, shared by all agents; gitignored
    agents/<name>/      one folder per agent
    services/           the project's own coordinator services
    storage/<name>/     each agent's runtime state; gitignored
    storage/web/        the web app's storage: its SQLite database, .app.db, unless it uses Postgres, and its other files
    .backup/            what backups use on a server; gitignored
```

What `init-agent` creates from `templates/agent/` ([the agent directory](../../docs_archived/architecture/agent-runtime/agent/README.md)):

```
agents/<name>/
  .pi/settings.json     Pi's settings, with the model (openai, gpt-6.2-sol), and agentx's under "agentx"
  .pi/mcp.json          MCP servers
  .pi/knowledge/        system_prompt/, router/, workflows/, schedules/, webhooks/, skills/, extensions/
  storage               a link to agentx/storage/<name>/
```

The agent's storage is in [the contract](contract.md#storage), and the web app's in [its doc](web-app.md). `web/` and `agentx/` are separate packages, neither in the root's workspace: they deploy apart, and the app must not pull in Pi. Each has a `pnpm-workspace.yaml` of its own, so pnpm in it stops there and does not install the root; `agentx/`'s lists the install scripts pnpm skips. The root's turns off pnpm's quick check, which looks at the root alone and would skip the install script after a pull that changes only `agentx/` or `web/`.

## Running a project

A project is two processes: the agents (`agentx serve`) and the web app (`next`). `agentx dev` runs both on a laptop, `agentx server` on a server.

<a id="logins"></a>

- **The API token.** Before they start the project, both make it in `agentx/.env` when it is missing. The coordinator gives it to the web app's server, with its address, in [`agentx/storage/web/.api.json`](coordinator-runtime/runtime.md#the-api-server).
- **The model logins.** A project starts without one: an admin signs it in from the web app's [Settings › Models](web-app.md#models-and-logins), or a developer with `agentx login`. The login is the project's, in `agentx/.pi/auth.json`, which every agent uses. Once it runs, `agentx serve` logs each agent with none for the provider it runs on, checked with Pi's own `auth check`: that of the model it runs on when the project sets [`models`](coordinator-runtime/runtime.md#agentxjson), else the agent's own `defaultProvider`, as Pi takes it ([Pi reference](agent-runtime/pi-reference.md#config-locations)). An agent that names no provider runs on any login ([Pi reference](agent-runtime/pi-reference.md#config-locations)); with none, the log names the provider the agent template names. Until the project is signed in, an event that reaches an agent fails, with Pi's reason, after its attempts ([events](agent-runtime/events.md)). A login made while the project runs is used from each thread's next Pi process.

A missing service key stops nothing: the coordinator logs it, and that service alone is off.

Then they run the project's `deploy/check.sh`; a failure stops them.

### Ports

The agents and the web app listen on `127.0.0.1`, each at a port of its own, which `ports` in `agentx.json` sets. A new project has the defaults, and `upgrade-project` adds them; change them such as for another app on the same server:

```json
"ports": { "agents": 3100, "web": 3000 }
```

| Key | Default | The port of |
|---|---|---|
| `agents` | 3100 | `agentx serve`'s API, where Caddy and `agentx dev`'s proxy send `/agentx/*` |
| `web` | 3000, Next's | The web app, where Caddy sends everything else, and where the coordinator calls it for the agents ([the web API](coordinator-runtime/services/proxy.md#the-web-api)) |

- Each is a whole number from 1 to 65535, or a `"$NAME"` whose value is one, from the environment or `agentx/.env` ([values](coordinator-runtime/runtime.md#agentxjson)); on a server, from `agentx/.env`, as the agents' unit gives `agentx serve` no other environment. One left out, as in a project without `ports`, or a `"$NAME"` with no value, is the default. The two must differ. A wrong one stops `agentx serve`, with `--port` too, as the coordinator reads `web`, and `dev`, `server setup` and `server start`, with a message that names it, such as `ports.agents`.
- `agentx serve` listens at `agents`, unless `--port` says otherwise. `agentx dev` runs the coordinator there and `next dev --port <web> --hostname 127.0.0.1`. `agentx server setup` writes both into Caddy's config, and `server start` the web app's into its unit: run both after a change.
- `next dev` stops when its port is taken, and the agents run on without the web app: change `ports.web`.

### `agentx dev`

1. Opens an ngrok tunnel to a proxy of its own, on a free port, that does what Caddy does on a server: `/agentx/*` to the agents, without `/agentx`, and everything else to the web app. It sets `AGENTX_PUBLIC_URL` to the tunnel's address for this run, so that address is the web app's and the agents' alike, as `publicUrl` is on a server. With no tunnel, the run has no public address, and the services that need one are off.
2. Makes the API token when it is missing.
3. Runs the coordinator and `next dev`, each at [its port](#ports), with `AGENTX_DATABASE_URL` set to `database` in `agentx.json`, the one value of `agentx/.env` the web app gets ([the database](web-app.md#the-database)). If `web/` is not installed, only the agents run.

Ctrl-C stops everything at once ([what that means for running work](agent-runtime/runtime.md#the-agents-process)). A Telegram bot and a Composio project each send to one address, so a laptop's `agentx/.env` needs its own bots and Composio key, never the server's.

### `agentx server`

For Ubuntu. Run it as the project's user, without sudo; it calls `sudo` when it needs root. Caddy serves HTTPS. The agents and the web app are systemd user services, `<project>-agents` and `<project>-web`, which restart after a crash.

#### On a Contabo VPS, step by step

These steps take a new Contabo VPS to a running project, with its backups in Contabo's Object Storage. On another Ubuntu server, skip what is Contabo's.

##### 1. The server, and a user for the project

In [Contabo's panel](https://my.contabo.com), order a Cloud VPS with Ubuntu 24.04: pick it by name in the image list, as the latest LTS may be newer. Set the root password, or add your SSH key, when you order. The server's IP is in Contabo's "Your login data!" email, and under Servers & Hosting in the panel.

Log in as root, bring the system up to date, and make the user the project runs as, with sudo:

```sh
ssh root@<server ip>
apt update && apt upgrade -y
adduser deploy
usermod -aG sudo deploy
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy     # when you log in with an SSH key
exit
```

From then on, log in as that user, `ssh deploy@<server ip>`: `agentx server` refuses to run as root, and `systemctl --user` needs a login of the user's own, not `su`.

##### 2. Node, pnpm, git and GitHub's CLI

```sh
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt-get install -y nodejs git
sudo npm install -g pnpm@11
```

Install GitHub's CLI from GitHub's own apt repository, as [its guide](https://github.com/cli/cli/blob/trunk/docs/install_linux.md) gives: Ubuntu 24.04's `gh` package is a version GitHub says no longer works.

```sh
(type -p wget >/dev/null || (sudo apt update && sudo apt install wget -y)) \
	&& sudo mkdir -p -m 755 /etc/apt/keyrings \
	&& out=$(mktemp) && wget -nv -O$out https://cli.github.com/packages/githubcli-archive-keyring.gpg \
	&& cat $out | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg > /dev/null \
	&& sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
	&& sudo mkdir -p -m 755 /etc/apt/sources.list.d \
	&& echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null \
	&& sudo apt update \
	&& sudo apt install gh -y
```

##### 3. The project, from GitHub

```sh
gh auth login
git config --global user.name "<your name>"
git config --global user.email "<your email>"
git clone https://github.com/<owner>/<project>.git
cd <project>
pnpm install
```

`gh auth login` asks a few questions: choose GitHub.com, HTTPS, yes to authenticate Git with your GitHub credentials, and to log in with a web browser. It prints a one-time code: open https://github.com/login/device on your own computer and enter it. GitHub takes no password for git: the login gives git a token, so `git clone` and `git pull` work from then on. The name and email are those of the commits you make on the server, such as of what the agents learned ([limits](#limits)).

##### 4. Buckets for the backups and the agents' files

In Contabo's panel:

1. **Storage > Object Storage (Buckets) > Order Object Storage**: a size, in steps of 250 GB, and a region, such as the VPS's. The region gives the buckets' address: `https://eu2.contabostorage.com` for the European Union, `https://usc1.contabostorage.com` for the United States, `https://sin1.contabostorage.com` for Singapore.
2. **Create Bucket**, on the same page, twice: one for the backups, such as `agentx-backup`, and one for the agents' files, such as `agentx-data`, each with the region and the storage you ordered. Two, as the agents could read and delete the backups in a bucket of their own. Leave both private: do not turn on their Public Sharing.
3. **Account > Security & Access > S3 Object Storage Credentials**: the Access Key and the Secret Key, which both buckets use.
4. **The tenant ID**, for the agents' public files: turn on Public Sharing of one file in the panel to see its link, `https://eu2.contabostorage.com/<tenant id>:<bucket>/<file>`, then turn it off. The ID is the same for every bucket of the storage.

##### 5. The server's values and its domain

`agentx/.env` is gitignored, so a clone has none, but it has `agentx/.env.example`, with a line for each value and no value. Copy it, then set the server's values, `cp agentx/.env.example agentx/.env && nano agentx/.env`:

```sh
AGENTX_PUBLIC_URL=https://<domain>
AGENTX_S3_ACCESS_KEY=<the Access Key>
AGENTX_S3_SECRET_KEY=<the Secret Key>
AGENTX_BACKUP_URL=https://eu2.contabostorage.com/agentx-backup/<project>
AGENTX_BUCKET_URL=https://eu2.contabostorage.com/agentx-data
AGENTX_BUCKET_PUBLIC_URL=https://eu2.contabostorage.com/<tenant id>:agentx-data
```

Set every other value it lists that the project uses, such as `COMPOSIO_API_KEY`, each bot's token, and `AGENTX_DATABASE_URL` for a web app on Postgres. The server needs a Composio key and bots of its own, not the laptop's ([why](#agentx-dev)). `AGENTX_PUBLIC_URL` is the variable `publicUrl` names.

Point the domain's DNS A record at the server's IP. Add an AAAA record only once the server's IPv6 works: on Contabo's VPSes it is off until `enable_ipv6` and a restart turn it on. With Contabo's firewall in front of the server (Network Services in the panel), allow TCP 22, 80 and 443 first.

##### 6. Set up and start

In a terminal (`ssh -t deploy@<server ip>`), in the project's root:

```sh
pnpm agentx server setup     # once, and again when the domain, the ports or the backups' URL change
pnpm agentx server start
pnpm agentx server status
```

`setup` asks for the sudo password. Once the project runs, sign it in to a model provider in the web app's Settings › Models. Or here, with `pnpm agentx login`: a sign-in that ends on a local port needs that port forwarded, for ChatGPT's with `ssh -t -L 1455:127.0.0.1:1455 deploy@<server ip>`, so it completes by itself. What each action does is [below](#what-each-action-does). `start` also starts the backups: once the first has run, `pnpm agentx server restore` lists it.

##### 7. Deploy a change

```sh
git pull
pnpm install
pnpm agentx server start
```

#### What each action does

<a id="setup"></a>

| Action | Does |
|---|---|
| `setup` | Does what the server lacks, so it can run again: lingering, so the services start at boot and run after you log out; Caddy, with a certificate it renews itself for the domain of `publicUrl`, which must be `https://<domain>` with its DNS pointing here, sending to the [ports](#ports); the system libraries of the agents' Chrome; that the [backups'](#backups) bucket opens with its keys; the API token; then `deploy/setup.sh`. |
| `start` | Refuses until `setup` has run for `publicUrl`. Makes the API token when it is missing, runs `deploy/check.sh`, builds the web app, and starts or restarts both services, each at [its port](#ports). The web app's build and unit get `AGENTX_DATABASE_URL`, `database` in `agentx.json`, and nothing else of `agentx/.env`; the units are written readable by the project's user only, as the web app's then holds the database's password. Running agents finish their work first. Starts the backups' timer, or removes it when backups are off. |
| `stop [--force]` | Stops both and the backups' timer, and they stay stopped after a reboot. The agents finish their running work first, for up to 10 minutes; with `--force` they stop at once. |
| `status` | Shows both services and the backups with their latest log lines. |
| `logs [journalctl options]` | Follows the logs of both and of the backups, such as with `--since today`. |
| `backup` | Backs up `agentx/storage/` now. |
| `restore [<backup>] [--yes]` | Lists the backups, or replaces `agentx/storage/` with the one named, by its time or `latest`. Refuses while the agents, the web app, the backups' timer or a backup run, as the web app writes the storage, with its database too when it is the SQLite file, and asks first unless `--yes`. |

Caddy sends `/agentx/*` to the agents, without `/agentx`, and everything else to the web app, each on `127.0.0.1` at [its port](#ports). So every route of the API server is reachable from the internet below `/agentx/`: a private one needs the API token, and an agent route an agent's token.

### Backups

A server backs up `agentx/storage/`, every agent's state, to an S3 bucket, such as Contabo's Object Storage, one snapshot at a time: `<path>/<time>.tar.gz`, such as `my-project/2026-12-03T10-15-00.123Z.tar.gz`. `backup` in `agentx.json`:

```json
"backup": {
	"url": "$AGENTX_BACKUP_URL",
	"accessKey": "$AGENTX_S3_ACCESS_KEY",
	"secretKey": "$AGENTX_S3_SECRET_KEY",
	"everyHours": 24,
	"keep": 7
}
```

| Key | Default | Meaning |
|---|---|---|
| `url` | none | The bucket and a path, `https://<endpoint>/<bucket>/<path>`, such as `https://eu2.contabostorage.com/my-bucket/my-project`. With no value, as on a laptop, there are no backups. Give each server a path of its own: the backups at a path are counted together for `keep` |
| `accessKey`, `secretKey` | none | The bucket's S3 keys, which a new project shares with the [bucket service](coordinator-runtime/services/bucket.md). Needed once `url` has a value |
| `everyHours` | 24 | How often a backup runs |
| `keep` | 7 | How many backups `url` keeps; each backup deletes the older ones |

- **When it runs.** The timer `start` writes, `<project>-backup`, runs `agentx server backup` when the timer starts or changes, then every `everyHours`, and 15 minutes after each boot. A backup that runs 6 hours fails, so the next one can run. One backup or restore runs at a time, by a lock in `agentx/.backup/` that a killed one does not leave behind.
- **What a backup holds.** All of `agentx/storage/`, which must be a folder, not a link, so the API token too, in `storage/web/.api.json`, but the caches of the agents' Chrome, such as `Cache` and `Code Cache`. The agents write their SQLite files, such as the queue, while it runs, so a copy of a file could be torn: each `*.db` file is taken whole with SQLite's backup into `agentx/.backup/databases/`, and the live `.db`, `-wal`, `-shm` and `-journal` files are left out. Any other file, such as the SQLite files of the browser's profile, is taken as it is when it is read. One that goes before it is read is left out, which the log says; one that grows, shrinks or goes while it is read makes the snapshot start again, three times at most. A link is kept as a link, wherever it leads. A snapshot holds `storage/` and `.backup/databases/` as relative paths, so it restores on another server, at another path.
- **How it is made.** The snapshot is written to `agentx/.backup/snapshot.tar.gz`, uploaded through the [AWS SDK](coordinator-runtime/services/services.md#the-s3-client), then deleted. Before the upload, a backup aborts the parts of an upload that a killed one left in the bucket.
- **A restore.** `agentx server stop`, then `agentx server restore` to list the backups, `agentx server restore <time>`, and `agentx server start`. It downloads the snapshot, unpacks it into `agentx/.backup/restoring/`, puts each database in its place, then moves the storage it replaces to `agentx/.backup/storage-<time>/`, which it never deletes. On a new server: clone, `pnpm install`, set the backup's values in `agentx/.env`, `agentx server setup`, then restore and start.

### On another host

Run the two processes as two services of the host, which starts each again after a crash, such as with systemd's `Restart=` or Docker's restart policy:

| Process | Command, from the project root |
|---|---|
| The agents | `node agentx/node_modules/@cognisphere-sh/agentx/dist/cli/agentx.js serve`: the pinned agentx, started directly, so no package manager sits in between and `agentx serve` gets the stop signal itself |
| The web app | `next start --hostname 127.0.0.1 --port <port>` in `web/`, with [the web app's port](#ports), and `AGENTX_DATABASE_URL` set when the database is Postgres ([the database](web-app.md#the-database)). It listens on the host only, so the reverse proxy is the one way to it: the web app trusts the host the proxy forwards ([sign-in](web-app.md#sign-in)) |

A stop lets running work finish ([the coordinator](contract.md#the-coordinator)) only if the signal reaches `agentx serve` alone, and the host waits long enough:

- **systemd** signals every process of the service at once by default, which aborts each run. Set `KillMode=mixed`, and `TimeoutStopSec` to the longest you will wait; `agentx server` sets 10 minutes.
- **Docker** signals the container's first process and waits `stop_grace_period`. Set `init: true`.

Put a reverse proxy, such as Caddy or nginx, in front of [the API server](coordinator-runtime/runtime.md#the-api-server) for TLS, and forward `/agentx/*` to it without `/agentx`, as Caddy does, and the rest to the web app. Point the host's health check at [`GET /health`](coordinator-runtime/runtime.md#the-api-server), and a monitor that alerts a person at [`GET /agents`](coordinator-runtime/agents.md#how-each-agent-is), with the API token: set `AGENTX_API_TOKEN` in `agentx/.env` yourself, as only `agentx dev` and `agentx server` make it.

Keep `agentx/storage/`, `agentx/.pi/` and `agentx/.env` across deploys, such as on a persistent volume, and back up the storage ([limits](#limits)): everything else comes from git.

## Design

- **For people only.** The CLI refuses to run inside an agent's processes, and no command gives an agent an event: a person reaches an agent through the coordinator's services, such as Telegram. The runtimes never import the CLI.
- **The pinned copy does the work.** Any `agentx` hands over to the copy installed in the project's `agentx/`, so a project runs its own agentx, Pi and templates. In a fresh clone, run `pnpm install` first.
- **One shape for every command.** A function of its directory and arguments, in its own file. It throws an `Error` for the user; only the entry point prints it and exits.
- **An upgrade adds.** `upgrade-project` adds what the templates have and the project lacks: keys in `agentx.json` and in the `agentx` settings of each agent's `.pi/settings.json`, lines in `agentx/.env`, `agentx/.env.example` and `.gitignore`, or those files, and the root's and `web/`'s `pnpm-workspace.yaml` when they are missing. The one value it changes is a Pi package's version, to the one the template pins. It never adds `models`, as the template's would move every agent to its default. Running it again changes nothing; `git diff` shows what it did. A project that pins agentx as a link stays on it.
- **Running a project is agentx's.** `dev` and `server` hold the steps every project needs, so each fix comes with agentx. What one project alone needs goes in `deploy/check.sh`, such as a check for a key one of its extensions reads, and `deploy/setup.sh`, such as a system package it uses. A new project has both, as commented stubs.

## Limits

- One project per server: the Caddyfile is the project's.
- Only Ubuntu, with apt and systemd.
- `server start` builds into `web/.next` while the old app serves it, so pages may fail until the app restarts.
- A failed backup shows only in `status` and `logs`: nothing sends word of it.
- Each backup uploads the whole storage, compressed, and needs as much free disk for its snapshot. The snapshots are not encrypted: anyone with the bucket's keys reads them, so keep the bucket private.
- A backup holds `agentx/storage/` only, so not the web app's database when it is Postgres ([the database](web-app.md#the-database)). The model login, in `agentx/.pi/`, and `agentx/.env` are the server's own: keep their values elsewhere.
- What the agents learn goes into their `.pi/knowledge/`, which is checked in, so no backup holds it: commit and push it from the server.
