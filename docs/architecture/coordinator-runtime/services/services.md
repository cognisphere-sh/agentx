# Services

Everything the coordinator does besides running the agents is a service: delivering what agents send, firing schedules, taking a Telegram message or a webhook, calling an outside API. A service is a class with routes and two hooks. agentx has nine, always on, and a project adds its own.

The code is `src/coordinator-runtime/services/`.

## agentx's services

They start in this order, and each has a doc of its own:

| Service | Gives an agent |
|---|---|
| [relay](relay.md) | A way to send an event, to another agent or to itself |
| [scheduler](scheduler.md) | Events at the times its schedules name |
| [composio](composio.md) | Composio's tools on its connected accounts, and its triggers' events, with a key it never holds |
| [telegram](telegram.md) | A Telegram bot: its chats' messages as events, and the Bot API |
| [webhooks](webhooks.md) | URLs that outside services call, and its pages call through the web app, each call an event |
| [proxy](proxy.md) | An agent's calls to outside APIs that need a secret, which it never holds, and to the web app's API routes and operations, passed on with any method, headers and body |
| [bucket](bucket.md) | A folder of its own in the project's S3 bucket: files private or public, and links that download one until they expire |
| [db](db.md) | SQL on the web app's database, on the tables `agentx.json` grants it, and no schema change |
| [pages](pages.md) | Web pages it makes from the web app's templates, public or for groups and users, which call its webhooks |

## The contract

A service has the shape of `ServiceDefinition` (`service.ts`). Each member may be left out:

| Member | What it is |
|---|---|
| `routes` | Its API: [routes](../runtime.md#the-api-server), served under `/services/<name>/` while it is on |
| `onStart(context)` | Sets it up: checks its config and starts its polling. A throw leaves it off |
| `onStop()` | Its last work, once its polling has ended and the agents have stopped |

The context is all a service is given:

| Member | Gives |
|---|---|
| `config` | Its entry under `services` in [`agentx.json`](../runtime.md#agentxjson), with `agents`, each agent's block for it ([below](#an-agents-blocks)), and the value of each `"$NAME"`; `{}` when `services` does not list it. The service checks it |
| `agents` | The agents the coordinator runs: each one's name, directory and storage folder |
| `storage` | `agentx/storage/`, where it keeps what is the project's, in a file whose name starts with a dot |
| `publicUrl` | The project's address from outside, when it has one: the web app's |
| `routesUrl` | With `publicUrl`, the service's own routes from outside, `<publicUrl>/agentx/services/<name>`, for a URL it gives out |
| `database` | The web app's database's `postgres://` URL, password and all, when it is Postgres ([the web app's database](#the-web-apps-database)). Only agentx's own services get it, not a project's |
| `webUrl` | The web app's address on this machine, `http://127.0.0.1:<port>`, at its [port](../../cli.md#ports) |
| `webSecret` | The secret the web app takes from the coordinator, as in [`.api.json`](../runtime.md#the-api-server), which the [proxy service](proxy.md#the-web-api) sends with an agent's call to the web app. Only agentx's own services get it, not a project's |
| `stopping()` | Whether `agentx serve` is stopping: the agents drain, and the services still run |
| `deliver(agent, event, files?, sentAt?)` | Puts an event into an agent's inbox and returns its id ([delivering](../agents.md#delivering-an-event)). The event gets the fact `agentX-Service: <name>`, so no sender can claim a service sent it. Its `key` is the service's own id for what it delivers, so the same thing delivered twice is one event. A file is a path, or a name with its content |
| `every(ms, work)` | Runs `work` every `ms` until the service stops |

The relay and the scheduler deliver without `deliver`, to set facts of their own. A project's service cannot.

## How the coordinator runs a service

- **Start.** agentx's services start in their order, then the project's own, one at a time ([when](../../contract.md#the-coordinator)). Each `onStart` is waited for, so a slow one holds up `agentx serve`.
- **A service that fails to start is off**, alone: the log says why, and the rest go on. It stays off until `agentx serve` starts again, and the agent's list of routes shows it as off.
- **Every route of a service that is not on**, while it starts or once it is off, answers 503 with why: an outside service sends again, and an agent can tell a person.
- **Polling.** `every` never starts a run while the last one goes on. A run that fails is logged, and the next one goes on, so no service can end the coordinator.
- **Stop.** Once every agent has stopped, the services stop, the last started first: its polling ends, a run in progress is waited for, then `onStop` runs, for a service that is on. Its routes are served until the API server closes, after the last `onStop`.

## An agent's blocks

What a service keeps for one agent, such as its Telegram bot or its `db` grants, is in the agent's own entry of [`agentx.json`](../runtime.md#agentxjson), its block for the service, `agents.<agent>.services.<service>`. So one entry holds all of an agent. `services.<service>` keeps what is the project's, such as Composio's API key:

```json
"agents": {
	"main": {
		"description": "Answers the team.",
		"services": {
			"telegram": { "botToken": "$TELEGRAM_BOT_TOKEN_MAIN", "chats": ["$TELEGRAM_DEVELOPER_CHAT_ID"] },
			"db": { "read": ["tasks"] },
			"proxy": { "shop": { "paths": ["products"] } }
		}
	}
},
"services": {
	"telegram": {},
	"db": {},
	"proxy": { "shop": { "baseUrl": "https://shop.example.com/api", "auth": { "type": "bearer", "secret": "$API_SECRET_SHOP" } } }
}
```

- **A service gets them as one config** (`project/service-config.ts`): `services.<service>` with `agents`, `{ "<agent>": <its block> }`, from each agent `agents` lists that has a block, run or not. The `proxy` service's are per API: each API of `services.proxy` gets `agents` from `agents.<agent>.services.proxy.<api>`. agentx's services and a project's own read their config so, and find an agent's block by its own key, as with `Object.hasOwn` or a `Map`: an agent may be named after a key every object has, such as `constructor`.
- **Only a service that `services` lists gets the blocks**, agentx's too. A block for another service, or for an API that `services.proxy` does not list, and a `services` in an agent's entry that is not an object, are logged at start and not read.
- **The relay, the scheduler, webhooks and the bucket keep nothing for one agent**: a block for one of them is logged at start and not read, whether `services` lists it or not.
- **`agents` under `services.<service>`**, or under `services.proxy.<api>`, is not read: it leaves that service off, even `{}`, and the log and the service's routes say to move each agent's entry to its block and delete the key.

## A project's own service

A developer writes one in `agentx/services/<name>/index.ts`, with a class as its default export, and lists it under `services` in `agentx.json` to turn it on.

- Its name has letters, digits and dashes, and is not the name of one of agentx's.
- The coordinator imports it into its own process when it starts. Node strips the file's types, and `agentx/package.json` gives its packages.
- Its shape is checked: each route with a method, a path, a summary and `handle`, and the hooks as methods. One that fails to import or has a wrong shape is off, as one whose `onStart` throws.
- It gets its secrets through its config, as `"$NAME"` values. One that lists `secrets` itself is refused.
- The types come with the `@cognisphere-sh/agentx` package: `ServiceDefinition`, `ServiceContext`, `ServiceAgent`, `Route`, `ApiRequest`, `AgentRequest`, `ApiResponse` and `EventFile`.

## What services share

`services/shared/` holds what several services use.

### A file an agent names

A route that takes a file from an agent, such as one to send or to upload, takes only a file inside the agent's directory or its storage, wherever a link on the way leads (`agent-file.ts`). The coordinator can read every file of the machine, and an agent in a sandbox cannot. A route of the web app's takes a file of its own folder the same way, `fileIn`, such as the bucket's from `agentx/storage/web/files/`.

### The web app's database

The db and pages services read and write the [web app](../../web-app.md)'s database the same way: the SQLite file, or Postgres when `database` in `agentx.json` has a URL ([which one](../../web-app.md#the-database)). The coordinator gives them the URL as `database`.

**On SQLite** (`web-db.ts`) the coordinator holds no connection to the file.

- **A process per call.** Each call runs in a Node process of its own (`child-process.ts`), which opens the file, runs the call and closes it. `node:sqlite` cannot stop a statement once it runs, in the coordinator's process or in a worker thread, so a call that runs over 10 s is killed instead; SQLite rolls back what it had not committed. An agent's SQL runs in the db service's script, `run-sql.ts`, under its grant; a service's own statements, such as the pages service's, in `run-statements.ts`, in one transaction.
- **The file** is the web app's: a process never makes it, and answers that the web app has not made its database yet, so a person starts the web app once. It opens it with foreign keys on, as the web app does, and a write waits up to 5 s for another, such as the web app's, to end.
- **One queue.** Every db call, and each write of the pages service (`put`, `activate`, `deactivate`), runs one at a time, in the order they came, so the coordinator holds SQLite's one write lock for one call at most. The pages service's reads (`groups`, `list`) do not wait in it. A writer that waits, such as the web app, only polls for the lock, so after a call that ran 1 s or more the next waits 0.5 s, in which that writer takes it.
- **The timings hold each other up.** The web app waits 15 s for a write ([its database](../../web-app.md#the-database)), longer than a call may run, 10 s, which is longer than a call waits for the web app's write, 5 s.

**On Postgres** (`web-pg.ts`) a call runs in the coordinator's process: Postgres stops a statement itself, and a writer waits for the rows another writes, not for the whole database, so there is no queue.

- **A pool per service**, of the URL's user, at most a few connections, opened at the first call. Each connection finds the web app's tables in its schema, `agentx`, by their names, and the server stops a statement of it at 10 s, which a route answers as a call that ran too long. Opening one waits 10 s at most, as the services start one at a time.
- **A table or the schema not there yet** answers, as on SQLite, that the web app has not made its database yet.
- **A database that does not answer**, such as one down or still starting, answers 503: the web app's database did not answer, why, and to try again. The next call connects again.
- An agent's SQL runs as a role of its own, not as the URL's user ([db](db.md#on-postgres)).

### The agents a config names

A service that reads its agents' blocks in `agents`, such as db and pages, reads them the same way (`service-agents.ts`): a block for an agent the coordinator does not run leaves the service off and says why, naming the block, such as `agents.main.services.db`.

### Auth schemes

One way to say how a request is authenticated with a secret (`auth.ts`). The proxy service adds it to a call it passes on, and the webhooks service checks it on a request it takes.

| `type` | The secret is |
|---|---|
| `bearer` | A bearer token, in the `Authorization` header |
| `header` | The value of the header that `header` names |
| `hmac-sha256` | The key of an HMAC-SHA256 of what is signed, the request's body unless the service says otherwise, sent as hex in the header that `header` names, after `prefix` when one is given |

### The S3 client

agentx reaches an S3 store, such as Contabo's Object Storage, through the AWS SDK (`s3.ts`), for the bucket service and the [backups](../../cli.md#backups). It puts a file, gets one into a file, lists, checks and deletes objects, and signs links. The SDK is set for stores that copy S3:

- **Path-style requests**, `<endpoint>/<bucket>/<key>`, as Contabo serves no bucket at a host of its own.
- **The region `us-east-1`**, which the SDK needs, and Contabo takes as any.
- **Checksums only where S3 requires them**, as such stores may refuse the ones the SDK adds by default.
- **A large file goes up in parts**, so it may be larger than the 5 GB of one request.
- **A stalled or failed request is tried again**, three times in all, as Contabo's store stalls on some requests and fails others now and then. A try ends when the store sends nothing for a minute, however long a large upload takes. A refusal, such as 403 or 404, is not tried again.
- **A presigned link** lets anyone GET an object until it expires: 7 days at most, as S3 allows.

### A person's text on one line

A service that names a person in an event's content, such as who called a webhook from a page, quotes their text as JSON with every line break escaped (`one-line.ts`), so a name cannot start a line that looks like the service's own.

### Secrets a person submits

An agent meets services nobody set up for it: an API with a key, a webhook that signs its requests. It asks a person for the secret through the service that will use it, and never holds it (`secret-page.ts`, `secret-store.ts`).

1. **The agent asks.** It calls the service's route with the secret's name, a `description` of what it is and where the person finds it, and `thread`, the thread that hears when it is submitted, else the one the call comes from. The answer is a link, `<publicUrl>/agentx/services/<service>/submit/<token>`. Without `publicUrl` the request is refused. A new request for a name replaces one that still waits.
2. **A person opens the link.** The page shows who asks, the secret's name and description, and where the secret will go. What the agent wrote is shown as text. Opening it changes nothing, so a chat's preview does not use the link up.
3. **The person submits.** The value, without the spaces around it and of 10,000 characters at most, is kept with the use the person saw, and the link ends. An empty one gets the page again. The agent's thread gets an event that says so, with `source: secret` and `secret: <name>` in its metadata.

A link is good once, and for a day. After that it answers 404 with a page that says so.

The store is `agentx/storage/.<service>-secrets.json`, one file per service, readable by the coordinator's user alone. It holds each agent's secrets by name, each with the use the person saw, and the requests that wait, by a hash of each link's token, so the file opens no link. A file that cannot be read counts as empty and is not written over, so a person can mend it.

## Limits

- **What a service keeps from an agent holds against the agent's calls, not against an agent that sets out to read.** Until sandboxes, an agent runs as the coordinator's OS user, so it can read `agentx/.env`, the stores in `agentx/storage/` and the web app's database, as any file of that user; on Postgres, the URL with its password in `agentx/.env`.
- **A project's service runs in the coordinator's process.** Its config limits what the context gives it, not what it can read. An error it throws outside its hooks, its routes and `every`, such as in a timer of its own, ends `agentx serve`.
- **Whoever has a secret's link can submit a value**, until it is used or a day has passed. The agent has the link too, so nothing proves a person submitted.
- **A block of an agent the coordinator does not run leaves its service off**, for every agent: so it is with Composio, Telegram, the api, db and pages services.
