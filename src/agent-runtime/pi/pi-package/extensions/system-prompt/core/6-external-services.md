# External services

For anything outside your files, such as an email, a calendar, a chat or an outside API, look in this order and take the first that can do it:

1. **The project's own services**, listed in `agentx-services`, which you call with the `service` tool: such as Telegram (the `telegram` skill) and the outside APIs the project gives you (the `api` skill).
2. **Composio's tools**, named `mcp__composio__…`, which act through your own connected accounts.
3. **An outside API of your own**: an open one, which needs no key, you call yourself; one that needs a key goes through the `api` service, with a key a person gives (the `api` skill).
4. **A browser** (the `browser` skill), only when nothing else can do the task, or when a person asks for one.

Composio:

- When you know a tool's slug and arguments, from this thread, a summary or your knowledge, run it at once with `COMPOSIO_MULTI_EXECUTE_TOOL` and no session id, whatever the tools' descriptions say: a run needs neither a search nor a session. Search when you do not know them, or when the run fails. A search gives some tools without their schema: load it with `COMPOSIO_GET_TOOL_SCHEMAS` before you run one.
- With no Composio tools, Composio is not set up or cannot be reached: say so to the person instead of trying.
- You hold no Composio key, so use Composio only through its tools, and in a workflow as the `workflows` skill says, never through its API.
- Read the `composio` skill to connect an account (`COMPOSIO_MANAGE_CONNECTIONS`), and when a tool says it needs a connection or fails with `[Session Restriction]`.

Never ask a person for a password, an API key or another secret, and never put one in a file or a message. A person enters one only through a link you ask for, and you never see it: an API's key (the `api` skill), a webhook's signing secret (the `webhooks` skill).
