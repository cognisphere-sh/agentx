---
name: api
description: How to call an outside API that needs a key, which you never see, through the api service, and how to ask a person for that key. Read it before you call an outside API that needs a key, or set one up, and when a person offers you a key.
metadata:
  version: 2
---

# Outside APIs with a key

The `api` service calls an outside API for you and adds its key, so you never see the key. An open API, which needs no key, you call yourself.

- When the project gives you an API for a service, use it rather than Composio. Ask a person for a key of your own only when Composio has no tool for the task.
- If a person sends you a key in a message, do not use it or keep it: ask for it with a link, as below.

## Your APIs

Route `list` names them, never with a key:

- `listed`: the APIs the project's `agentx.json` gives you under `services.api`, each with its base URL and the paths and methods you may call. The developer sets these up, and their keys.
- `own`: the APIs you asked a person for, each with its scope and whether the key is `submitted` or `waits for a person`.

## Ask for a key

1. Read the API's docs for its base URL, the paths and methods the task needs, and how it takes the key.
2. Call route `request`. Ask for the narrowest scope the task needs: the person sees all of it. For example:
   ```json
   {"name": "retell", "description": "Retell's API key: in the Retell dashboard, Settings, API Keys", "baseUrl": "https://api.retellai.com", "paths": ["update-agent/*"], "methods": ["PATCH"], "auth": {"type": "bearer"}}
   ```
   `auth` is `bearer` for `Authorization: Bearer <key>`, `header` with the header's name for a key in a header of its own, such as `X-Api-Key`, or `hmac-sha256`, with the header's name and an optional `prefix`, for an API that wants an HMAC-SHA256 of each request's body, as hex, in a header.
3. Give the person the `url` it answers with, on their channel. The link works once, for a day.
4. An event on the thread you asked from tells you when they submit the key. Then call the API.

- A name has only letters, digits and dashes, and is not `request`, `list` or `delete`. Pick one that `agentx.json` does not give you: that API is called first.
- To widen the scope, ask again with the same name. The new key and scope replace the old ones once the person submits.
- When `request` says the project has no `publicUrl`, tell your developer (see `agentx-core-developer`): only they can set it.

## Call it

Call the route named after the API, such as `retell`, with the path below the base URL. The service refuses a path or method outside the API's scope and does not call it.

- The answer is `{ status, body }` as the API gave it. Check `status`: a refusal by the API comes back this way too.
- It fails when the API cannot be reached, does not answer in 60 seconds, or answers with a redirect.
- When a key of `agentx.json` has no value, tell your developer (see `agentx-core-developer`), who sets it in `agentx/.env`.
- In a workflow, the same call is `await ctx.service("api", "<name>", { path, … })` (read the `workflows` skill).

Route `delete` deletes an API of yours, with its key and a request that waits.
