# Services

Everything the coordinator does besides running the agents is a service: delivering what agents send, firing schedules, taking a Telegram message or a webhook, calling an outside API. A service is a class with routes and two hooks. agentx has seven, always on, and a project adds its own.

The code is `src/coordinator-runtime/services/`.

## agentx's services

They start in this order, and each has a doc of its own:

| Service | Gives an agent |
|---|---|
| [relay](relay.md) | A way to send an event, to another agent or to itself |
| [scheduler](scheduler.md) | Events at the times its schedules name |
| [composio](composio.md) | Composio's tools on its connected accounts, and its triggers' events, with a key it never holds |
| [telegram](telegram.md) | A Telegram bot: its chats' messages as events, and the Bot API |
| [webhooks](webhooks.md) | URLs that outside services call, each request an event |
| [api](api.md) | Calls to outside APIs that need a secret, which it never holds |
| [bucket](bucket.md) | A folder of its own in the project's S3 bucket: files private or public, and links that download or upload one until they expire |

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
| `config` | Its entry under `services` in [`agentx.json`](../runtime.md#agentxjson), with the value of each `"$NAME"`; `{}` when there is none. The service checks it |
| `agents` | The agents the coordinator runs: each one's name, directory and storage folder |
| `storage` | `agentx/storage/`, where it keeps what is the project's, in a file whose name starts with a dot |
| `publicUrl` | The project's address from outside, when it has one |
| `apiUrl` | Where the coordinator's API listens, `http://127.0.0.1:<port>`, for a process of the service's own that calls it, such as an app it runs |
| `stopping()` | Whether `agentx serve` is stopping: the agents drain, and the services still run |
| `deliver(agent, event, files?, sentAt?)` | Puts an event into an agent's inbox and returns its id ([delivering](../agents.md#delivering-an-event)). The event gets the fact `agentX-Service: <name>`, so no sender can claim a service sent it. Its `key` is the service's own id for what it delivers, so the same thing delivered twice is one event. A file is a path, or a name with its content |
| `every(ms, work)` | Runs `work` every `ms` until the service stops |

The relay and the scheduler deliver without `deliver`, to set facts of their own. A project's service cannot.

## How the coordinator runs a service

- **Start.** Once the API server listens, agentx's services start, in their order, then the project's own, one at a time, before the agents start. Each `onStart` is waited for, so a slow one holds up `agentx serve`. Until every service has started, each of their routes answers 503, so an outside service sends again, where it may take a 404 for gone.
- **A service that fails to start is off**, alone: the log says why, and the rest go on. It stays off until `agentx serve` starts again.
  - A call to one of its `agent` routes answers 503 with the reason, so the agent can tell a person, and the agent's list of routes shows it as off.
  - Its `public` and `private` routes are not served at all, so they answer 404. An outside service that calls a webhook of one that is off takes it for gone, and may not send again.
- **Polling.** `every` never starts a run while the last one goes on. A run that fails is logged, and the next one goes on, so no service can end the coordinator.
- **Stop.** Once every agent has stopped, the services stop, the last started first: its polling ends, a run in progress is waited for, then `onStop` runs, for a service that is on. Its routes are served until the API server closes, after the last `onStop`.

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

A route that takes a file from an agent, such as one to send or to upload, takes only a file inside the agent's directory or its storage, wherever a link on the way leads (`agent-file.ts`). The coordinator can read every file of the machine, and an agent in a sandbox cannot.

### Auth schemes

One way to say how a request is authenticated with a secret (`auth.ts`). The api service adds it to a call it makes, and the webhooks service checks it on a request it takes.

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
- **A presigned link** lets anyone GET an object, or PUT one, until it expires: 7 days at most, as S3 allows.

### Secrets a person submits

An agent meets services nobody set up for it: an API with a key, a webhook that signs its requests. It asks a person for the secret through the service that will use it, and never holds it (`secret-page.ts`, `secret-store.ts`).

1. **The agent asks.** It calls the service's route with the secret's name, a `description` of what it is and where the person finds it, and `thread`, the thread that hears when it is submitted, else the one the call comes from. The answer is a link, `<publicUrl>/services/<service>/submit/<token>`. Without `publicUrl` the request is refused. A new request for a name replaces one that still waits.
2. **A person opens the link.** The page shows who asks, the secret's name and description, and where the secret will go. What the agent wrote is shown as text. Opening it changes nothing, so a chat's preview does not use the link up.
3. **The person submits.** The value, without the spaces around it and of 10,000 characters at most, is kept with the use the person saw, and the link ends. An empty one gets the page again. The agent's thread gets an event that says so, with `source: secret` and `secret: <name>` in its metadata.

A link is good once, and for a day. After that it answers 404 with a page that says so.

The store is `agentx/storage/.<service>-secrets.json`, one file per service, readable by the coordinator's user alone. It holds each agent's secrets by name, each with the use the person saw, and the requests that wait, by a hash of each link's token, so the file opens no link. A file that cannot be read counts as empty and is not written over, so a person can mend it.

## Limits

- **"The agent never holds it" holds against the agent's calls, not against an agent that sets out to read.** Until sandboxes, an agent runs as the coordinator's OS user, so it can read `agentx/.env` and the stores in `agentx/storage/`, as any file of that user.
- **A project's service runs in the coordinator's process.** Its config limits what the context gives it, not what it can read. An error it throws outside its hooks, its routes and `every`, such as in a timer of its own, ends `agentx serve`.
- **Whoever has a secret's link can submit a value**, until it is used or a day has passed. The agent has the link too, so nothing proves a person submitted.
- **A service that names an agent the coordinator does not run does not start**: so it is with Composio, Telegram and the api service, for every agent.
