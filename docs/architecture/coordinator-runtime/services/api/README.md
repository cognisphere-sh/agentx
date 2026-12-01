# api

A [service](../../README.md#services) of the coordinator: outside APIs that need a secret, which agents call without holding it. There are two kinds. `agentx.json` names some, each with its base URL, how it authenticates, its secret and what each agent may call ([D116](#d116)). Each agent may add its own, whose secret a person submits through a link the agent asks for, with the base URL, scope and authentication the person saw ([D120](#d120)). The service checks a call against the API's [scope](#scope) ([D127](#d127)), adds the authentication and makes the request, with a JSON body or a form with files ([D128](#d128)). Code: `src/coordinator-runtime/services/api/api.ts`.

## Setup

- **Config**, in `agentx.json`, an entry per API under `services.api`; with `"api": {}`, a new project's, there are only the agents' own:

  ```json
  "services": {
  	"api": {
  		"shop": {
  			"baseUrl": "https://shop.example.com/api/gateway",
  			"auth": { "type": "hmac-sha256", "header": "X-Signature", "prefix": "sha256=", "secret": "$API_SECRET_SHOP" },
  			"agents": { "main": { "paths": ["missing-products", "products/*"], "methods": ["GET", "POST"] }, "support": {} }
  		}
  	}
  }
  ```

  | Field | Meaning |
  |---|---|
  | `baseUrl` | The API's address, `http` or `https`. A call's path goes below it. |
  | `auth.type` | `bearer`: the secret as `Authorization: Bearer <secret>`. `header`: the secret as the value of `auth.header`. `hmac-sha256`: an HMAC-SHA256 of the request's body, keyed with the secret, as hex in `auth.header`, after `auth.prefix` when there is one. |
  | `auth.secret` | The secret, as `"$NAME"`, the variable that holds it ([values](../../README.md#config-and-values)). |
  | `agents` | The agents that may call the API, each with its scope: `paths` and `methods`, each of which may be left out. |

- **Secrets:** each API of `agentx.json`'s, the value of the variable its `auth.secret` names, which the project's developer sets in the coordinator's environment or `agentx/.env`. The agents' own are in `agentx/storage/.api-secrets.json` ([agents' secrets](../../README.md#agents-secrets)).
- **Routes:** `request`, `list`, `delete` and `<api>`, agent routes ([D114](../../README.md#d114)); `GET` and `POST submit/<token>`, public, the page of an agent's own API's secret. An API of either kind has a name of letters, digits and dashes, none of `request`, `list` and `delete`.

`onStart` checks each entry. An API with such a name, without a base URL, with an unknown `auth.type`, without the header its type needs, with a scope of the wrong shape, or that names an agent the coordinator does not run, leaves the service off. An API whose secret has no value is kept, and a call to it is refused with where `agentx.json` names it.

## Scope

What an API lets an agent call, the same rule for both kinds:

- **`paths`**: the paths below the base URL, without the slashes around them and with no `..`, each exact, such as `orders`, or `<path>/*` for any path below it, such as `orders/*` for `orders/42`. Every path when it is left out.
- **`methods`**: a list of `GET`, `POST`, `PUT`, `PATCH` and `DELETE`, or `"*"`, every one, the default.

A call's path is matched as it will be requested: the service parses the URL, which must have the base URL's origin and a pathname below the base URL's, and matches that pathname, below the base URL's, against `paths`. So `..`, however it is spelled, leaves neither the base URL nor a path the scope lists. The query is free.

## An agent's own APIs

The agent asks a person for the secret of an API it needs with the route `request`:

| Field | Meaning |
|---|---|
| `name` | The API's name, the route the agent calls it by. |
| `description` | What the secret is and where the person finds it. |
| `baseUrl` | The base URL: `https`, or `http` on `localhost` or `127.0.0.1`, with no user, query or fragment. |
| `paths`, `methods` | Its [scope](#scope). |
| `auth` | `{ "type": "bearer" }`, `{ "type": "header", "header" }` or `{ "type": "hmac-sha256", "header", "prefix"? }`. |
| `thread` | The thread that hears when it is submitted. |

The service answers `{ url }`, the link to the [page](../../README.md#agents-secrets), which shows the base URL in large letters, the scope and how the secret is sent, or 400 with what is wrong. Without `publicUrl` it refuses, and the service stays on. Once a person submits the secret, the API is the agent's under its name, with the base URL, scope and authentication the person saw, and the agent's thread hears of it. A wider scope needs a new request and a new submission.

- **`list`** answers `{ listed, own }`: the APIs of `agentx.json` that list the agent, each with its base URL and the agent's scope, and the agent's own, each with its description, use and whether it is `submitted` or `waits for a person`. Never a secret.
- **`delete`**, with `{ name }`, removes the agent's own API, its secret and a request for it.
- An API of `agentx.json` that lists the agent wins over the agent's own of the same name. Each kind takes its secret from its own place only: an API of `agentx.json` from the environment or `agentx/.env`, an agent's from that agent's entry in the store. So an agent's API never gets one of the project's secrets, or another agent's.
- The store is read on each call, so the API works from the moment the secret is submitted.

## A call

`POST /services/api/<api>`, with `{ "path", "method"?, "body"?, "files"? }`. The model calls it with its `service` tool, a workflow with `ctx.service("api", "<api>", { path, body })`.

1. **Finds the API** for the agent the token names: one of `agentx.json` that lists the agent, else the agent's own. Without either: 404, the same for an API there is not and one that lists another agent, so an agent learns of no other's.
2. **Checks the secret.** An API of `agentx.json` whose secret has no value: 400, which names `services.api.<api>.auth.secret` and says that the project's developer sets it in `agentx/.env`.
3. **Checks the method**: `POST` with a body or files and `GET` without, unless `method` names one of the five. It must be in the scope, and a `GET` has no body or files: 400.
4. **Checks the path** against the [scope](#scope): 400, which says what the agent may call.
5. **Makes the body.** `body` alone is sent as JSON. With `files`, `{ "<field>": "<path>" }`, each a file inside the agent's directory or storage ([D117](../../README.md#d117)), the request is `multipart/form-data`, with each field of `body`, an object whose objects go as JSON, and each file under its name. The body is made once, and those bytes are what is sent and what an HMAC signs.
6. **Makes the request** with the API's authentication, an HMAC over the bytes sent, or the empty text without a body. A redirect is an error, and the API has 60 s to answer.
7. **Answers** 200 `{ "status", "body" }`: the API's status and its body, as JSON when it is JSON and as text otherwise, whatever the status, so the agent reads a refusal as the API gave it. 502 when the API cannot be reached.

## Known limits

- **The person is the check on an API's address.** A secret submitted for a wrong host goes to that host, and an API that sends a request's headers back shows the secret to the agent.
- **An agent can make itself an API** of any https address, or of an http port of the host, with a value of its own, since it holds the link ([agents' secrets](../../README.md#known-limits)): in a sandbox, a way out to the network.
- A call has no headers of the agent's own.
- The service checks which paths and methods an agent calls, not what a call does: a rule about the call's body belongs in a [service of the project's own](../../../../user_guides/write_a_service.md).
- Until sandboxes, an agent can read the secrets in `agentx/.env` and the store as it reads any file of its OS user.

## Decisions

<a id="d116"></a>
### D116. An outside API with a secret is config of the api service, which adds the authentication to an agent's call

- **Problem.** An agent's workflow calls an API of the project's own world, such as a shop's gateway, which needs a secret. In the agent's `.env`, the model's shell can read the secret; a service written for each such API is code in every project.
- **Decision.** `services.api` in `agentx.json` names each API: its base URL, one of three ways to authenticate, its secret as `"$NAME"`, and each agent's scope. An agent's call gives the API's name, a path and a body, never an address. The service refuses a call outside the agent's scope, adds the authentication and answers with the API's status and body.
- **Why.** Most such APIs differ only in their address and how they sign a request, which a few lines of config say. The secret stays with the coordinator, in `agentx/.env`, which no agent reads. A scope and a fixed base URL mean that through such an API an agent reaches only what its developer chose, and the credential goes nowhere else: a redirect is refused.
- **Rejected.** A base class each project extends for its API: code and a release for what config says. A proxy to any address the agent gives, with the credential added: an agent could send the credential anywhere. Checking a call's body by rules in the config: a project that needs that writes a service of its own.

<a id="d120"></a>
### D120. An API an agent adds is the secret a person submitted, with the base URL, scope and authentication they saw

- **Problem.** An agent finds an API it needs, which has a key. Only a developer can add an API to `agentx.json` and its secret to `agentx/.env`. An agent that could define an API and choose a stored secret for it could send that secret to an address of its own.
- **Decision.** The agent defines nothing apart from the secret: its request to the service's route `request` carries the base URL, the scope and the authentication, the person sees all three when they submit the value, and the store keeps them with it ([D118](../../README.md#d118)). A call to `/services/api/<name>` that matches no API of `agentx.json` for the agent uses the agent's secret of that name, within that scope below that base URL. An API of `agentx.json` wins on the same name.
- **Why.** Where a secret goes is fixed by the person at the one moment they handle it, so there is no second definition to keep in step with it and no check that could be missed. The agent gets a working API with one request and one link, at the service it calls.
- **Rejected.** A file of API definitions the agent writes, each naming a secret: the binding would be a comparison at every call, and the file one more thing to keep. Letting such an API use a secret of `agentx/.env`: an agent could name another API's secret with a host of its own.
- **Consequence.** A wider scope takes a new request and a new submission.

<a id="d127"></a>
### D127. An API's scope is paths, exact or with `/*`, and methods, matched on the URL as it is requested

- **Problem.** An API's paths often hold ids, such as `orders/42`, and a developer, or a person who gives a key, wants to allow a few paths and methods without listing each one. A check on a path's text can be passed with `..` in one of its spellings.
- **Decision.** A scope is `paths`, each exact or `<path>/*` for any path below it, every path when left out, and `methods`, a list or `"*"`, the default. It is the same for each agent of an API of `agentx.json` and for an agent's own, whose scope the person sees. The service matches it against the pathname of the URL it will request, below the base URL's; the query is free.
- **Why.** Two forms of path cover a fixed endpoint and a family of them, and a person reads them at a glance. The parsed URL is what the API gets, so no spelling of a path reaches past what the scope says. One rule for both kinds is one rule to learn and to check.
- **Rejected.** Patterns or regular expressions: hard to read on the page, and easy to write too wide.
- **Consequence.** A `*` in the middle of a path, such as `orders/*/items`, is no scope; `orders/*` takes it, and more.

<a id="d128"></a>
### D128. A call sends a JSON body, or a form with files from the agent's folders, made once so that an HMAC signs the bytes sent

- **Problem.** Many APIs take an upload as a form, such as a photo with its fields, and an API that checks an HMAC checks it over the very bytes it gets; a form's boundary is chosen when the form is made.
- **Decision.** A call's `files` names files of the agent's directory or storage by field. With them, the service makes a `multipart/form-data` body of the fields of the call's `body`, objects as JSON, and the files, once, and sends those bytes with their content type; an HMAC signs them. Without files, `body` is JSON.
- **Why.** Paths keep large files out of the call, which is limited to 1 MB, as other routes take files ([D117](../../README.md#d117)). A body made once is the body sent and signed.
- **Rejected.** File bytes in the call. A form that `fetch` makes as it sends, whose boundary the service would not know when it signs.
