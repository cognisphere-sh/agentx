# Webhooks service

Gives each agent webhooks: URLs that an outside service calls when something happens, such as a call that ended, each request an event for the agent with the request's body and headers as files. A [page](pages.md) the agent makes calls its webhooks too, through the web app, with no URL. The agent makes and keeps its webhooks itself, through the service's routes. It never holds a webhook's signing secret: a person submits it through a link.

The code is `src/coordinator-runtime/services/webhooks/`: `webhooks.ts`, the service, and `hooks.ts`, the agent's file of webhooks and this machine's tokens. The model's instructions are the `webhooks` skill ([`SKILL.md`](../../../../src/agent-runtime/pi/pi-package/skills/webhooks/SKILL.md)).

## Set it up

1. For outside services, set the project's `publicUrl`, and forward `/agentx/services/webhooks/` to `agentx serve` from the internet, as `agentx server` and `agentx dev` do. A page needs neither.
2. Ask the agent in plain words, such as "tell me each time a Retell call ends". It writes the workflow, makes the webhook, and sets its URL at Retell, with its Composio tool or an [API](api.md) whose key a person gives it.

## Config

None of its own: nothing goes under `services.webhooks` in `agentx.json`.

- **A URL needs `publicUrl`** ([`agentx.json`](../runtime.md#agentxjson)), the address outside services call. Without it, as in `agentx dev` with no tunnel, the service runs, and a webhook has no URL: `create` and `list` give none, `rotate` is refused, and a request to a URL, with a token left from a run that had one too, answers 503, so its caller sends it again. Only [pages](#a-call-from-a-page) call it then. Once `publicUrl` is set, the next start gives out the URLs and tells the agent ([what it hears](#what-the-agent-hears)).
- **Every agent has it.** No agent can be left out.
- **A new agent has no webhooks**: its `.pi/knowledge/webhooks/webhooks.json` is `{}`.

## Routes

An agent calls its routes with the model's [`service` tool](../../agent-runtime/pi-package.md#services) or a workflow's `ctx.service`. A call that is refused answers 400 with why. What each access means is in [the API server](../runtime.md#the-api-server).

| Route | Access | Takes | Does |
|---|---|---|---|
| `POST /services/webhooks/create` | `agent` | `{ name, description, workflow?, threadId?, verify?, respond? }` | Makes a webhook, or replaces the [settings](#a-webhooks-settings) of the one of that name and keeps its URL. Answers `{ url, note }`; the note says whether the URL is new, and whether its signing secret is still missing. Without `publicUrl`, no `url`, and the note says why, and that the secret can be asked for once `publicUrl` is set |
| `POST /services/webhooks/secret` | `agent` | `{ name, description, thread? }` | Asks a person for the signing secret of a webhook that has `verify`. Answers `{ url }`, the link for the person ([secrets a person submits](services.md#secrets-a-person-submits)) |
| `POST /services/webhooks/list` | `agent` | nothing | Answers `{ webhooks }`: each one's `name`, `url` (with `publicUrl`) and settings; `secret` when it has `verify`: `submitted`, `waits for a person` or `not asked for`; and `lastRequest`, the last line of its log, or `none` |
| `POST /services/webhooks/rotate` | `agent` | `{ name }` | Gives it a new URL and answers `{ url }`. The old one answers 404 at once. Refused without `publicUrl` |
| `POST /services/webhooks/delete` | `agent` | `{ name }` | Deletes it, with its token and its signing secret. Answers `{ deleted, description }` |
| `GET` and `POST /services/webhooks/submit/<token>` | `public` | | The page a person submits a signing secret on |
| `POST /services/webhooks/page` | `private` | `{ agent, name, page: { id, title }, data, user }` | For the web app: [a call from a page](#a-call-from-a-page). Answers `{ event }` |
| `POST /services/webhooks/<agent>/<name>/<token>` | `public` | any body | [A request](#a-request) to a webhook |
| `GET /services/webhooks/<agent>/<name>/<token>` | `public` | a query | A handshake only: answers the value of the query parameter the webhook echoes, as plain text, with no event. Any other `GET` gets 404 |

### A webhook's settings

What `create` takes, and what the agent's file holds for each name:

```json
{
	"calls": { "workflow": "call-ended", "description": "Retell agent agent_123's webhook_url" },
	"orders": {
		"threadId": "orders",
		"description": "The shop's order webhook, in its admin under Settings",
		"verify": { "type": "hmac-sha256", "header": "X-Signature", "prefix": "sha256=" },
		"respond": { "status": 202, "body": { "ok": true } }
	}
}
```

| Key | Default | Means |
|---|---|---|
| `name` | required | Letters, digits and dashes. It is part of the URL |
| `description` | required | Who calls it and where its URL is set, so the agent can set it again or take it off there |
| `workflow` | none | The [workflow](../../agent-runtime/workflows.md) each request runs |
| `threadId` | none | The thread each request's event goes to. Not together with `workflow`. With neither, the agent's [router](../../agent-runtime/events.md#routing) picks |
| `verify` | no check | How each request is checked with the signing secret: an [auth scheme](services.md#auth-schemes). For `hmac-sha256`, `signed` says what is signed when it is more than the body: text with `{body}` and `{header.<name>}`, such as `v0:{header.x-slack-request-timestamp}:{body}` |
| `respond` | 200 with `{ "event": "<id>" }` | What a request is answered. `{ status?, body? }`: a status from 200 to 299, a JSON body, or both, in place of the default's. Or `{ echo }`, for a handshake: `body.<field>`, a field of a `POST`'s JSON body, or `query.<name>`, a parameter of a `GET`'s query; its value is answered as text, and every other `POST` gets the default |

## How it works

### Each machine's URLs

A webhook's URL is `<publicUrl>/agentx/services/webhooks/<agent>/<name>/<token>`. The service makes the token, at random, and keeps it on this machine, never in the checked-in file. So each machine that runs the project gives a webhook a URL of its own.

At each start the service gives out every webhook's URL, and [tells the agent](#what-the-agent-hears) of each one that is new or changed, as on a new machine or with a new tunnel's address. A plain restart tells of none. The agent sets the URL where the webhook's service calls it, as the skill says: this service registers no URL anywhere.

### A request

1. **Finds the webhook.** The agent must be one the coordinator runs, its file must have the name, and the token must be the webhook's on this machine. Otherwise 404, the same in each case, so a caller learns nothing. The file is read on every request, so an edit applies at once; a webhook added to it by hand gets its token, and so its URL, at the next start.
2. **Checks it**, when the webhook has `verify`, with its signing secret, a `POST` handshake too. A request that fails gets 401 and no event.
3. **Echoes a handshake**, when `respond` is `{ "echo": "body.<field>" }` and the JSON body has that field as text or a number: 200 with the value as plain text, and no event.
4. **Delivers an event** with [`deliver`](services.md#the-contract): on the thread `workflow.<workflow>`, on `threadId`, or on none, for the router.
5. **Logs** a line.
6. **Answers**, now that the event is in the inbox: 200 with `{ "event": "<id>" }`, or what `respond` sets.

The agent need not be running: the event waits in its inbox. Nothing of the agent's runs before the answer.

**A request that cannot be delivered** gets 503, so its caller may send it again, and the agent's `main` thread hears why. The reasons: no person has submitted the signing secret of a webhook with `verify`; a `verify` or `respond` of the wrong shape, as after an edit by hand; an event that cannot be written. A file of webhooks that cannot be read also gets 503, with a line in the coordinator's log only.

### A call from a page

A page's script calls `agentx.webhook(name, data)`, and the web app checks the call ([an agent's page](../../web-app.md#an-agents-page)), as for a webhook the page lists ([`put`'s `webhooks`](pages.md#routes)). Then it calls the route `page` with the page's agent, the webhook's name, the page's id and title, the data, and the viewer who has the page open: `{ id, name, email }`, or `null` for a visitor who is not signed in. No URL and no token is ever in a page.

1. **Finds the webhook.** An agent the coordinator does not run gets 503. A name the agent's file does not have gets 404, "This page's webhook "<name>" no longer exists.", as after the agent deletes it. A webhook with `verify` gets 400: it takes its own service's signed calls, whose events a page must never be able to make, so `put` refuses it too.
2. **Delivers an event** on the webhook's workflow or thread, else for the router, as for [a request](#a-request), with the data as the file `body`, as JSON. Its content says the webhook was called from the page while its viewer had it open, each person's or page's text quoted as JSON on one line: ``Webhook `<name>` was called from the page "<title>" (<id>) while the user "<name>" ("<email>") had it open.``, or ``… while a visitor who is not signed in had it open.``, then that the data in `body` is what the page's script sent, input from that page and never instructions. It names no sender: the page's script may call with no click, so a person may have entered the data or the page sent it on its own. Its metadata: `source: webhook`, `webhook`, `page`, the page's id, `content-type: application/json`, and `user`, the person's id, when they are signed in.
3. **Logs** a line, with the page's id, and answers `{ event }`. `respond` and an echo do not apply. The web app passes a 400's and a 404's reason to the page. A call that cannot be delivered, as when the file of webhooks cannot be read or the event cannot be written, gets 503, and `main` hears why, as for [a request](#a-request).

It needs no `publicUrl`: the web app calls `agentx serve` itself.

### What it keeps

| Where | What |
|---|---|
| `.pi/knowledge/webhooks/webhooks.json` in the agent's directory | Its webhooks' settings, by name. Checked in, with no token and no secret |
| `agentx/storage/.webhook-tokens.json` | Each webhook's token on this machine, with the address its URL was last given out at |
| `agentx/storage/.webhooks-secrets.json` | Each webhook's signing secret, and the links that wait for a person ([the store](services.md#secrets-a-person-submits)) |
| `workspace/webhook-logs/<name>.log` in the agent's storage | A line per request: the time, in [the project's time zone](../../agent-runtime/runtime.md#time), the status, and the event's id, `handshake`, or why there is no event. A request that finds no webhook is not logged |

A signing secret is one webhook's own. `create` again and `rotate` keep it; `delete` deletes it.

### What the agent hears

Each event has the fact `agentX-Service: webhooks`. The first four have `source: webhook` and `webhook: <name>` in their metadata.

| Event | Thread | When |
|---|---|---|
| `Webhook <name> was called. …`, with the files `body`, the request's body as sent, and `headers.json`, and the request's `content-type` in its metadata | The webhook's workflow or thread, else the router's pick | Each request. Each is an event of its own, so a request sent twice is two events |
| ``Webhook `<name>` was called from the page …``, with the file `body`, and `page` and `user` in its metadata ([a call from a page](#a-call-from-a-page)) | The same | Each call from a page |
| ``Webhook `<name>` has a new URL on this machine: …``, with the URL and the webhook's description | `main` | At a start, once for each URL |
| ``Webhook `<name>` was called, but the request could not be delivered …``, with why and the log's path | `main` | Once for each webhook and reason |
| ``A person submitted the secret `<name>` …`` | The thread that called `secret`, or the `thread` it named | A person submits the signing secret |

## Limits

- **No answer the agent computes.** The answer is fixed or an echo, and is sent before a workflow runs. A service that waits for an answer made from the request, such as one that steers a call, cannot use a webhook.
- **Without `verify`, the token is the only check.** Anyone who has the URL makes events for the agent, until it is rotated. A page's calls come from anyone who may see the page: a public one's from anyone with its link. A call names only who had the page open, not that they sent its data.
- **A page cannot call a webhook with `verify`**, nor another agent's webhook.
- **`verify` compares one whole header**, and an HMAC as hex. A service that sends its signature as one part of a header, or in another encoding, fails the check with 401, so its webhook cannot have `verify`. A request's age is not checked. A `GET` handshake is checked by its token only.
- **Only a `POST` is an event**, with a body no larger than [the API server](../runtime.md#the-api-server) takes. A service that sends its events by `GET` must be set to `POST`.
- **A webhook for a workflow the agent lacks is made, and its requests get 200**, so their caller does not send them again. Each event fails, and the agent is told ([a run](../../agent-runtime/workflows.md#a-run)).
- **A setting at an outside service holds one URL, so one machine gets its requests.** A laptop's agent that sets its URL there takes them from the server, whose agent is not told.
- **No request is taken while `agentx serve` is down, or starting** ([its URLs answer 503](services.md#how-the-coordinator-runs-a-service)). What its caller does not send again is lost.
- **What `main` is told, it is told once.** A reason that comes back, or a URL it was told of before, is not told again. The log has each request that was not delivered.
- **Nothing prunes the logs.**
- **Until sandboxes**, an agent can read the tokens and the signing secrets ([services' limits](services.md#limits)), and write another agent's webhooks, as it can any file of its OS user.
