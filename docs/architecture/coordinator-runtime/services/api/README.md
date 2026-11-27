# api

An optional [service](../../README.md#services) of the coordinator: outside APIs that need a secret, which agents call without holding it. `agentx.json` names each API, how it authenticates and which paths each agent may call; the service adds the authentication and makes the request ([D116](#d116)). An agent adds an API of its own by asking a person for its secret ([D120](#d120)). Code: `src/coordinator-runtime/services/api/api.ts`.

## Setup

- **Config**, in `agentx.json`, an entry per API under `services.api`; `"api": {}` turns the service on for the agents' own APIs alone:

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

  | Field | Meaning |
  |---|---|
  | `baseUrl` | The API's address, `http` or `https`. A call's path goes below it. |
  | `auth.type` | `bearer`: the secret as `Authorization: Bearer <secret>`. `header`: the secret as the value of `auth.header`. `hmac-sha256`: an HMAC-SHA256 of the request's body, keyed with the secret, as hex in `auth.header`, after `auth.prefix` when there is one. |
  | `auth.secret` | The name of the variable that holds the secret. It starts with `API_SECRET_`. |
  | `agents` | The agents that may call the API, each with `paths`, the paths it may call, below the base URL. |

- **Secrets:** each API's, by the name its `auth.secret` gives, in the coordinator's environment or `agent-x/.env`, or submitted by a person ([secrets](../secrets/README.md#a-secret-of-the-project)). The service's `secrets` is `API_SECRET_*?`: it gets every such variable, and none is asked for by itself ([D110](../../README.md#d110)), since the config says which there are.

`onStart` checks each entry. An API without a base URL, with an unknown `auth.type`, without the header its type needs, with a secret whose name does not start with `API_SECRET_`, or that names an agent the coordinator does not run or one without `paths`, leaves the service off. An API whose secret is not set is kept: the service says so at start, and a call to it is refused with the variable's name and how to ask a person for it.

## An agent's own APIs

A secret a person submitted for an agent with the use `{ "api": "<base URL>", "auth": … }` ([secrets](../secrets/README.md#a-request)) is an API of that agent, under the secret's name. The base URL and the authentication are the ones the person saw on the page. The agent may call any path below the base URL, with a query.

- An API of `agentx.json` that lists the agent wins over the agent's secret of the same name.
- Each kind takes its secret from its own place only: an API of `agentx.json` from the project's secrets, those of `agent-x/.env` and those a person submitted for the project, an agent's from that agent's stored secrets. So an agent's API never gets a secret of the project, or another agent's.
- The store is read on each call, so the API works from the moment the secret is submitted.

## A call

`POST /services/api/<api>`, an agent route ([D114](../../README.md#d114)), with `{ "path", "body"?, "method"? }`. The model calls it with its `service` tool, a workflow with `ctx.service("api", "<api>", { path, body })`.

1. **Finds the API** for the agent the token names: one of `agentx.json` that lists the agent, else the agent's own. Without either: 404, the same for an API there is not and one that lists another agent, so an agent learns of no other's.
2. **Checks the secret.** An API of `agentx.json` whose secret is not set: 400, which names its variable and the `secrets request` that asks a person for it.
3. **Checks the path.** For an API of `agentx.json`, without the slashes around it, it must be one of the paths the API lists for the agent, or 400, which names those paths. For every API, the address is parsed as it will be requested, and must have the base URL's origin and a path below the base URL's, so `..`, however it is spelled, leads nowhere else: 400.
4. **Makes the request** to `<baseUrl>/<path>`: a `POST` with `body` as JSON when it is given, a `GET` without, or the `method` the call names, one of `GET`, `POST`, `PUT`, `PATCH` and `DELETE`; a `GET` with a body is refused. It adds the API's authentication; an HMAC is made over the exact bytes sent, the empty text without a body. A redirect is an error, and the API has 60 s to answer.
5. **Answers** 200 `{ "status", "body" }`: the API's status and its body, as JSON when it is JSON and as text otherwise, whatever the status, so the agent reads a refusal as the API gave it. 502 when the API cannot be reached.

## Known limits

- A listed path is matched whole: an API of `agentx.json` whose paths hold ids, such as `orders/42`, needs each one listed, and takes no query beyond what a listed path holds.
- A call's body is JSON, and it has no headers of the agent's own.
- An agent's own API has no list of paths: the agent may call everything below the base URL the person saw.
- The service checks who may call which path, not what a call does: a rule about the call's body belongs in a [service of the project's own](../../../../user_guides/write_a_service.md).
- Until sandboxes, an agent can read the secrets in `agent-x/.env` as it reads any file of its OS user.

## Decisions

<a id="d116"></a>
### D116. An outside API with a secret is config of the api service, which adds the authentication to an agent's call

- **Problem.** An agent's workflow calls an API of the project's own world, such as a shop's gateway, which needs a secret. In the agent's `.env`, the model's shell can read the secret; a service written for each such API is code in every project.
- **Decision.** `services.api` in `agentx.json` names each API: its base URL, one of three ways to authenticate, the name of its secret, and the paths each agent may call. An agent's call gives the API's name, a path and a body, never an address. The service refuses a path the API does not list for that agent, adds the authentication and answers with the API's status and body.
- **Why.** Most such APIs differ only in their address and how they sign a request, which a few lines of config say. The secret stays with the coordinator, in `agent-x/.env` or its store, which no agent reads. Listed paths and a fixed base URL mean that through such an API an agent reaches only what its developer chose, and the credential goes nowhere else: a redirect is refused.
- **Rejected.** A base class each project extends for its API: code and a release for what config says. A proxy to any address the agent gives, with the credential added: an agent could send the credential anywhere. Checking a call's body by rules in the config: a project that needs that writes a service of its own.
- **Consequence.** The secret's name starts with `API_SECRET_`, so the coordinator gives the service these variables and no other service's.

<a id="d120"></a>
### D120. An API an agent adds is the secret a person submitted, with the base URL and authentication they saw

- **Problem.** An agent finds an API it needs, which has a key. Only a developer can add an API to `agentx.json` and its secret to `agent-x/.env`. An agent that could define an API and choose a stored secret for it could send that secret to an address of its own.
- **Decision.** The agent defines nothing apart from the secret: its request to the [secrets service](../secrets/README.md) carries the base URL and the authentication, the person sees both when they submit the value, and the store keeps them with it. A call to `/services/api/<name>` that matches no API of `agentx.json` for the agent uses the agent's secret of that name, and goes only below that base URL. An API of `agentx.json` wins on the same name.
- **Why.** Where a secret goes is fixed by the person at the one moment they handle it, so there is no second definition to keep in step with it and no check that could be missed. The agent gets a working API with one request and one link.
- **Rejected.** A file of API definitions the agent writes, each naming a secret: the binding would be a comparison at every call, and the file one more thing to keep. Letting such an API use a secret of `agent-x/.env`: an agent could name another API's secret with a host of its own.
- **Consequence.** The service must be on, `"api": {}` at least, for an agent's APIs to work. An agent's API has every path below its base URL, and every method.
