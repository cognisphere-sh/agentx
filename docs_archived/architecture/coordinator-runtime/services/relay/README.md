# Relay

A [service](../../README.md#services) of the coordinator: it delivers the events agents send, between agents and to themselves. Code: `src/coordinator-runtime/services/relay/relay.ts`.

It has one route, which only an agent may call ([D114](../../README.md#d114)), and no polling:

| Route | Access | Body | Answers |
|---|---|---|---|
| `POST /services/relay/send` | agent | `{ to?, event: { content, threadId?, key?, metadata?, doNotSteer?, isSilent? }, files?: [path] }` | 200 `{ "id" }` once the event is in the receiver's inbox; 400 with why it is refused. |

The model calls it with its `service` tool; a workflow calls it with `ctx.service("relay", "send", …)`, and the workflow runner with the same call for its failure reports.

The agent's token names the sender ([D60](#d60)). Everything else in the call is the sender's word, and is checked as input from outside.

1. `to` is the agent the event is for, the sender itself when left out. The event is refused when that agent does not exist, or when the sender's `canSendTo` does not allow it ([D62](#d62)). An agent may always send to itself.
2. Each of `files` is a path from the sender's directory, and must be a file inside that directory or its storage ([D117](../../README.md#d117)).
3. The event is delivered as `deliverEvent` delivers, with its files. Only the sender's own fields of the event are kept, and the coordinator sets the facts: `agentX-FromAgent`, the sender; `agentX-FromThread`, the thread the call comes from ([`request.thread`](../../README.md#the-api-server)), which for a workflow is its babysitter thread, or `main` when the call names none the sender has; and `agentX-FromWorkflow` when a workflow sent it ([`request.workflow`](../../README.md#the-api-server)). The receiver answers with an event to that thread, with `to` the sender unless it sent to itself.
4. The event's id is made from the receiver and its key ([D50](../../../agent-runtime/events/README.md#d50)), so a send repeated with its key answers with the same id and adds nothing.

A refusal is the answer to the call, so it is the error of the `service` tool's call or the `ctx.service` that sent.

## Decisions

<a id="d60"></a>
### D60. Every event an agent sends is a call to the relay, which delivers it into the receiver's inbox

- **Decision.** An agent sends every event, to another agent or to itself, with a call to the relay's `send` route. The relay takes the sender from the agent's token, checks the event and the sender's `canSendTo`, delivers it with `agentX-FromAgent` and `agentX-FromThread`, and answers with its id once it is in the inbox.
- **Why.** Sending is one of the calls an agent makes to the coordinator's services, on the one path they all take ([D114](../../README.md#d114)), with no command of its own: the model sends as it calls any service, and the call carries its thread. The send answers at once, with the id or with why it is refused. One place decides who may send to whom, from settings the agent cannot change.
- **Consequence.** Files travel as paths, which the relay reads from the sender's directory.

<a id="d62"></a>
### D62. The sender's entry in `agentx.json` says which agents it may send to

- **Decision.** An agent's `canSendTo` in `agentx.json` lists the agents it may send to; without it, every agent of the project. The coordinator refuses a send to any other. The agent's system prompt lists the same agents, with their descriptions.
- **Why.** The list the agent is shown and the list it is held to are one list. It is outside the agent's directory, which is the only place the agent writes.
- **Consequence.** A receiver cannot turn away an agent that lists it; its developer changes the sender's entry. The relay reads the entry at each send; the prompt's list is the one the coordinator wrote into the agent's storage at its start, since no agent reads `agentx.json`.
