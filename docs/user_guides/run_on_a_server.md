# Run a project on a server

A project runs as two processes, side by side:

| Process | Command, from the project root | Port |
|---|---|---|
| The web app | `next start` in `web/` | 3000 |
| The agents | `node agent-x/node_modules/@cognisphere-sh/agentx/dist/cli/agentx.js serve` | 3100 |

`agentx serve` runs every agent that `agent-x/agentx.json` lists, restarts an agent that stops, delivers what the agents send, and fires their schedules. To add or remove an agent, start it again.

On an Ubuntu server, such as a Contabo VPS, `agentx server` sets the server up and runs both ([how it works](../architecture/cli/deploy/README.md)). On a laptop, `agentx dev` runs them with a tunnel ([quick start](quick_start.md)).

## With `agentx server`

The project runs as a user of its own with sudo, not as root. On a fresh server that logs you in as root, make one, such as `adduser deploy && usermod -aG sudo deploy`, and log in as that user over SSH from then on: `systemctl --user` needs a login of the user's own, not `su`.

Once per server, as that user, install Node and pnpm, then the project:

```sh
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo npm install -g pnpm@11
git clone <the project's repository> && cd <project>
pnpm install
```

Set `publicUrl` in `agent-x/agentx.json` to `https://<domain>`, commit it, and point the domain's DNS A record (and AAAA, if any) at the server. Then, in a terminal (`ssh -t <server>`):

```sh
agentx server setup     # once, and again when the domain changes
agentx server start
```

Without a global `agentx`, use `pnpm agentx server ...` in the project root. `setup` asks for the sudo password. It makes DNS answer quickly, keeps the project's services running after you log out, installs Caddy for HTTPS on the domain with a certificate it renews itself, installs Chrome for the agents' browser, asks for the model logins and keys the project lacks, and runs `deploy/setup.sh`. A sign-in that ends on a local port needs that port forwarded: for ChatGPT's, connect with `ssh -t -L 1455:127.0.0.1:1455 <server>`, so it completes by itself.

`start` asks for anything still missing, runs `deploy/check.sh`, builds the web app, and runs both as systemd user services, which start at boot and restart after a crash. Caddy sends `/services/*` to the agents and the rest to the web app; the agents' own routes stay off the internet.

| Command | Does |
|---|---|
| `agentx server restart` | After a change: builds the web app beside the running one, then starts both again. A deploy is `git pull`, `pnpm install`, `agentx server restart`. |
| `agentx server stop` | Stops both and keeps them stopped after a reboot. |
| `agentx server status` | Whether each runs, with its latest log lines. |
| `agentx server logs` | Follows both logs; `journalctl` options may follow, such as `--since today`. |

Write what only your project needs into `deploy/check.sh`, such as a check for a key one of its extensions reads, and `deploy/setup.sh`, such as a system package it uses. A new project has both, as commented stubs.

## On another host

Run the two commands above as two services of the host, and start the pinned agentx directly, so no package manager sits in between and `agentx serve` gets the stop signal itself.

## Health and control

Set `AGENTX_API_TOKEN` in `agent-x/.env`, and give it to the web app's server. Every route but `/health` needs it, as `Authorization: Bearer <token>`.

| Route | Answers |
|---|---|
| `GET /health` | 200 while `agentx serve` runs; no token. Point the host's health check here. |
| `GET /agents` | Each agent's state (`starting`, `running`, `restarting`, `failed`, `stopping`, `stopped`), its restarts and how its last process ended. 200 when every agent is `running` or `stopped`, 503 otherwise. Point a monitor that alerts a person here, with the token. |
| `POST /agents/<agent>/stop`, `/start`, `/restart` | Stops an agent once its running work is done, starts it, or both. For the web app's controls. |
| `GET /routes` | Every route, the services' too. |

An agent whose process stops is started again after 1 s, then 2, 4, up to a minute. One that stops 5 times without running 10 minutes in between is `failed` until it is started again with `POST /agents/<agent>/start`, or `agentx serve` starts again. One that stops writing its heartbeat for a minute is killed and started again.

`agentx serve` listens on `127.0.0.1:3100` (`--host`, `--port`), in plain HTTP. It needs no public address: keep it for the host and the web app, and put a reverse proxy such as Caddy or nginx in front of the app for TLS. When a service takes webhooks, forward only its webhook paths, `/services/<name>/...`, from the internet. `agentx server` does all this.

The host keeps both services running, with systemd's `Restart=` or Docker's restart policy.

## Stopping without losing work

The first `SIGINT` or `SIGTERM` lets every agent finish its running work, then `agentx serve` exits 0. A second one stops the work at once. Events that arrive meanwhile wait in the inboxes.

A stop drains only if the signal reaches `agentx serve` alone, and the host waits long enough:

- **systemd** signals every process of the service at once by default, which aborts each run. Set `KillMode=mixed`, and `TimeoutStopSec` to the longest you will wait; `agentx server` sets 10 minutes.
- **Docker** signals the container's first process and waits `stop_grace_period`. Set `init: true`.

Every interruption costs the events in flight an attempt; an event fails after three. If `agentx serve` is killed, the agents' processes end with it.

## Agents' state

Every agent's state, its sessions, queue, mailboxes and working files, is in `agent-x/storage/`, a folder per agent. Keep that folder across deploys, for example as a persistent volume, and back it up; everything else comes from git. `agentx serve` makes each agent's `storage` link when it is missing.

What an agent learns goes into its `.pi/knowledge/`, which is checked in ([customize an agent](customize_an_agent.md#what-the-agent-learns)). On a server, commit and push what the agent wrote there before a deploy replaces the checkout, or it is lost.

## Keys

Each agent gets the environment `agentx serve` was started with, plus its own `agent-x/agents/<name>/.env`; a variable in the environment wins. An agent's `.env` holds variables of its own, such as a bucket's name, and no secret: a service's key is in `agent-x/.env`, and `agentx serve` leaves its services' secrets and the API token out of the agents' environment.

`agentx dev` and `agentx server` ask for each secret the services need, and write it into `agent-x/.env`; they make `AGENTX_API_TOKEN` themselves.

The coordinator and its services, such as a webhook, take their secrets from that environment or `agent-x/.env`, which no agent reads. Until agents run in sandboxes, a secret set in the environment reaches the agents' processes too, so prefer `agent-x/.env` for them. Set `publicUrl` in `agent-x/agentx.json` to the address the API server is reached at from outside, for services that register webhooks.

## Composio's events

An agent can get an event each time one of its Composio triggers fires, such as a new email in its Gmail. Composio sends every trigger event of a Composio project to one webhook, and `agentx serve` delivers each to the agent whose Composio user id the trigger was made for ([Composio service](../architecture/coordinator-runtime/services/composio/README.md)).

1. In Composio's dashboard, set the project's webhook to `https://<host>/services/composio/webhook`, version V3, with the event `composio.trigger.message`. Forward that path from the internet to `agentx serve`.
2. Copy the webhook's signing secret into `agent-x/.env`: `COMPOSIO_WEBHOOK_SECRET=...`, and start `agentx serve` again. Without it, `agentx serve` logs `Service "composio" is off`.
3. Make triggers for the agent's user id, `agentx.composio.userId` in its `.pi/settings.json`, with Composio's CLI (`composio dev triggers create`) or API, on an account the agent has connected.

Each event reaches the agent's router with `source: composio`, the trigger's slug in `trigger`, and the event's data in the file `data.json`; route it as any event ([send events](send_events.md)). An event Composio sends again is added once.

Use one Composio project per environment: a project has one webhook URL. On a laptop, forward events with Composio's CLI, logged in to the agents' Composio project: `COMPOSIO_WEBHOOK_SECRET=<its value> composio dev triggers listen --forward http://localhost:3100/services/composio/webhook`; or use `agentx dev`'s tunnel with a Composio project of your own.

## Telegram

An agent can have a Telegram bot: people in the chats you list write to it, and it answers there ([Telegram service](../architecture/coordinator-runtime/services/telegram/README.md)).

1. Make a bot with [@BotFather](https://t.me/BotFather) for each agent, and put its token in `agent-x/.env` as `TELEGRAM_BOT_TOKEN_<AGENT>`, such as `TELEGRAM_BOT_TOKEN_MAIN` for `main`. Each agent needs a bot of its own, and no agent gets a token.
2. In `agent-x/agentx.json`, set `publicUrl` and list the agent with its chats:

   ```json
   "publicUrl": "https://agents.example.com",
   "services": { "telegram": { "agents": { "main": { "chats": [123456789] }, "support": { "chats": [-1001234567890] } } } }
   ```

   A private chat's id is the person's Telegram user id; a group's is negative. In a group, the bot gets only commands and replies to it, unless you turn its privacy mode off with @BotFather's `/setprivacy`. A message from a chat not listed is dropped, and its id is in `agentx serve`'s log, so to find a chat's id, write to the bot and read the log.
3. Forward `/services/telegram/` from the internet to `agentx serve`, as `agentx server` and `agentx dev` do, and start it again. It points the bot's webhook at `<publicUrl>/services/telegram/<agent>`; it logs `Service "telegram" is off` and why when it cannot.

Each message reaches the agent's router with `source: telegram`, its chat in `chat` and its sender in `from`, with the photos and files it carries in the event's folder. When the agent asks a question with buttons, a tap reaches it the same way, with the button's text as content and the button in `button`, and the buttons leave the question with the choice written under it.

The agent answers through the same service, which calls Telegram's Bot API as its bot: text, photos, albums, files, edits, topics and buttons, in the chats you listed.

## Webhooks

An agent can give an outside service a URL to call when something happens, such as Retell when a call ends, and each request runs one of the agent's workflows. The agent makes and keeps these webhooks itself, by calling the webhooks service, and sets each URL at the service with its Composio tool ([webhooks service](../architecture/coordinator-runtime/services/webhooks/README.md)). Until you turn the service on, the agent's call fails, and its skill tells it to ask you for these two steps.

1. In `agent-x/agentx.json`, set `publicUrl` and turn the service on:

   ```json
   "publicUrl": "https://agents.example.com",
   "services": { "webhooks": {} }
   ```

2. Forward `/services/webhooks/` from the internet to `agentx serve`, and start it again. Without `publicUrl`, it logs `Service "webhooks" is off`.

Ask the agent for a webhook in plain words, such as "tell me each time a Retell call ends": it writes the workflow, makes the webhook and sets its URL in Retell. Its webhooks are in `.pi/knowledge/webhooks/webhooks.json`, and each has a log in `storage/workspace/webhook-logs/`.

A webhook's URL holds a random token. Without more, anyone who has the URL can call it, and the agent's workflow fetches what a request names from the service before it acts. For a service that signs its requests, the agent gives the webhook a check, and asks a person for the signing secret ([below](#secrets-an-agent-asks-for)). A webhook takes a POST of up to 1 MB. It answers 200 with JSON, a fixed answer the agent sets, or a handshake's echo; a service that waits for an answer made from the request, such as TwiML for a call, cannot use one. On a laptop, `agentx dev` opens a tunnel and gives the agents its address for that run.

## What an agent calls

An agent holds no key of the services `agentx serve` runs for it. It calls them, and the service adds the key. `agentx serve` gives each agent a token of its own at every start, in `storage/coordinator.json`, so a call says which agent makes it.

- The agent's model reads in its prompt what it may call, and calls with its `service` tool, such as service `telegram`, route `bot/sendMessage`, body `{"chat_id": 123456789, "text": "hi"}`.
- A workflow calls `await ctx.service("telegram", "bot/sendMessage", { chat_id, text })`.
- Sending an event is such a call too, to the relay.

All of these need `agentx serve`, or `agentx dev`, running.

## Outside APIs

An agent's workflow often calls an API of your own world that needs a secret, such as a shop's gateway. Name the API under `services.api` in `agent-x/agentx.json`, and the agent calls it without holding the secret ([api service](../architecture/coordinator-runtime/services/api/README.md)):

```json
"services": {
	"api": {
		"shop": {
			"baseUrl": "https://shop.example.com/api/gateway",
			"auth": { "type": "hmac-sha256", "header": "X-Signature", "prefix": "sha256=", "secret": "API_SECRET_SHOP" },
			"agents": { "main": { "paths": ["missing-products", "apply-images"] } }
		}
	}
}
```

1. Put the secret in `agent-x/.env` under the name `auth.secret` gives, which starts with `API_SECRET_`: `API_SECRET_SHOP=...`.
2. `auth.type` is `bearer` (`Authorization: Bearer <secret>`), `header` (the secret as the value of `auth.header`) or `hmac-sha256` (an HMAC-SHA256 of the request's body, as hex in `auth.header`, after `auth.prefix`).
3. List each agent that may call the API, with the paths it may call below `baseUrl`. Start `agentx serve` again; it logs `Service "api" is off` and why when an entry is wrong or a secret is missing.

The agent then calls the `api` service's route `shop` with `{"path": "missing-products", "body": {}}`, or `await ctx.service("api", "shop", { path: "missing-products", body: {} })` in a workflow, and gets `{ "status", "body" }` as the API answered. With a `body` the call is a `POST`, without one a `GET`, unless `method` names `GET`, `POST`, `PUT`, `PATCH` or `DELETE`. For rules about what a call may do, write a [service of your own](write_a_service.md#a-route-for-the-agents).

## Secrets an agent asks for

An agent can meet a service nobody set up for it: an API with a key, or a webhook that signs its requests. With the secrets service on, the agent asks a person for the secret and never sees it ([secrets service](../architecture/coordinator-runtime/services/secrets/README.md)):

```json
"publicUrl": "https://agents.example.com",
"services": { "secrets": {}, "api": {}, "webhooks": {} }
```

1. Forward `/services/secrets/` from the internet to `agentx serve`, and start it again.
2. The agent gives the person a link. Its page shows which agent asks, what for, and the only place the secret will be used: the addresses below one base URL, or one webhook. Check that the address is the service's own before you submit.
3. The link is good once, for a day. The secret is kept in `agent-x/storage/.secrets.json`, which only `agentx serve` reads; back it up with the rest of `agent-x/storage/`.

A secret submitted for an API makes that API one the agent calls, the `api` service's route `<name>` with `{"path": "…"}`, with any path below the base URL you saw. It needs `"api"` under `services`, `{}` at least.

An agent can ask the same way for a secret the project itself lacks, such as its Telegram bot's token or the secret of an API in `agentx.json`. The page then names the service that uses it, and that service starts again with it once you submit. A secret in `agent-x/.env` or the environment wins over a submitted one, and only you change one that is set.
