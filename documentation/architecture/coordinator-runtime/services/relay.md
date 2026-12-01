# Relay service

The relay delivers the events agents send: to another agent of the project, or to the sender itself. An agent never writes an inbox, so every event it sends is a call to the relay. What a send means for the two agents is in [the contract](../../contract.md#a-send-from-an-agent).

The code is `src/coordinator-runtime/services/relay/`. The model learns to send from its system prompt, and a workflow sends with `ctx.service("relay", "send", …)`.

## Config

None of its own. Whom an agent may send to is `canSendTo` in the agent's entry in [`agentx.json`](../runtime.md#agentxjson): every other agent when it is left out. The relay reads it at each send, so a change applies at once.

## Routes

| Route | Who | Takes | Answers |
|---|---|---|---|
| `POST /services/relay/send` | an agent | `{ to?, event: { content, threadId?, key?, metadata?, doNotSteer?, isSilent? }, files? }` | 200 `{ "id" }` once the event is in the receiver's inbox; 400 `{ "error": "The event was not sent: …" }` |

## How it works

The agent's token names the sender. Everything else in the call is the sender's word, and is checked.

1. `to` is the agent the event is for; the sender itself when left out. A receiver that is not in the project, or not in the sender's `canSendTo`, is refused. An agent may always send to itself.
2. Each of `files` is a path from the sender's directory, and must be [a file of the agent's own](services.md#a-file-an-agent-names).
3. Only the event's own [fields](../../agent-runtime/events.md) are kept. The relay adds the facts that name the sender: `agentX-FromAgent`, `agentX-FromThread`, the thread the call comes from, and `agentX-FromWorkflow` when a workflow calls.
4. The event is [delivered](../agents.md#delivering-an-event) with its files. A send repeated with its `key` answers with the same id and adds nothing.

A refusal is the answer to the call, so it is the error of the `service` tool's call, or of the `ctx.service` that sent.

## Limits

- A receiver cannot turn a sender away: its developer changes the sender's `canSendTo`.
- An event's id is made from the receiver and the key, not the sender. Two senders that use one key to one receiver send one event: the second adds nothing.
