# secrets

An optional [service](../../README.md#services) of the coordinator: an agent asks a person for a secret it must never hold, such as an API's key, a webhook's signing secret, or a bot's token the project lacks. The agent says what the secret is for and gets a link; the person submits the value on a page of the coordinator, which keeps it and uses it only for that ([D118](#d118)). The store holds the project's secrets and the agents' ([D121](#d121)). Code: `src/coordinator-runtime/services/secrets/secrets.ts`, the service, and `src/coordinator-runtime/secret-store.ts`, the store, which the coordinator and the [api](../api/README.md) and [webhooks](../webhooks/README.md) services read.

## Setup

- **Config**, in `agentx.json`: `secrets` under `services`, with no config of its own, and `publicUrl`, the address a person opens the link at. Without `publicUrl` the service is off.

  ```json
  "publicUrl": "https://agents.example.com",
  "services": { "secrets": {}, "api": {}, "webhooks": {} }
  ```

- **Secrets:** none of its own.
- **Routes:**
  - `POST /services/secrets/request`, `list` and `delete`, agent routes ([D114](../../README.md#d114)).
  - `GET` and `POST /services/secrets/submit/<token>`, public: the page, and what it submits. The link's token is their check.

## A request

The model calls the route `request` with its `service` tool, a workflow with `ctx.service("secrets", "request", …)`:

| Field | Meaning |
|---|---|
| `name` | The secret's name, of letters, digits and dashes; each agent has its own names. Without `use`, the variable of a [secret of the project](#a-secret-of-the-project). |
| `description` | What the secret is and where the person finds it. The page shows it. |
| `use` | What an agent's own secret is for, below. |
| `thread` | The agent's thread that hears when it is submitted. Without it, the thread the call comes from ([`request.thread`](../../README.md#the-api-server)). |

An agent's own secret has one use:

| `use` | Meaning |
|---|---|
| `{ "api": "<base URL>", "auth": { "type": "bearer" } }`, or `auth` `{ "type": "header", "header" }` or `{ "type": "hmac-sha256", "header", "prefix"? }` | Calls to an API below the base URL, authenticated that way. It makes the secret [an API of the agent's](../api/README.md#an-agents-own-apis), under the secret's name. The base URL is `https`, or `http` on `localhost` or `127.0.0.1`, with no user, query or fragment. |
| `{ "webhook": "<name>" }` | Checking the requests of that [webhook](../webhooks/README.md#a-request) of the agent's, by its `verify`. The secret is sent nowhere. |

The service answers `{ url }`, `<publicUrl>/services/secrets/submit/<token>`, with a token of 32 random bytes, or 400 with what is wrong. A request for a name replaces an earlier one that still waits, whose link stops. A secret already submitted under the name stays until the person submits the new one.

`list` answers each of the agent's secrets with its name, description, use, and whether it is `submitted` or `waits for a person`, never a value, and `missing`, the secrets the project's services need and lack, each with its service. `delete`, with `{ name }`, removes the agent's secret and a request for it.

### A secret of the project

A request without `use` asks for a secret the project itself lacks: `name` is a variable that a service declares in its `secrets` and that has no value in the environment, `agent-x/.env` or the store. An agent may ask for two kinds only: its own of a secret that is one per agent (`NAME_*`), such as `TELEGRAM_BOT_TOKEN_MAIN` for the agent `main`, and one of a set the service's config picks from (`NAME_*?`), such as an API's `API_SECRET_SHOP`. Any other name is refused: one that is set, another agent's, and a single secret of a service, such as `COMPOSIO_WEBHOOK_SECRET`, which every agent's events are checked with. `AGENTX_API_TOKEN` is read from the environment and `agent-x/.env` alone. The agent learns the name from `missing`, or from the refusal of a service, as the api service's for an API without its secret.

The page says that the secret is the project's and names its service. Once it is submitted, the coordinator stops every service that declares it, makes each anew, starts it with the secret, and serves the routes of the services that are on, one such restart at a time. So Telegram, off without a bot's token, is on from then, with no restart of `agentx serve`.

## The page

The agent gives the link to the person the way it answers them.

- **`GET`** shows who asks, the secret's name and description, and its use: for an API, the base URL in large letters and how the secret is sent; for a webhook, the webhook's name; for a secret of the project, its service. Everything the agent wrote is shown as text. Opening the page changes nothing, so a chat's preview of the link does not use it up.
- **`POST`**, the page's form, takes the value, without the spaces around it and of at most 10,000 characters. The store keeps it with the request's use, and the link ends. The agent's thread gets an event, with `agentX-Service: secrets` and `secret: <name>` in its metadata, which says how to use the secret.
- A link is good once, and for a day. One that was used, is older, or was replaced answers 404 with a page that says so.

## The store

`agent-x/storage/.secrets.json`, one file for the project, readable by the coordinator's user alone (mode 600). Its name starts with a dot, which no agent's does, so it is in no agent's storage folder.

- **The project's secrets**, by variable: the values people submitted. The coordinator gives each service its own of these beside those of the environment and `agent-x/.env`, which win.
- **The agents' secrets**, by agent and name: the description, the use and the value.
- **Requests** that wait, by the SHA-256 of each link's token, so the file opens no link. They last across a restart of the coordinator, and one past its day is dropped when the file is read.

A service gets a project's secret in its `context.secrets`, at its start. It gets an agent's through one of two lookups, each for the agent that calls or is called:

- `apiSecret(storage, agent, name)`: the base URL, the authentication and the value, when the secret was submitted for an API.
- `webhookSecret(storage, agent, name, hook)`: the value, when the secret was submitted for that webhook.

So an agent's secret reaches no other use, and no other agent.

## Known limits

- **The person is the check on an API's address.** A secret submitted for a wrong host goes to that host, and an API that sends a request's headers back shows the secret to the agent.
- **Whoever has the link can submit** a value, until it is used or a day has passed. The agent has it too: nothing proves a person submitted. A secret a person did submit stays with its use, but an agent can make itself an API of any https address, or of an http port of the host, with a value of its own, which in a sandbox is a way out to the network. A page behind a sign-in would close this.
- **A changed use needs the value again:** the agent asks anew, and the person submits it.
- **A secret of the project that is set is a person's to change:** in `agent-x/.env`, or in the store's file. No agent replaces or deletes it.
- **A service that starts again** is made anew, so it drops what it held in memory, as an album of Telegram's that waits for its last part.
- **A store's file that cannot be read**, as one broken by hand, counts as empty, with a line in the log: `agentx serve` starts, and a request or a submit fails until a person mends the file, so nothing writes over it.
- Until sandboxes, an agent can read the store as it reads any file of its OS user.

## Decisions

<a id="d118"></a>
### D118. A person submits a secret through a one-time link of the coordinator, and it is kept with the one use they saw

- **Problem.** An agent meets services nobody set up for it: an API with a key, a webhook that signs its requests. The agent must be able to get the secret into use by itself, without ever holding it, and a secret the coordinator holds must not be usable wherever the agent later says.
- **Decision.** The agent's request names the secret and its use: an API's base URL and authentication, or one of its webhooks. The service answers with a link at the project's public address, good once and for a day. Its page shows the agent, the description and the use, and takes the value into a file of the coordinator's, with that use. A service reads a value only through a lookup that checks the agent and the use.
- **Why.** The person reads where the secret will go at the moment they give it, and nothing the agent does later changes that. A page of the coordinator works in every project, and the value goes from the person's browser to the coordinator, past the agent, its chat and its files. Opening the link changes nothing, since a chat app fetches a link to preview it.
- **Rejected.** The secret through chat to the agent: it would be in the model's context, the session's files and the chat's history. A form in the project's web app: each project would build it. A secret usable by any API the agent defines: the agent could send it to an address of its own.
- **Consequence.** The request's use is the whole definition of an agent's API ([D120](../api/README.md#d120)). The service needs `publicUrl`.

<a id="d121"></a>
### D121. One store holds the project's secrets and the agents', and a service starts again when its secret arrives

- **Problem.** A service's secrets come from `agent-x/.env`, which a developer edits on the host, and a service without one is off. An agent that runs there could ask a person for it as it asks for its own, but a second place for such secrets would give every service two lookups.
- **Decision.** The store has the project's secrets, by variable, beside the agents'. At each start the coordinator gives a service its secrets from the environment, `agent-x/.env` and the store, the first that has one. An agent asks for a secret the project lacks by its variable, with no use: its use is the service that declares it, as `agentx.json` sets it up. An agent asks only for its own of a secret that is one per agent, or for one of a set a service's config picks from. Once it is submitted, the coordinator starts the services that declare it again, each made anew.
- **Why.** A service reads its secrets one way, wherever a value came from, and its contract is the same. The developer's config stays the only thing that says where a project's secret goes, so the page names the service and nothing of the agent's. A restart takes any service from off to on with code it has: its own `onStart`.
- **Rejected.** Copying the values of `agent-x/.env` into the store's file: two copies, and an edit of `.env` would not reach the other. A lookup in the service's context in place of the restart: every service would handle a secret that arrives late by itself. Letting an agent replace a secret that is set: it could put a value of its own in place of the project's. Letting an agent ask for any missing secret: the agent holds the link, so it could set another agent's bot token or the secret a webhook's signature is checked with, and then forge events past `canSendTo`.
- **Consequence.** `secretsNeeded()` leaves out what the store holds, so `agentx dev` and `agentx server` do not ask for it. An agent's secret and the project's never mix: an agent's API takes only that agent's ([D120](../api/README.md#d120)).
