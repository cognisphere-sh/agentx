# API service

The `api` service calls outside APIs that need a secret, for an agent. It checks each call against what that agent may call, adds the API's authentication, and answers with what the API answered, so the agent never holds the secret. An API that needs no secret is not for this service: the agent calls it itself.

There are three kinds of API:

- **Listed**: `agentx.json` names it, with its secret and the agents that may call it. The project's developer sets it up.
- **An agent's own**: the agent asks a person for the secret with a link, and the person sees where the secret will go.
- **The web app's**, `web`: the project's [web app](../../web-app.md), its API routes and its operations, which `agentx.json` grants agents; agentx sets its address and its secret ([the web API](#the-web-api)).

The code is `src/coordinator-runtime/services/api/`. The model's instructions are the [`api` skill](../../../../src/agent-runtime/pi/pi-package/skills/api/SKILL.md). The model calls a route with its [`service` tool](../../agent-runtime/pi-package.md#services), and a workflow with [`ctx.service`](../../agent-runtime/workflows.md#the-script), such as `ctx.service("api", "shop", { path: "products" })`.

## List an API

1. Add its entry under `services.api` in `agentx.json`, and the API to the block of each agent that may call it ([config](#config)).
2. Put its secret in `agentx/.env` under the variable `auth.secret` names, such as `API_SECRET_SHOP=...`.
3. Start `agentx serve` again. When an entry is wrong, it logs `Service "api" is off` and why.

## Config

An entry per listed API under `services.api` in [`agentx.json`](../runtime.md#agentxjson), and the scope of each agent that may call it in [its block](services.md#an-agents-blocks), by the API's name:

```json
"agents": {
	"main": { "services": { "api": { "shop": { "paths": ["products", "orders/*"], "methods": ["GET", "POST"] } } } },
	"support": { "services": { "api": { "shop": {} } } }
},
"services": {
	"api": {
		"shop": {
			"baseUrl": "https://shop.example.com/api",
			"auth": { "type": "hmac-sha256", "header": "X-Signature", "prefix": "sha256=", "secret": "$API_SECRET_SHOP" }
		}
	}
}
```

| Key | Default | Meaning |
|---|---|---|
| `services.api.<api>`, here `shop` | | The API's name, which is the route agents call it by. Letters, digits and dashes; not `request`, `list` or `delete`; `web` is [the web app's](#the-web-api) |
| `services.api.<api>.baseUrl` | required | The API's address, `http` or `https`. A call's path goes below it |
| `services.api.<api>.auth` | required | How the secret is sent: a `type`, with the `header` and `prefix` it takes ([auth schemes](services.md#auth-schemes)). An HMAC signs the body as it is sent, or the empty text when there is none |
| `services.api.<api>.auth.secret` | none | The secret, as [`"$NAME"`](../runtime.md#agentxjson). While it has no value, a call to the API answers 400 and says so |
| `agents.<agent>.services.api.<api>` | | The agent's scope on the API: `paths` and `methods` |
| `agents.<agent>.services.api.<api>.paths` | every path | The paths below `baseUrl` the agent may call. Each is exact, such as `products`, or `<path>/*` for every path below it: `orders/*` takes `orders/42`, not `orders`. A path that starts with `$` takes a `/` before it, such as `/$metadata`, as `"$metadata"` would be a [variable](../runtime.md#agentxjson) |
| `agents.<agent>.services.api.<api>.methods` | `"*"` | `"*"` for every method, or a list of `GET`, `POST`, `PUT`, `PATCH` and `DELETE` |

- **A new project** has `"api": { "web": {} }`, and `agentx init-agent` adds nothing to it. There are no listed APIs then, no agent may call the web app, and each agent can still ask for its own.
- **An agent's own APIs** need the project's `publicUrl`, for the link. No setting turns them off.
- **An agent whose block does not name the API** cannot call it: it gets the same 404 as for a name no API has.
- **A wrong entry leaves the whole service off**, the agents' own APIs too ([a service that is off](services.md#how-the-coordinator-runs-a-service)): a name or a `baseUrl` that breaks its rule, an `auth` or scope of the wrong shape, a key in `web`'s entry, or a scope of an agent the coordinator does not run. A secret without a value does not.

## The web API

`web` is the project's [web app](../../web-app.md): its API routes, below its `/api`, and its operations, `ops/<group>/<name>`. An agent's block grants it as it does a listed API, and agentx sets the rest:

```json
"agents": {
	"pm": { "services": { "api": { "web": { "paths": ["ops", "ops/tracker/*"] } } } }
},
"services": {
	"api": { "web": {} }
}
```

- **Its entry is `{}`**: any key, such as `baseUrl` or `auth`, leaves the service off. An agent's block for it has `paths` and `methods`, as [above](#config). No agent's own API may take the name.
- **Its address** is `http://127.0.0.1:<port>/api`, at the web app's [port](../../cli.md#ports), which the coordinator reads when it starts. No path leaves `/api`, and none holds an encoded `/` or `\`, `%2f` or `%5c`, which the web app would decode within a segment, past the scope's check.
- **Its credential** is the secret the coordinator makes at each start and writes to [`.api.json`](../runtime.md#the-api-server), sent as `Authorization: Bearer <secret>`. Only the coordinator and the web app hold it: it is not the API token.
- **Who calls** goes with each call to `web`, and to no other API: `agentx-agent`, the agent's name, from its token; `agentx-thread`, the thread its call names, `main` when it names none; and `agentx-workflow`, when a workflow calls. Only the name is proved: the thread and the workflow are the agent's word, as in [a call to the coordinator](../../contract.md#a-call-to-the-coordinator).
- **The grants are checked here**, before the call. The web app does not check them again: it runs what is asked, for the agent named.
- **`GET ops`**, a `GET` of the path `ops`, which `paths` grant as `ops`, is the web app's list of its operations, `{ operations: [{ name, description, input }] }`. Of an answer of 2xx, the service keeps the operations whose `ops/<name>` the agent's `paths` grant, all of them without `paths`, and answers `{ operations }` with those alone; an answer of another shape is `{ operations: [] }`. So an agent sees the operations its `paths` grant. Its `methods` are not checked here: an agent without `POST` sees operations it cannot call.
- **A web app that is not running** answers 502: `The web app does not answer at http://127.0.0.1:<port>, ports.web in agentx.json: it is not running, so a person starts it.`

## Routes

Who may call a route is in [the API server](../runtime.md#the-api-server).

| Route | Who | Takes | Answers |
|---|---|---|---|
| `POST /services/api/<api>` | an agent | `{ path, method?, body?, files? }` | 200 `{ status, body }`, the API's own answer; 404 when the agent has no such API; 400 with why the call was not made; 502 when the API could not be reached |
| `POST /services/api/list` | an agent | nothing | `{ listed, own }`. `listed`: the listed APIs the agent's block names, each with its base URL and the agent's scope. `own`: the agent's own, each with its description, its `use` (base URL, scope and auth) and its `status`, `submitted` or `waits for a person`. Never a secret |
| `POST /services/api/request` | an agent | `{ name, description, baseUrl, auth, paths?, methods?, thread? }` | 200 `{ url }`, the link for a person; 400 with why the secret was not asked for |
| `POST /services/api/delete` | an agent | `{ name }` | 200 `{ deleted }`: the agent's own API of that name is gone, with its secret and a request that waits; 404 when it has none |
| `GET` and `POST /services/api/submit/<token>` | anyone | | [The page](services.md#secrets-a-person-submits) a person submits the secret on |

## How it works

**A call** to `<api>`:

1. **The API** is the listed one of that name, when the agent's block names it; else the agent's own. With neither, the answer is 404, the same whether or not another agent has such an API.
2. **The method** is `POST` with a `body` or `files` and `GET` without, unless `method` names one. It must be in the scope, and a `GET` takes no `body` or `files`.
3. **The path** goes below the base URL, with its query. The service checks the address as it will be requested: it must stay below the base URL and match the scope's `paths`. So `..`, however it is spelled, leads out of neither.
4. **The body** is `body`, sent as JSON. With `files`, `{ "<field>": "<path>" }`, each a path from the agent's directory to [a file of its own](services.md#a-file-an-agent-names), it is a form with each file and each field of `body`, which must then be an object.
5. **The request** goes out with the API's authentication, and to `web` with [who calls](#the-web-api). A redirect is not followed, since it could carry the authentication to another address, and the API has 60 s to answer: either one is a 502.
6. **The answer** is 200 `{ status, body }` whatever the API's status, so the agent reads a refusal as the API gave it. `body` is JSON when the API's is, else its text.

**An agent's own API** is the secret a person submitted, with what that person saw:

1. The agent calls `request` with a name, a `description`, the base URL, `auth` without a secret, and the scope it needs, as in the config. The base URL must be `https`, or `http` on `localhost` or `127.0.0.1`, with no user, query or fragment.
2. The agent gives the link to a person ([secrets a person submits](services.md#secrets-a-person-submits)). The page shows the base URL, the paths, the methods and how the secret is sent, and asks the person to check that the address is the service's own.
3. Once the person submits, the API is the agent's under that name, and works at once. The agent's thread gets an event that says so and names the route to call.
4. A wider scope is a new `request` with the same name. The old secret and scope work until the person submits the new ones.

**What it keeps.** One file, `agentx/storage/.api-secrets.json` ([the store](services.md#secrets-a-person-submits)): each agent's own APIs, each with its description, base URL, scope, auth and secret. Each kind takes its secret from its own place only, a listed API from its `"$NAME"` and an agent's own from the store, so an agent's own API never gets a listed API's secret, or another agent's. Nothing is kept in an agent's directory or storage.

## Limits

- **A call has no headers of the agent's own**, and its body is JSON or a form.
- **The answer is read whole, as text.** A file, such as an image, cannot be downloaded this way, and the API's headers are not passed on.
- **The scope checks the path and the method**, not the query or the body. A `*` counts only at the end of a path: `orders/*/items` is no pattern. For rules on those, write a [service of the project's own](services.md#a-projects-own-service).
- **The secret goes in a header**, one of three ways. An API that takes it another way, such as in the query, or that needs two secrets, is for a [service of the project's own](services.md#a-projects-own-service).
- **The answer is passed on as it is.** An API that sends a request's headers back shows the agent the secret.
- **Only the person checks an own API's address.** A secret submitted for a wrong address is sent there. And [the agent has the link too](services.md#limits), so it can make itself an API of any `https` address, or of an `http` port of the coordinator's machine.
- **`body` is part of the call**, so it is [1 MB at most](../runtime.md#the-api-server). A file goes by its path, and has no such limit.
- **The web app's secret holds against an agent's calls**, not against an agent that reads `.api.json` itself, which, until sandboxes, it can ([what services keep](services.md#limits)). With it, an agent could call the web app as another agent.
- **While the web app is stopped, another process may take its port.** A process of this machine that listens on `ports.web` gets the web app's secret and who calls with the next agent's call to `web`, and the secret holds until `agentx serve` starts again.
