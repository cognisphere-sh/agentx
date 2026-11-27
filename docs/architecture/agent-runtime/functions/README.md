# Functions

The agent's router and workflows are functions, written by the agent and its developer. This module calls them, and defines their contract.

```
src/agent-runtime/functions/
  function-call.ts   callFunction: calls a function in a child process, with a time limit
  function-host.ts   the child process: imports the module, calls its default export
  contracts.ts       the types of routers and workflows, which the @cognisphere-sh/agentx package exports
```

## Calling a function

- Each call is a child `node` process in the agent directory, with the agent's environment (`agent-env.ts`, the one Pi gets), in a process group of its own.
- The job goes to the child over the IPC channel, and the result, or the error the function threw, comes back the same way. What the code prints goes to the caller: a workflow's into its log, a router's into a log only when the router fails.
- After the call, or past its time limit, the caller kills the child's process group, so nothing the code started is left behind. A child whose IPC channel closes, because the agent's process ended, exits.

## The contracts

`contracts.ts` holds the types: `Router`, `Workflow`, their contexts, and `Event`. The package's `types`, `src/index.ts`, exports them with the services' ([coordinator](../../coordinator-runtime/README.md#the-projects-own-services)), so the code gets them with `import type { Router } from "@cognisphere-sh/agentx"`. The package exports one value, `callService`, for a script the agent runs by itself ([services extension](../pi/pi-package/services/README.md)); a workflow reaches everything outside it with `ctx.service`.

Routers and workflows are `.ts` files ([D74](#d74)), which Node imports by stripping their types. The project's `agent-x/package.json` has `"type": "module"`, so Node reads them as ES modules without first trying CommonJS, and warning that it did. It makes every `.js` file under `agent-x/` an ES module too: a script with `require` there must be a `.cjs` file. Node does not check the types, and refuses TypeScript that needs compiling: `enum`, `namespace`, and constructor parameter properties. A relative import names the `.ts` file.

## The coordinator's services in a workflow

`ctx.service(service, route, body)` is a workflow's one way to everything outside it ([D123](#d123)). It calls a route of one of the coordinator's services that agents may call, with [`callService`](../README.md#calling-the-coordinators-services), and resolves to the route's answer:

```ts
// Send an event, to this agent or with "to" another: answers { id }.
await ctx.service("relay", "send", { event: { threadId: "main", content: "The invoice is filed." } });
// Run a Composio tool as the agent: answers { data }.
const { data } = await ctx.service("composio", "execute", { tool: "GMAIL_SEND_EMAIL", arguments: { recipient_email: "ana@example.com", subject: "Invoice", body: "Your invoice is filed." } });
// Any other service, such as Telegram or an outside API.
await ctx.service("telegram", "bot/sendMessage", { chat_id: event.metadata.chat, text: "Your invoice is filed." });
```

- The service adds its own credentials, such as the bot's token or the project's Composio key, so the workflow holds none.
- The host says who calls, not the workflow: each call carries the workflow's babysitter thread and its name (`agentx-thread`, `agentx-workflow`). The [relay](../../coordinator-runtime/services/relay/README.md) takes them as the event's sender, so an answer comes to the babysitter thread, and the [Composio service](../../coordinator-runtime/services/composio/README.md) runs a tool in that thread's session.
- A route that refuses, and a call without `agentx serve`, throws; the run then fails, and its babysitter thread hears why ([Workflows](../workflows/README.md#failure-reports)).

Routers get no `ctx.service`: they only pick a thread.

## Known limits

- An import is resolved from the file's real path. The agent's `storage/` links into `agent-x/storage/<agent>/`, so its router and workflows find the project's packages. A `storage` mounted outside `agent-x/` would not.

## Decisions

<a id="d74"></a>
### D74. Routers, workflows and the project's services are TypeScript, which Node runs by stripping the types

- **Problem.** The code a developer and an agent write for agentx needs one language. Pi extensions are already `.ts`, which Pi loads with no build step.
- **Decision.** The router is `event_router.ts`, and a workflow's script must be a `.ts` file. Node, which agentx needs at 24.12 or later, imports them as they are, by stripping their types. The project's `agent-x/package.json` has `"type": "module"`.
- **Why.** One language for everything written for an agent, extensions included, with the contracts as plain types. Nothing is compiled, so the agent can write its router and workflows and use them at once.
- **Rejected.** Both `.ts` and `.mjs`: two kinds of file to look for, document and test, for the same thing.
- **Consequence.** Types are never checked when the code runs, and TypeScript that needs compiling, such as `enum`, is refused. Every `.js` file under `agent-x/` is an ES module too, so a CommonJS script, with `require`, must be named `.cjs`.

<a id="d123"></a>
### D123. A workflow's one way out is `ctx.service`

- **Problem.** Work that needs no judgement belongs in a workflow, and much of it acts outside the script: it sends an event, runs a Composio tool, posts to a chat, calls an API. Each of these needs a credential or a check that the workflow must not hold or skip.
- **Decision.** `WorkflowContext` has the workflow's name and `service(service, route, body)`, and nothing else. Sending is `service("relay", "send", …)` and a Composio tool `service("composio", "execute", …)`, as the model's `service` tool names them. The host adds the workflow's babysitter thread and its name to every call.
- **Why.** One contract for the model and for a workflow: what the model's prompt lists is what a workflow can call, and a service added to a project needs nothing new in the contract. The credential and the checks are the service's, so a workflow acts with the same accounts and limits as the agent's threads. The host, not the script, names the caller, so an answer finds the babysitter thread whatever the script passes.
- **Rejected.** Wrappers for sending and for Composio beside it, `ctx.send` and `ctx.composio`: two more shapes to learn and keep in step with the routes, for calls `ctx.service` already makes. Scripts that call Composio's API themselves: each would need the key, and would copy the policy or skip it.
- **Consequence.** A workflow does nothing outside its own files without `agentx serve`.
