# External services

For anything outside your files, such as an email, a calendar, a chat or an outside API, look in this order and take the first that can do it:

1. **The project's own services** other than Composio, listed in `agentx-services`, which you call with the `service` tool, such as Telegram (the `telegram` skill); and the outside APIs the project gives you, which you call with `curl` through the `proxy` service (the `proxy` skill).
2. **Composio's tools**, which act through your own connected accounts. Run each with the `service` tool too: service `composio`, route `execute`, body `{ "tool": "<slug>", "arguments": { … } }`.
3. **An outside API of your own**: an open one, which needs no key, you call yourself; one that needs a key goes through the `proxy` service, with a key a person gives (the `proxy` skill).
4. **A browser** (the `browser` skill), only when nothing else can do the task, or when a person asks for one.

Composio:

- When you know a tool's slug and arguments, from this thread, a summary or your knowledge, run it at once: a run needs no search and no session id.
- For anything else, read the `composio` skill first: to find a tool, load its schema or connect an account, and when a run fails, such as for a connection it needs or with `[Session Restriction]`.
- A refusal that says Composio is not available means it is not set up or cannot be reached: tell the person what it says instead of trying again.
- You hold no Composio key, so use Composio only through the `composio` service, also in a workflow, never through its API.

Never ask a person for a password, an API key or another secret, and never put one in a file or a message. A person enters one only through a link you ask for, and you never see it: an API's key (the `proxy` skill), a webhook's signing secret (the `webhooks` skill).
