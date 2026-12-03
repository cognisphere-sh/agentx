# Webhooks

A [service](../../README.md#services) of the coordinator: each agent's webhooks. A webhook is a URL that an outside service calls when something happens, such as a call that ended in Retell or an SMS that came in on ClickSend. The agent makes and keeps its webhooks itself, through the service's agent routes, and each request runs one of its [workflows](../../../agent-runtime/workflows/README.md) ([D101](#d101)). Each machine gives a webhook a URL of its own, and the agent hears of each new one, to set it where the webhook's service calls it ([D129](#d129), [D130](#d130)). A webhook may check each request with its signing secret, which a person submits for it, and say what to answer ([D119](#d119)). Code: `src/coordinator-runtime/services/webhooks/`: `webhooks.ts`, the service, and `hooks.ts`, the agent's webhooks file and this machine's tokens.

## Setup

- **Config:** none of its own, only `publicUrl` in `agentx.json`, the address the outside reaches `agentx serve` at. Without it the service is off.

- **Secrets:** none of the project's. Each webhook's token is this machine's, in `agentx/storage/.webhook-tokens.json`, with the project's address it was given out at, and each webhook's signing secret, which a person submits, is in `agentx/storage/.webhooks-secrets.json` ([agents' secrets](../../README.md#agents-secrets)).
- **Routes:**
  - `POST /services/webhooks/<agent>/<name>/<token>`, public: a request. It checks the token itself.
  - `GET` of the same path, public: a handshake that asks for a value of its query back.
  - `POST /services/webhooks/create`, `secret`, `list`, `rotate` and `delete`, agent routes ([D114](../../README.md#d114)): the agent's own webhooks.
  - `GET` and `POST /services/webhooks/submit/<token>`, public: the page of a webhook's signing secret.

## An agent's webhooks

`.pi/knowledge/webhooks/webhooks.json`, in the agent's [knowledge](../../../agent-runtime/agent/README.md#knowledge), lists them by name, and is checked in, without their tokens:

```json
{
	"calls": { "workflow": "call-ended", "description": "Retell agent agent_123's webhook_url" },
	"orders": {
		"workflow": "order-paid",
		"description": "The shop's order webhook, in its admin under Settings",
		"verify": { "type": "hmac-sha256", "header": "X-Signature", "prefix": "sha256=" },
		"respond": { "status": 202, "body": { "ok": true } }
	}
}
```

| Key | Meaning |
|---|---|
| `workflow` | The workflow each request runs. |
| `description` | Who calls it and where its URL is set, so the agent can find it there again to change it or take it off. |
| `verify` | Optional. How each request is checked with the webhook's [signing secret](#a-webhooks-signing-secret): `type` `bearer` (`Authorization: Bearer <secret>`), `header` (the secret as the value of `header`) or `hmac-sha256` (an HMAC-SHA256 keyed with the secret, as hex in `header`, after `prefix` when there is one). An HMAC signs the body, or `signed` when given: text with `{body}` and `{header.<name>}`, such as `v0:{header.x-slack-request-timestamp}:{body}`. |
| `respond` | Optional. What a request is answered: `{ "status"?, "body"? }`, a status from 200 to 299 and a JSON body, or `{ "echo": "body.<field>" }` or `{ "echo": "query.<name>" }`, for a handshake. |

The agent keeps the file through the service's routes, never by hand ([webhooks skill](../../../agent-runtime/pi/pi-package/README.md#skills)), with its `service` tool:

| Route | Body | What it does |
|---|---|---|
| `create` | `{ name, workflow, description, verify?, respond? }` | Makes a webhook, gives it a token on this machine and answers `{ url, note }`, the URL being `<publicUrl>/services/webhooks/<agent>/<name>/<token>`. For a name that exists, it gives the webhook these settings and keeps the token, so the URL stays. It refuses, with 400, a name with other than letters, digits and dashes, a workflow the agent does not have, an empty description, and a `verify` or `respond` of the wrong shape. The note says whether the URL is new, to set, and when the webhook's signing secret still waits for a person. |
| `secret` | `{ name, description, thread? }` | Asks a person for the signing secret of a webhook with `verify`, and answers `{ url }`, the link to give them ([below](#a-webhooks-signing-secret)). |
| `list` | none | Each webhook's name, its URL on this machine, given out as at a start, its settings, with `verify` its `secret`, `submitted`, `waits for a person` or `not asked for`, and the last line of its log. |
| `rotate` | `{ name }` | Drops its token on this machine and gives it a new one, so its old URL answers 404 at once, and answers the new URL. |
| `delete` | `{ name }` | Removes it, its token and its signing secret, and answers its description, where the URL is still set. |

The service is on only with `publicUrl`, so every URL it answers works.

The service reads the file on every request, so a change applies at once.

## Each machine's URLs

A webhook's token is this machine's ([D129](#d129)): `agentx/storage/.webhook-tokens.json` keeps, by agent and webhook, the token and the project's address it was given out at. A URL is new when its token is, or when the project's address is another. At each start, the service gives out the URL of each of the agents' webhooks, with a new token when the webhook has none here, and delivers one event to the agent's `main` thread for each URL that is new or changed, as on a new machine or a new tunnel's address: keyed `webhook-url:<name>:<url>`, with `source: webhook` and `webhook: <name>` in its metadata, the URL, and the webhook's description, which says where to set it. A plain restart delivers nothing.

The agent sets the URL at the calling service, and takes it off the same way, with that service's Composio tool, such as `RETELLAI_UPDATE_AGENT` with `webhook_url`, or, when Composio has none, with an API of its own through the [api service](../api/README.md#an-agents-own-apis), whose key a person submits, scoped to the path and method that set the webhook ([D130](#d130)). The [webhooks skill](../../../agent-runtime/pi/pi-package/README.md#skills) shows both. When neither works, the agent tells a person where to set it.

## A webhook's signing secret

A webhook with `verify` checks each request with a signing secret of its own, which the agent asks a person for with the route `secret`, `{ name, description, thread? }`, `description` saying what the secret is and where the person finds it. The service answers the link to the [page](../../README.md#agents-secrets), which says the secret is used only to check the requests that reach that webhook, and is sent nowhere. It keeps the value in `agentx/storage/.webhooks-secrets.json`, for that webhook alone. A webhook without `verify` is refused. `create` with a new `verify` keeps the secret; `delete` deletes it.

## A request

1. **Finds the webhook.** The agent must be one the coordinator runs, its file must list the name with a workflow, and its token on this machine must equal the URL's, compared in constant time. Otherwise: 404, the same for each case, so a caller learns nothing ([D102](#d102)). A file that cannot be read: 503, and a line in the coordinator's log.
2. **Checks it**, when the webhook has `verify`, with its signing secret, which a person submitted for this webhook ([D118](../../README.md#d118)). Without it, or with a `verify` of the wrong shape: 503, reported as a refusal below, which says to ask for the secret with the route `secret`. The header is compared in constant time, an HMAC over the body's exact bytes; a request that fails gets 401, a line in the log, and no event.
3. **Echoes a handshake**, when `respond` is `{ "echo": "body.<field>" }` and the JSON body has that field as text or a number: 200 with the value as plain text, and no event.
4. **Delivers** with `context.deliver`, on the thread `workflow.<workflow>`:
   - key `webhook:<random id>`: each request is an event of its own ([D103](#d103));
   - content `Webhook <name> was called. The request's body is in the file body, and its headers are in headers.json.`, and the files line;
   - `body`, the request's body byte for byte, and `headers.json`, its headers, in the event's folder;
   - metadata `source: webhook`, `webhook: <name>` and the request's `content-type`, with the fact `agentX-Service: webhooks`.
5. **Answers** once the event is in the inbox: 200 with the event's id, or the status and body of a fixed `respond`. 503 when the event cannot be written, so the caller sends it again.
6. **Logs** a line in `storage/workspace/webhook-logs/<name>.log`: the time, in the agent's time zone, the status, and the event's id, `handshake`, or why there is no event. A request that matched no webhook is not logged.

A `GET` is only a handshake: for a webhook whose `respond` is `{ "echo": "query.<name>" }`, a request with that query parameter gets its value back as plain text, with no event. Any other `GET` gets 404.

A request the agent refuses, such as one for a workflow it no longer has or one whose secret nobody has submitted, answers 503, so its caller sends it again once the agent has fixed it, and the agent's `main` thread hears why once per webhook and reason, keyed `webhook:<name>:<reason>`, as the [scheduler](../scheduler/README.md) tells of a fire the agent refuses.

The agent need not be running: the event waits in its inbox. Nothing an agent writes runs while the caller waits for its answer.

## The workflow

Without `verify`, the token is the only check at the door, and even with it a workflow treats a request as a hint: it reads the item's id from `storage/workspace/inbox/<event id>/body`, fetches the item through Composio, with `ctx.service("composio", "execute", …)`, such as `RETELLAI_RETRIEVE_CALL_DETAILS_BY_ID`, and acts only on what the service gives back ([D102](#d102)). It keys what it sends by the item's id, so a service that sends one thing twice is heard once.

## Known limits

- **No answer the agent computes.** The answer is fixed, or an echo, so a service that needs an answer that steers a call, such as Twilio's `voice_url` or Retell's `inbound_webhook_url`, cannot use a webhook ([D103](#d103)).
- **A body of up to 1 MB**, the API server's limit: a larger one gets 413 and is never delivered. A `GET` is a handshake only, so a service that sends its events by GET, such as ClickSend with `webhook_type: get`, is set to POST.
- **A signature inside a header of several parts**, such as Stripe's `t=…,v1=…`, is not checked: `verify` compares the whole header.
- **A `GET` handshake is not checked** beyond the token: `verify` applies to a POST.
- **Anyone with the URL can wake the workflow** of a webhook without `verify`, until the agent rotates it. The token is in every request, so in the service's own logs and dashboard.
- **A service calls one machine.** A laptop's run whose agent sets its URL takes the webhook from the server until the server's agent sets its own back.
- **Events are lost** while `agentx serve` is down for longer than the calling service keeps sending them again. A [schedule](../scheduler/README.md) that polls the service covers the gap.
- **A refusal is reported once** per webhook and reason: a workflow removed, given back and removed again is not reported the second time. Its log still has every request.
- Until sandboxes, an agent can write another agent's webhooks file, and read this machine's tokens, as it can any file of its OS user.

## Decisions

<a id="d101"></a>
### D101. An agent's webhook is a URL with a random token, which the agent makes and keeps through the webhooks service, and each request runs one of its workflows

- **Problem.** Many services, such as Retell, Twilio and ClickSend, report what happens by calling a URL, and Composio has no trigger for most of them. The agent must be able to set one up and take it down by itself, and handling the requests needs no model.
- **Decision.** The webhooks service serves `POST /services/webhooks/<agent>/<name>/<token>`. The agent makes, lists, rotates and deletes its webhooks with the service's agent routes ([D114](../../README.md#d114)), which keep each one, with the workflow it runs, in the agent's knowledge, `.pi/knowledge/webhooks/webhooks.json`, checked in ([D35](../../../agent-runtime/agent/README.md#d35)); its token is this machine's ([D129](#d129)). The service reads the file on every request and delivers each request to the webhook's workflow, with its body and headers as files.
- **Why.** The agent sets the URL at the service itself ([D130](#d130)), so it sets up and takes down both ends. The service makes the token, which a model cannot make random, and is called like every other service, so the agent learns one way to reach the coordinator. A workflow is the only target, because a stranger wrote the request, and a script reads it before the model does. The agent must know the URL to set it at the calling service, so the token is no secret from it.
- **Rejected.** A command of the CLI that writes the file inside the agent: a second way to do what a service call does, and one a sandbox would have to allow.

<a id="d102"></a>
### D102. The URL's token is every webhook's check, and the workflow confirms what a request says through Composio

- **Problem.** Each service signs its requests its own way, with a secret of the account, such as Twilio's auth token or Retell's API key. The agent's accounts are in Composio, which does not give those secrets out, and each is a key to the whole account.
- **Decision.** The service checks the token of every request, in constant time, and answers 404 alike for no agent, no webhook and a wrong token. A webhook needs nothing more: its workflow treats a request as a hint, fetches what it names through Composio, with `ctx.service("composio", "execute", …)`, and acts only on what the service gives back.
- **Why.** Every service that calls a URL carries the token, and no provider's key reaches the agent. A forged request with a made-up id fetches nothing; one with a real id re-reads real data.
- **Rejected.** A verifier per provider in agentx, with each provider's account key in the agent's environment, around Composio's policy.
- **Consequence.** A leaked URL lets anyone wake the workflow of a webhook without `verify` ([D119](#d119)) until the agent rotates it.

<a id="d103"></a>
### D103. A webhook answers once the event is in the inbox, and never with an answer the agent computes

- **Problem.** Some services wait for an answer made from the request, such as one that steers a call, as Twilio's `voice_url` and Retell's `inbound_webhook_url` expect. A workflow runs later and cannot give it.
- **Decision.** The service answers once the event is in the inbox, with 200 and the event's id or with what the webhook's `respond` says ([D119](#d119)), and 503 when it cannot be. Each request is an event of its own, with a random key, and the workflow keys what it sends by the item's id. A request the agent refuses, such as one for a workflow it no longer has, answers 503, so the caller sends again, and the agent's `main` thread hears why once per webhook and reason, as the scheduler tells of a fire the agent refuses.
- **Why.** The services that report what happened, such as a Retell agent's `webhook_url`, Twilio's `status_callback` and ClickSend's inbound rules, take any 200, or a fixed answer. Code that answers at once would be the first agent code the coordinator runs, in the agent's environment, and later in its sandbox.
- **Rejected.** A function a webhook's workflow exports, which the service runs for each request to make the answer. A key made from a hash of the body: nothing prunes the queue, so a later request with the same body would be dropped for good.

<a id="d119"></a>
### D119. A webhook's check and answer are declared in the webhook, with a signing secret a person submits for it

- **Problem.** A service that signs its requests, or sends a key with them, lets a webhook know its caller, and some services need a set answer or a handshake before they send anything. The agent must set both up itself, without holding the signing secret and without code of its own in the coordinator.
- **Decision.** A webhook may have `verify`: one of three schemes, the ones the [api service](../api/README.md) adds to a call, and for an HMAC the text it signs. Its signing secret is its own: the agent asks a person for it with the route `secret`, the service keeps it in its store for that webhook alone ([D121](../../README.md#d121)), and answers 401 to a request that fails. A webhook may have `respond`: a fixed status and body, or an echo of a field of the body or of the query, as text.
- **Why.** A header compared to a secret and an HMAC of the body cover most services, and a few fields say them. The secret is bound to one webhook, so no other webhook of the agent can test a guess against it, and it goes with the webhook when it is deleted. An echo and a fixed answer need nothing of the agent's to run.
- **Rejected.** Code of the agent's that runs in the coordinator to check or answer a request. Holding the request open until a workflow answers: a workflow starts in seconds, and most callers wait less.
- **Consequence.** A request for a webhook whose secret nobody has submitted gets 503, so its caller sends it again. A scheme outside these three is a [service of the project's own](../../../../user_guides/write_a_service.md).

<a id="d129"></a>
### D129. A webhook's token is each machine's own, and the agent hears of each URL that is new there

- **Problem.** A webhook's URL is the address of the machine that runs the project, a server's or a laptop's tunnel, with a token. A token in the checked-in file would be in every clone, and on every machine that runs the project.
- **Decision.** `.pi/knowledge/webhooks/webhooks.json` holds what a webhook does, without a token. Each machine gives each webhook a token of its own, kept in `agentx/storage/.webhook-tokens.json` with the project's address it was given out at. At each start, the service gives out each webhook's URL and delivers one event to the agent's `main` thread for each URL that is new or changed, keyed by the URL; a plain restart delivers none.
- **Why.** A token stays on the machine whose requests it lets in, and nobody who reads the repository can call a webhook. The agent sets the new URL where the service calls it, as it set the first ([D130](#d130)), so a new server or a new tunnel's address needs no person. Keyed by the URL, the event comes once.
- **Consequence.** A webhook's service calls one machine at a time.

<a id="d130"></a>
### D130. The agent sets a webhook's URL with the service's Composio tool, or with an API of its own

- **Problem.** The agent must set a webhook's URL at the service that calls it, each time the URL is new, and take it off there. Composio has a tool for this for some services and not for others, and each service registers a URL its own way.
- **Decision.** The agent sets it with the service's Composio tool, or else with an API of its own through the [api service](../api/README.md#an-agents-own-apis), whose key a person submits, scoped to the path and method that set the webhook; when neither works, it tells a person. The coordinator has no code for any service's registration. The `webhooks` skill shows both, with Retell.
- **Why.** Both ways keep the service's key out of the agent, and the person sees the scope of the key they give. A skill teaches what code in agentx would have to follow, service by service.
- **Rejected.** A registration per service in the webhooks service.
