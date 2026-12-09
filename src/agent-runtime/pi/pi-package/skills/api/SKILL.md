---
name: api
description: How to call an outside API that needs a key, which you never see, through the api service, how to ask a person for that key, and how to call the project's web app, its operations and API routes, as the `web` API. Read it before you call an outside API that needs a key or the web app, or set one up, and when a person offers you a key.
metadata:
  version: 4
---

# Outside APIs with a key

The `api` service calls an outside API for you and adds its key, so you never see the key. An open API, which needs no key, you call yourself.

- When the project gives you an API for a service, use it rather than Composio. Ask a person for a key of your own only when Composio has no tool for the task.
- If a person sends you a key in a message, do not use it or keep it: ask for it with a link, as below.

## Your APIs

Route `list` names them, never with a key:

- `listed`: the APIs the project's `agentx.json` gives you, each with its base URL and the paths and methods you may call. The developer sets these up, and their keys.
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

- A name has only letters, digits and dashes, and is not `request`, `list`, `delete` or `web`. Pick one that `agentx.json` does not give you: that API is called first.
- To widen the scope, ask again with the same name. The new key and scope replace the old ones once the person submits.
- When `request` says the project has no `publicUrl`, tell your developer (see `agentx-core-developer`): only they can set it.

## Call it

Call the route named after the API, such as `retell`, with the path below the base URL. The service refuses a path or method outside the API's scope and does not call it.

- The answer is `{ status, body }` as the API gave it. Check `status`: a refusal by the API comes back this way too.
- It fails when the API cannot be reached, does not answer in 60 seconds, or answers with a redirect.
- When a key of `agentx.json` has no value, tell your developer (see `agentx-core-developer`), who sets it in `agentx/.env`.
- In a workflow, the same call is `await ctx.service("api", "<name>", { path, … })` (read the `workflows` skill).

Route `delete` deletes an API of yours, with its key and a request that waits.

## The web app

The `web` API is the project's web app, when `agentx.json` gives it to you: `list` shows it, with the paths and methods you may call. It needs no key, and the app knows which agent, thread and workflow calls.

- Its paths are below the app's `/api`: `ops/<group>/<name>` for one of its operations, any other for one of its API routes.
- **An operation** is a change with the app's own rules, such as completing a task: use it rather than SQL. First call `{"path": "ops"}`, which answers `{ operations }`, those you may call, each with its `name`, `description` and `input`, a JSON Schema of its body. Then call one with its input as `body`, `{}` when it takes none:
   ```json
   {"path": "ops/tracker/complete_task", "body": {"taskId": 42}}
   ```
- A `status` of 422 is the app's refusal, with its reason, and 400 an input its schema refuses: nothing was changed. Fix the input, or tell the person why.
- When the call fails saying the web app does not answer, it is not running: tell your developer (see `agentx-core-developer`), who starts it.
