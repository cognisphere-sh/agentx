# Services

The model's way to the coordinator's [services](../../../../coordinator-runtime/README.md#services): sending an event, Telegram, the agent's webhooks, outside APIs, the secrets a person submits. The services extension (`extensions/services/index.ts`) gives every session one tool, `service`, and lists the routes the agent may call in the system prompt ([D125](#d125)). The session holds no credential: the coordinator knows the caller by the agent's token, and the service adds its own ([calling services](../../../README.md#calling-the-coordinators-services)).

## The tool

`service` calls one route of one service:

| Parameter | Meaning |
|---|---|
| `service` | The service, such as `relay`. |
| `route` | The route, such as `send`, or `bot/sendMessage`, with the part a route leaves open filled in. |
| `body` | The route's body, an object; `{}` when left out. |

It calls `callService` as the agent, with the session's thread, the name of the session's folder, so a route can answer that thread and an event the call sends comes from it. The answer is the route's own, as JSON. A call the route refuses fails with the route's reason; one made while `agentx serve` is not running fails and says so.

```json
{ "service": "relay", "route": "send", "body": { "event": { "content": "The report is ready.", "threadId": "main" } } }
```

## The list

In `before_agent_start`, on every run, the extension asks the coordinator for `GET /agent/routes` and writes the section `agentx-services`: a short introduction, then each service as a heading with its routes, each with the summary the service gives it, which says what the body is.

- A route of a service that is off shows `Off:` and why. A call to it answers what to do, such as the secret to ask a person for ([coordinator](../../../../coordinator-runtime/README.md#services)).
- When the coordinator cannot be reached, the section says `The services cannot be listed now:` and why.
- A service that came on since the last run, as one whose secret a person submitted, shows from the next run. Pi sends the model the section only when its text changed ([D73](../README.md#d73)).

The harness prompt and agentx's skills name the tool for what they teach: sending (`4-events`), the secrets service and the project's own services (`6-external-services`), and the `telegram`, `webhooks` and `workflows` skills.

## Other callers

A workflow calls the same routes with `ctx.service` ([functions](../../../functions/README.md)). A script the agent runs calls them too, with `callService(process.cwd(), service, route, body)` from `@cognisphere-sh/agentx`, the package's one value: it reads the agent's token from `storage/coordinator.json`, as every process of the agent can, so it calls with the agent's rights. A fifth argument, `{ thread }`, names the thread it calls from, which a route answers; without it the call comes from no thread, and `main` hears back.

## Decisions

<a id="d125"></a>
### D125. The model calls services through one tool, and reads their routes in its prompt on every run

- **Problem.** The model reaches every service with a call that takes a JSON body, often with quotes and long text. Which routes it has depends on the project and changes while a thread lives: a service is off until a person submits its secret.
- **Decision.** One tool, `service`, takes the service, the route and the body. The routes are a section of the system prompt, `agentx-services`, written from `GET /agent/routes` at the start of every run.
- **Why.** The body is an object of the tool call, with no quoting. The extension knows the session's thread and names it in the call. A section follows what the coordinator serves at each run, and costs nothing when it has not changed. One tool covers a project's own services and routes with an open part, such as `bot/<method>`, with nothing new to register.
- **Rejected.** A tool per route: a route with an open part is not one tool, and the set changes during a session. A command in the model's bash: a JSON body quoted for a shell, or written to a file first, the thread read from a variable of the environment, and the agent running the developer's CLI. The list in a skill: it differs per project and by the hour.
- **Consequence.** The `agentx` command is the developer's alone: no process of an agent runs it. A script of the agent's calls a service with the package's `callService`, or runs as a workflow, with `ctx.service`. A summary is what the model reads of a route, so a service says there what its body is.
