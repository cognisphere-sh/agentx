# Run a project on a server

A project runs as two processes, side by side:

| Process | Command, from the project root | Port |
|---|---|---|
| The web app | `next start` in `web/` | 3000 |
| The agents | `node agentx/node_modules/@cognisphere-sh/agentx/dist/cli/agentx.js serve` | 3100 |

`agentx serve` runs every agent that `agentx/agentx.json` lists, restarts an agent that stops, delivers what the agents send, and fires their schedules. To add or remove an agent, start it again.

On an Ubuntu server, such as a Contabo VPS, `agentx server` sets the server up and runs both ([how it works](../../documentation/architecture/cli.md#agentx-server)). On a laptop, `agentx dev` runs them with a tunnel ([quick start](quick_start.md)).

## With `agentx server`, on a Contabo VPS

These steps take a new Contabo VPS to a running project, with its backups in Contabo's Object Storage. On another Ubuntu server, skip what is Contabo's.

### 1. The server, and a user for the project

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

### 2. Node, pnpm, git and GitHub's CLI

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

### 3. The project, from GitHub

```sh
gh auth login
git config --global user.name "<your name>"
git config --global user.email "<your email>"
git clone https://github.com/<owner>/<project>.git
cd <project>
pnpm install
```

`gh auth login` asks a few questions: choose GitHub.com, HTTPS, yes to authenticate Git with your GitHub credentials, and to log in with a web browser. It prints a one-time code: open https://github.com/login/device on your own computer and enter it. GitHub takes no password for git: the login gives git a token, so `git clone` and `git pull` work from then on. The name and email are those of the commits you make on the server, such as of what an agent learned ([agents' state](#agents-state)).

### 4. A bucket for the backups

In Contabo's panel:

1. **Storage > Object Storage (Buckets) > Order Object Storage**: a size, in steps of 250 GB, and a region, such as the VPS's. The region gives the bucket's address: `https://eu2.contabostorage.com` for the European Union, `https://usc1.contabostorage.com` for the United States, `https://sin1.contabostorage.com` for Singapore.
2. **Create Bucket**, on the same page: its name, the region, and the storage you ordered. Leave it private: do not turn on its Public Sharing.
3. **Account > Security & Access > S3 Object Storage Credentials**: the Access Key and the Secret Key.

### 5. The server's values and its domain

`agentx/.env` is gitignored, so a new clone has none. Write the server's, `nano agentx/.env`:

```sh
AGENTX_PUBLIC_URL=https://<domain>
AGENTX_BACKUP_URL=https://eu2.contabostorage.com/<bucket>/<project>
AGENTX_BACKUP_ACCESS_KEY=<the Access Key>
AGENTX_BACKUP_SECRET_KEY=<the Secret Key>
AGENTX_BACKUP_PASSWORD=<a password: openssl rand -hex 32 makes one>
```

and every other value `agentx/agentx.json` names, which your laptop's `agentx/.env` lists, such as `COMPOSIO_API_KEY` and each bot's token; for Composio and Telegram, see below which the server needs its own of. `AGENTX_PUBLIC_URL` is the variable `publicUrl` names. The backup URL's last part is a path of this server's own in the bucket. The password encrypts the backups: keep a copy off the server, as without it no backup can be restored ([backups](../../documentation/architecture/cli.md#backups)).

Point the domain's DNS A record at the server's IP. Add an AAAA record only once the server's IPv6 works: on Contabo's VPSes it is off until `enable_ipv6` and a restart turn it on. With Contabo's firewall in front of the server (Network Services in the panel), allow TCP 22, 80 and 443 first.

### 6. Set up and start

In a terminal (`ssh -t deploy@<server ip>`), in the project's root:

```sh
pnpm agentx server setup     # once, and again when the domain or the backups' URL changes
pnpm agentx server start
pnpm agentx server status
```

`setup` asks for the sudo password. It keeps the project's services running after you log out, installs Caddy for HTTPS on the domain with a certificate it renews itself, installs the system libraries of the agents' Chrome, installs restic and makes the backups' repository in the bucket, logs you in to each model provider the agents lack a login for, and runs `deploy/setup.sh`. A sign-in that ends on a local port needs that port forwarded: for ChatGPT's, connect with `ssh -t -L 1455:127.0.0.1:1455 deploy@<server ip>`, so it completes by itself.

`start` starts nothing while an agent has no model login, runs `deploy/check.sh`, builds the web app, and runs both as systemd user services, which start at boot and restart after a crash. Caddy sends `/services/*` to the agents and the rest to the web app; the agents' own routes stay off the internet. It also starts the backups: the first runs at once, then every `backup.everyHours` in `agentx/agentx.json`. Once it has run, `pnpm agentx server restore` lists it.

### 7. Deploy a change

```sh
git pull
pnpm install
pnpm agentx server start
```

| Command | Does |
|---|---|
| `agentx server start` | Also after a change: builds the web app, whose pages may fail meanwhile, then starts both again, the agents once their running work is done. A deploy is `git pull`, `pnpm install`, `agentx server start`. |
| `agentx server stop` | Stops both and keeps them stopped after a reboot. |
| `agentx server status` | Whether each runs, with its latest log lines. |
| `agentx server logs` | Follows both logs; `journalctl` options may follow, such as `--since today`. |
| `agentx server backup`, `restore` | Backs up `agentx/storage/` now; lists the backups, or puts one back while the agents are stopped ([backups](../../documentation/architecture/cli.md#backups)). |

Write what only your project needs into `deploy/check.sh`, such as a check for a key one of its extensions reads, and `deploy/setup.sh`, such as a system package it uses. A new project has both, as commented stubs.

## On another host

Run the two commands above as two services of the host, and start the pinned agentx directly, so no package manager sits in between and `agentx serve` gets the stop signal itself.

## Health and control

Set `AGENTX_API_TOKEN` in `agentx/.env`, the variable `apiToken` in `agentx/agentx.json` names, or let `agentx server` make it, and give it to the web app's server. Every route but `/health` needs it, as `Authorization: Bearer <token>`.

| Route | Answers |
|---|---|
| `GET /health` | 200 while `agentx serve` runs; no token. Point the host's health check here. |
| `GET /agents` | Each agent's state (`starting`, `running`, `restarting`, `failed`, `stopping`, `stopped`), its restarts and how its last process ended. 200 when every agent is `running` or `stopped`, 503 otherwise. Point a monitor that alerts a person here, with the token. |
| `POST /agents/<agent>/stop`, `/start`, `/restart` | Stops an agent once its running work is done, starts it, or both. For the web app's controls. |
| `GET /routes` | Every route, the services' too. |

An agent whose process stops is started again after 1 s, then 2, 4, up to a minute. One that stops 5 times without running 10 minutes in between is `failed` until it is started again with `POST /agents/<agent>/start`, or `agentx serve` starts again. One that stops writing its heartbeat for a minute is killed and started again.

`agentx serve` listens on `127.0.0.1:3100` (`--port`), in plain HTTP. It needs no public address: keep it for the host and the web app, and put a reverse proxy such as Caddy or nginx in front of the app for TLS. When a service takes webhooks, forward only its webhook paths, `/services/<name>/...`, from the internet. `agentx server` does all this.

The host keeps both services running, with systemd's `Restart=` or Docker's restart policy.

## Stopping without losing work

The first `SIGINT` or `SIGTERM` lets every agent finish its running work, then `agentx serve` exits 0. A second one stops the work at once. Events that arrive meanwhile wait in the inboxes.

A stop drains only if the signal reaches `agentx serve` alone, and the host waits long enough:

- **systemd** signals every process of the service at once by default, which aborts each run. Set `KillMode=mixed`, and `TimeoutStopSec` to the longest you will wait; `agentx server` sets 10 minutes.
- **Docker** signals the container's first process and waits `stop_grace_period`. Set `init: true`.

Every interruption costs the events in flight an attempt; an event fails after three. If `agentx serve` is killed, the agents' processes end with it.

## Agents' state

Every agent's state, its sessions, queue, mailboxes and working files, is in `agentx/storage/`, a folder per agent. Keep that folder across deploys, for example as a persistent volume, and back it up; everything else comes from git. `agentx serve` makes each agent's `storage` link when it is missing.

What an agent learns goes into its `.pi/knowledge/`, which is checked in ([customize an agent](customize_an_agent.md#what-the-agent-learns)). On a server, commit and push what the agent wrote there before a deploy replaces the checkout, or it is lost.

## Config and keys

`agentx/agentx.json` holds all of the project's config, checked in and the same on every machine. A value that differs from one machine to the next, such as `publicUrl`, and every secret are `"$NAME"`, the variable that holds it ([config and values](../architecture/coordinator-runtime/README.md#config-and-values)):

```json
"publicUrl": "$AGENTX_PUBLIC_URL",
"apiToken": "$AGENTX_API_TOKEN",
"services": { "composio": { "apiKey": "$COMPOSIO_API_KEY" } }
```

Each machine sets the values in its own `agentx/.env`, gitignored, which no agent reads: your laptop's for `agentx dev`, a test server's and the production server's. A new project's has a commented-out line for each, with what it is for, and `init-agent` adds the lines of each new agent, such as its bot's token. A variable set in the environment `agentx serve` starts in wins over the file. These are yours alone: no agent sets one.

`agentx serve` logs each value the config names that has none. `agentx dev` and `agentx server` make `AGENTX_API_TOKEN` themselves.

Each agent gets the environment `agentx serve` was started with, plus its own `agentx/agents/<name>/.env`; a variable in the environment wins. An agent's `.env` holds variables of its own, such as a bucket's name, and no secret. `agentx serve` leaves every variable `agentx.json` names out of the agents' environment.

## Composio's events

An agent can get an event each time one of its Composio triggers fires, such as a new email in its Gmail. Composio sends every trigger event of a Composio project to one webhook, and `agentx serve` delivers each to the agent whose Composio user id the trigger was made for ([Composio service](../architecture/coordinator-runtime/services/composio/README.md)).

1. Set the project's `publicUrl`, and forward `/services/composio/webhook` from the internet to `agentx serve`, as `agentx server setup` does. At each start, `agentx serve` points the Composio project's webhook at `<publicUrl>/services/composio/webhook` and takes its signing secret from Composio: there is nothing to set in Composio's dashboard or copy into `agentx/.env`. The project's Composio key needs Composio's permissions on webhook subscriptions. When it cannot, `agentx serve` logs why and tries again every 5 minutes.
2. Let the agent make its triggers: `"triggers": true` in its entry, `services.composio.agents.<agent>` in `agentx.json`, and start `agentx serve` again. Then ask it, for example "tell me when an email from my bank arrives": it finds the trigger and makes it on the account it connected. The project's Composio key needs Composio's Triggers permissions. A trigger belongs to the Composio project it was made in, so in each environment the agent makes its own.

Each event reaches the agent's router with `source: composio`, the trigger's slug in `trigger`, and the event's data in the file `data.json`; route it as any event ([send events](send_events.md)). An event Composio sends again is added once.

Use one Composio project per environment: a project has one webhook URL, and each `agentx serve` points it at itself when it starts, which `agentx serve` logs. On a laptop, `agentx dev` points it at its tunnel, so give the laptop's `agentx/.env` the key of a Composio project of its own, or it takes the server's events.

## Telegram

An agent can have a Telegram bot: people in the chats you list write to it, and it answers there ([Telegram service](../architecture/coordinator-runtime/services/telegram/README.md)).

1. Make a bot with [@BotFather](https://t.me/BotFather) for each agent, and put its token in `agentx/.env` under the variable its `botToken` names, such as `TELEGRAM_BOT_TOKEN_MAIN=...` for `main`. Each agent needs a bot of its own, and no agent gets a token. Without one the agent has no bot, and the others go on.
2. In `agentx/agentx.json`, list the agent's chats. `init-agent` lists each agent with its `botToken` and no chats:

   ```json
   "services": {
   	"telegram": {
   		"agents": {
   			"main": { "botToken": "$TELEGRAM_BOT_TOKEN_MAIN", "chats": [123456789] },
   			"support": { "botToken": "$TELEGRAM_BOT_TOKEN_SUPPORT", "chats": [-1001234567890] }
   		}
   	}
   }
   ```

   A private chat's id is the person's Telegram user id; a group's is negative. In a group, the bot gets only commands and replies to it, unless you turn its privacy mode off with @BotFather's `/setprivacy`. A message from a chat not listed is dropped, and its id is in `agentx serve`'s log, so to find a chat's id, write to the bot and read the log.
3. Forward `/services/telegram/` from the internet to `agentx serve`, as `agentx server` and `agentx dev` do, and start it again. It points the bot's webhook at `<publicUrl>/services/telegram/<agent>`; it logs `Service "telegram" is off` and why when it cannot.

Each message reaches the agent's router with `source: telegram`, its chat in `chat` and its sender in `from`, with the photos and files it carries in the event's folder. When the agent asks a question with buttons, a tap reaches it the same way, with the button's text as content and the button in `button`, and the buttons leave the question with the choice written under it.

The agent answers through the same service, which calls Telegram's Bot API as its bot: text, photos, albums, files, edits, topics and buttons, in the chats you listed.

## Webhooks

An agent can give an outside service a URL to call when something happens, such as Retell when a call ends, and each request runs one of the agent's workflows. The agent makes and keeps these webhooks itself, by calling the webhooks service, and sets each URL at the service with its Composio tool, or with an API of its own whose key you give it ([webhooks service](../architecture/coordinator-runtime/services/webhooks/README.md)). The service needs the project's `publicUrl`; without it, `agentx serve` logs `Service "webhooks" is off`, the agent's call fails, and its skill tells it to ask you to set it. Forward `/services/webhooks/` from the internet to `agentx serve`, as `agentx server` and `agentx dev` do.

Ask the agent for a webhook in plain words, such as "tell me each time a Retell call ends": it writes the workflow, makes the webhook and sets its URL in Retell. Its webhooks are in `.pi/knowledge/webhooks/webhooks.json`, and each has a log in `storage/workspace/webhook-logs/`. Each machine gives a webhook a URL of its own, with a token in `agentx/storage/.webhook-tokens.json`: when `agentx serve` starts with a URL that is new there, as on a new server, the agent hears of it and sets it at the service again.

A webhook's URL holds a random token. Without more, anyone who has the URL can call it, and the agent's workflow fetches what a request names from the service before it acts. For a service that signs its requests, the agent gives the webhook a check, and asks a person for its signing secret ([below](#secrets-an-agent-asks-for)). A webhook takes a POST of up to 1 MB. It answers 200 with JSON, a fixed answer the agent sets, or a handshake's echo; a service that waits for an answer made from the request, such as TwiML for a call, cannot use one. On a laptop, `agentx dev` opens a tunnel and gives the agents its address for that run; a webhook whose URL the laptop's agent sets reaches the laptop, not the server, until the server's agent sets it back.

## What an agent calls

An agent holds no key of the services `agentx serve` runs for it. It calls them, and the service adds the key. `agentx serve` gives each agent a token of its own at every start, in `storage/coordinator.json`, so a call says which agent makes it.

- The agent's model reads in its prompt what it may call, and calls with its `service` tool, such as service `telegram`, route `bot/sendMessage`, body `{"chat_id": 123456789, "text": "hi"}`.
- A workflow calls `await ctx.service("telegram", "bot/sendMessage", { chat_id, text })`.
- Sending an event is such a call too, to the relay.

All of these need `agentx serve`, or `agentx dev`, running.

## Outside APIs

An agent's workflow often calls an API of your own world that needs a secret, such as a shop's gateway. Name the API under `services.api` in `agentx/agentx.json`, and the agent calls it without holding the secret ([api service](../architecture/coordinator-runtime/services/api/README.md)):

```json
"services": {
	"api": {
		"shop": {
			"baseUrl": "https://shop.example.com/api/gateway",
			"auth": { "type": "hmac-sha256", "header": "X-Signature", "prefix": "sha256=", "secret": "$API_SECRET_SHOP" },
			"agents": { "main": { "paths": ["missing-products", "products/*"], "methods": ["GET", "POST"] } }
		}
	}
}
```

1. Put the secret in `agentx/.env` under the variable `auth.secret` names: `API_SECRET_SHOP=...`.
2. `auth.type` is `bearer` (`Authorization: Bearer <secret>`), `header` (the secret as the value of `auth.header`) or `hmac-sha256` (an HMAC-SHA256 of the request's body, as hex in `auth.header`, after `auth.prefix`).
3. List each agent that may call the API, with its scope: `paths` below `baseUrl`, each exact or `<path>/*` for any path below it, and `methods`. Leave either out for every path or every method. Start `agentx serve` again; it logs `Service "api" is off` and why when an entry is wrong, and that an API is not called when its secret has no value.

The agent then calls the `api` service's route `shop` with `{"path": "missing-products", "body": {}}`, or `await ctx.service("api", "shop", { path: "missing-products", body: {} })` in a workflow, and gets `{ "status", "body" }` as the API answered. With a `body` or `files` the call is a `POST`, without either a `GET`, unless `method` names `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. `files`, `{ "<field>": "<path>" }`, sends files of the agent's as a form, with the fields of `body`. For rules about what a call may do, write a [service of your own](write_a_service.md#a-route-for-the-agents).

## Secrets an agent asks for

An agent can meet a service nobody set up for it: an API with a key, or a webhook that signs its requests. The agent asks a person for the secret through the service that will use it, the api service or the webhooks service, and never sees it ([agents' secrets](../architecture/coordinator-runtime/README.md#agents-secrets)). Asking needs the project's `publicUrl`.

1. The agent gives the person a link, `<publicUrl>/services/api/submit/…` or `<publicUrl>/services/webhooks/submit/…`, which `agentx server` and `agentx dev` forward. Its page shows which agent asks, what for, and the only place the secret will be used: for an API, the addresses below one base URL, with the paths and methods it may call; for a webhook, its name. Check that the address is the service's own before you submit.
2. The link is good once, for a day. The secret is kept in `agentx/storage/.api-secrets.json` or `.webhooks-secrets.json`, which only `agentx serve` reads; back them up with the rest of `agentx/storage/`.

A secret submitted for an API makes that API one the agent calls, the `api` service's route `<name>` with `{"path": "…"}`, within the paths and methods you saw. A wider scope takes a new link.
