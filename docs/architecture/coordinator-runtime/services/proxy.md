# Proxy service

The `proxy` service passes an agent's calls to outside APIs that need a secret. The agent calls an API by plain HTTP, with any method, headers and body, at the proxy's address in place of the API's. The service checks the path and the method against what that agent may call, puts the API's authentication in place of the agent's token, and streams the request and the answer through as they are, so the agent never holds the secret. An API that needs no secret is not for this service: the agent calls it itself.

There are three kinds of API:

- **Listed**: `agentx.json` names it, with its secret and the agents that may call it. The project's developer sets it up.
- **An agent's own**: the agent asks a person for the secret with a link, and the person sees where the secret will go.
- **The web app's**, `web`: the project's [web app](../../web-app.md), its API routes and its operations, which `agentx.json` grants agents; agentx sets its address and its secret ([the web API](#the-web-api)).

The code is `src/coordinator-runtime/services/proxy/`. The model's instructions are the [`proxy` skill](../../../../src/agent-runtime/pi/pi-package/skills/proxy/SKILL.md).

## Call an API

An agent's commands have `AGENTX_PROXY`, `<the coordinator's address>/services/proxy/call`, and `AGENTX_TOKEN`, the agent's own token, in [their environment](../../contract.md#agentjson). A call goes to `$AGENTX_PROXY/<api>/<path>`, with the path below the API's base URL and its query, and the header `Authorization: Bearer $AGENTX_TOKEN`:

```sh
curl "$AGENTX_PROXY/openai/images/edits" -H "Authorization: Bearer $AGENTX_TOKEN" \
  -F 'image[]=@a.png' -F 'image[]=@b.png' -F prompt="…" -o edit.json
```

- **The model** calls with `curl` from its `bash` tool, whose commands have `AGENTX_THREAD` too, the thread its Pi process runs ([the Pi runner](../../agent-runtime/pi.md#how-pi-is-started)), to send as `agentx-thread`.
- **A workflow** calls with [`ctx.proxy(api, path, init)`](../../agent-runtime/workflows.md#the-script), which answers as `fetch` does and sends its thread and workflow.
- **A script of the agent's own** calls with `callProxy(agentRoot, api, path, init, caller)` of the `@cognisphere-sh/agentx` package.
- **The `service` tool** does not call it: it sends JSON to a route and reads JSON back.

## List an API

1. Add its entry under `services.proxy` in `agentx.json`, and the API to the block of each agent that may call it ([config](#config)).
2. Put its secret in `agentx/.env` under the variable `auth.secret` names, such as `API_SECRET_SHOP=...`.
3. Start `agentx serve` again. When an entry is wrong, it logs `Service "proxy" is off` and why.

## Config

An entry per listed API under `services.proxy` in [`agentx.json`](../runtime.md#agentxjson), and the scope of each agent that may call it in [its block](services.md#an-agents-blocks), by the API's name:

```json
"agents": {
	"main": { "services": { "proxy": { "shop": { "paths": ["products", "orders/*"], "methods": ["GET", "POST"] } } } },
	"support": { "services": { "proxy": { "shop": {} } } }
},
"services": {
	"proxy": {
		"shop": {
			"baseUrl": "https://shop.example.com/api",
			"auth": { "type": "hmac-sha256", "header": "X-Signature", "prefix": "sha256=", "secret": "$API_SECRET_SHOP" }
		}
	}
}
```

| Key | Default | Meaning |
|---|---|---|
| `services.proxy.<api>`, here `shop` | | The API's name, which agents call it by. Letters, digits and dashes; `web` is [the web app's](#the-web-api) |
| `services.proxy.<api>.baseUrl` | required | The API's address, `http` or `https`. A call's path goes below it |
| `services.proxy.<api>.auth` | required | How the secret is sent: a `type`, with the `header` and `prefix` it takes ([auth schemes](services.md#auth-schemes)). An HMAC signs the body as it is sent, or the empty text when there is none |
| `services.proxy.<api>.auth.secret` | none | The secret, as [`"$NAME"`](../runtime.md#agentxjson). While it has no value, a call to the API answers 400 and says so |
| `agents.<agent>.services.proxy.<api>` | | The agent's scope on the API: `paths` and `methods` |
| `agents.<agent>.services.proxy.<api>.paths` | every path | The paths below `baseUrl` the agent may call. Each is exact, such as `products`, or `<path>/*` for every path below it: `orders/*` takes `orders/42`, not `orders`. A path that starts with `$` takes a `/` before it, such as `/$metadata`, as `"$metadata"` would be a [variable](../runtime.md#agentxjson) |
| `agents.<agent>.services.proxy.<api>.methods` | `"*"` | `"*"` for every method, or a list of `GET`, `POST`, `PUT`, `PATCH` and `DELETE` |

- **A new project** has `"proxy": { "web": {} }`, and `agentx init-agent` adds nothing to it. There are no listed APIs then, no agent may call the web app, and each agent can still ask for its own.
- **An agent's own APIs** need the project's `publicUrl`, for the link. No setting turns them off.
- **An agent whose block does not name the API** cannot call it: it gets the same 404 as for a name no API has.
- **A wrong entry leaves the whole service off**, the agents' own APIs too ([a service that is off](services.md#how-the-coordinator-runs-a-service)): a name or a `baseUrl` that breaks its rule, an `auth` or scope of the wrong shape, a key in `web`'s entry, or a scope of an agent the coordinator does not run. A secret without a value does not.

## The web API

`web` is the project's [web app](../../web-app.md): its API routes, below its `/api`, and its operations, `ops/<group>/<name>`. An agent's block grants it as it does a listed API, and agentx sets the rest:

```json
"agents": {
	"pm": { "services": { "proxy": { "web": { "paths": ["ops", "ops/tracker/*"] } } } }
},
"services": {
	"proxy": { "web": {} }
}
```

- **Its entry is `{}`**: any key, such as `baseUrl` or `auth`, leaves the service off. An agent's block for it has `paths` and `methods`, as [above](#config). No agent's own API may take the name.
- **Its address** is `http://127.0.0.1:<port>/api`, at the web app's [port](../../cli.md#ports), which the coordinator reads when it starts. No path leaves `/api`, and none holds an encoded `/` or `\`, `%2f` or `%5c`, which the web app would decode within a segment, past the scope's check.
- **Its credential** is the secret the coordinator makes at each start and writes to [`.api.json`](../runtime.md#the-api-server), sent as `Authorization: Bearer <secret>`. Only the coordinator and the web app hold it: it is not the API token.
- **Who calls** goes with each call to `web`, and to no other API: `agentx-agent`, the agent's name, from its token; `agentx-thread`, the thread its call names, `main` when it names none; and `agentx-workflow`, when a workflow calls. Only the name is proved: the thread and the workflow are the agent's word, as in [a call to the coordinator](../../contract.md#a-call-to-the-coordinator). An `agentx-agent` the agent sends itself is dropped.
- **The grants are checked here**, before the call. The web app does not check them again: it runs what is asked, for the agent named.
- **`GET ops`** is the web app's list of all its operations, `{ operations: [{ name, description, input }] }`, passed on as any answer is. The agent's scope says which ones it may run, and is checked when it runs one.
- **A web app that is not running** answers 502: `The web app does not answer at http://127.0.0.1:<port>, ports.web in agentx.json: it is not running, so a person starts it.`

## Routes

Who may call a route is in [the API server](../runtime.md#the-api-server).

| Route | Who | Takes | Answers |
|---|---|---|---|
| any method `/services/proxy/call/<api>/<path>` | an agent | the API's request: its method, query, headers and body | the API's answer as it is: its status, headers and body; 404 `{ error }` when the agent has no such API; 400 `{ error }` with why the call was not made; 502 `{ error }` when the API could not be reached |
| `POST /services/proxy/list` | an agent | nothing | `{ listed, own }`. `listed`: the listed APIs the agent's block names, each with its base URL and the agent's scope. `own`: the agent's own, each with its description, its `use` (base URL, scope and auth) and its `status`, `submitted` or `waits for a person`. Never a secret |
| `POST /services/proxy/request` | an agent | `{ name, description, baseUrl, auth, paths?, methods?, thread? }` | 200 `{ url }`, the link for a person; 400 with why the secret was not asked for |
| `POST /services/proxy/delete` | an agent | `{ name }` | 200 `{ deleted }`: the agent's own API of that name is gone, with its secret and a request that waits; 404 when it has none |
| `GET` and `POST /services/proxy/submit/<token>` | anyone | | [The page](services.md#secrets-a-person-submits) a person submits the secret on |

## How it works

**A call** to `<api>`, a [stream route](../runtime.md#the-api-server) whose body the API server does not read:

1. **The API** is the listed one of that name, when the agent's block names it; else the agent's own. With neither, the answer is 404, the same whether or not another agent has such an API.
2. **The method** must be one of `GET`, `POST`, `PUT`, `PATCH` and `DELETE`, and in the scope.
3. **The path** goes below the base URL, with its query as it was sent. The coordinator's address resolves `..` first, so a path that leads out of `call/<api>/` names another API, or a route of the service's own. The service then checks the address as it will be requested: it must stay below the base URL and match the scope's `paths`.
4. **The headers** go on as the agent sent them, but `Authorization`, which holds the agent's token, `Host`, those of one connection alone, such as `Connection`, `Transfer-Encoding` and `Expect`, and every `agentx-*`. The API's authentication is set after, over any header of that name the agent sent, and to `web` [who calls](#the-web-api).
5. **The body** streams through, at any size. An API that signs it with an HMAC gets it read whole first, as the signature covers it: 32 MB at most.
6. **The answer** streams back as the API gave it, with its status and headers, but those of one connection alone; compressed when the API compressed it. A redirect is not followed, since it could carry the authentication to another address: the agent gets it. A call may take as long as it needs, but may not be silent for 5 minutes, in either direction: then it is a 502, or, once the answer has begun, it is cut. An agent that hangs up stops the call.

**An agent's own API** is the secret a person submitted, with what that person saw:

1. The agent calls `request` with a name, a `description`, the base URL, `auth` without a secret, and the scope it needs, as in the config. The base URL must be `https`, or `http` on `localhost` or `127.0.0.1`, with no user, query or fragment.
2. The agent gives the link to a person ([secrets a person submits](services.md#secrets-a-person-submits)). The page shows the base URL, the paths, the methods and how the secret is sent, and asks the person to check that the address is the service's own.
3. Once the person submits, the API is the agent's under that name, and works at once. The agent's thread gets an event that says so and how to call it.
4. A wider scope is a new `request` with the same name. The old secret and scope work until the person submits the new ones.

**What it keeps.** One file, `agentx/storage/.proxy-secrets.json` ([the store](services.md#secrets-a-person-submits)): each agent's own APIs, each with its description, base URL, scope, auth and secret. Each kind takes its secret from its own place only, a listed API from its `"$NAME"` and an agent's own from the store, so an agent's own API never gets a listed API's secret, or another agent's. Nothing is kept in an agent's directory or storage.

## Limits

- **The scope checks the path and the method**, not the query, the headers or the body. A `*` counts only at the end of a path: `orders/*/items` is no pattern. For rules on those, write a [service of the project's own](services.md#a-projects-own-service).
- **The secret goes in a header**, one of three ways. An API that takes it another way, such as in the query, or that needs two secrets, is for a [service of the project's own](services.md#a-projects-own-service).
- **The answer is passed on as it is.** An API that sends a request's headers back shows the agent the secret.
- **Only the person checks an own API's address.** A secret submitted for a wrong address is sent there. And [the agent has the link too](services.md#limits), so it can make itself an API of any `https` address, or of an `http` port of the coordinator's machine.
- **The agent's token is in its commands' environment**, as it is in its `agent.json`, which it can read until sandboxes. A command that prints it shows it to the model, which could then call the coordinator as the agent, no more.
- **The web app's secret holds against an agent's calls**, not against an agent that reads `.api.json` itself, which, until sandboxes, it can ([what services keep](services.md#limits)). With it, an agent could call the web app as another agent.
- **While the web app is stopped, another process may take its port.** A process of this machine that listens on `ports.web` gets the web app's secret and who calls with the next agent's call to `web`, and the secret holds until `agentx serve` starts again.
