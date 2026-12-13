---
name: proxy
description: How to call an outside API that needs a key, which you never see, through the proxy service, how to ask a person for that key, and how to call the project's web app, its operations and API routes, as the `web` API. Read it before you call an outside API that needs a key or the web app, or set one up, and when a person offers you a key.
metadata:
  version: 1
---

# Outside APIs with a key

The `proxy` service passes your calls to an outside API and adds its key, so you never see the key. An open API, which needs no key, you call yourself.

- When the project gives you an API for a service, use it rather than Composio. Ask a person for a key of your own only when Composio has no tool for the task.
- If a person sends you a key in a message, do not use it or keep it: ask for it with a link, as below.

## Your APIs

Route `list`, with the `service` tool, names them, never with a key:

- `listed`: the APIs the project gives you, each with its base URL and the paths and methods you may call. The developer sets these up, and their keys.
- `own`: the APIs you asked a person for, each with its description, its scope and whether the key is `submitted` or `waits for a person`.

## Ask for a key

1. Read the API's docs for its base URL, the paths and methods the task needs, and how it takes the key.
2. Call route `request`. Ask for the narrowest scope the task needs: the person sees all of it. For example:
   ```json
   {"name": "retell", "description": "Retell's API key: in the Retell dashboard, Settings, API Keys", "baseUrl": "https://api.retellai.com", "paths": ["update-agent/*"], "methods": ["PATCH"], "auth": {"type": "bearer"}}
   ```
   `auth` is `bearer` for `Authorization: Bearer <key>`, `header` with the header's name for a key in a header of its own, such as `X-Api-Key`, or `hmac-sha256`, with the header's name and an optional `prefix`, for an API that wants an HMAC-SHA256 of each request's body, as hex, in a header.
3. Give the person the `url` it answers with, on their channel. The link works once, for a day.
4. An event on the thread you asked from tells you when they submit the key. Then call the API.

- A name has only letters, digits and dashes, and is not `web`. Pick one that `listed` does not have: the project's API is called first.
- To widen the scope, ask again with the same name. The new key and scope replace the old ones once the person submits.

Route `delete` deletes an API of yours, with its key and a request that waits.

## Call it

Call the API with `curl`, at `$AGENTX_PROXY/<name>/<path>` in place of its base URL, with your token in place of its key. Send anything the API takes: any method in your scope, headers, a JSON body, a form with files, and save its answer to a file:

```sh
curl -sS "$AGENTX_PROXY/retell/update-agent/ag_1" -X PATCH \
  -H "Authorization: Bearer $AGENTX_TOKEN" -H "agentx-thread: $AGENTX_THREAD" \
  -H "Content-Type: application/json" -d '{"voice_id": "v_2"}'
curl -sS "$AGENTX_PROXY/openai/images/edits" -H "Authorization: Bearer $AGENTX_TOKEN" \
  -F model=gpt-image-1 -F 'image[]=@storage/workspace/a.png' -F 'image[]=@storage/workspace/b.png' -F prompt="…" -o storage/workspace/edit.json
```

- The answer is the API's own, its status and headers too: add `-w '%{http_code}'` or `-i` to see the status, and check it.
- A refusal of the proxy's is a 400, with `{ "error" }` that says why: a path or method outside your scope, or an API whose key is not set. Then the API was not called. A 404 says you have no API of that name.
- A 502 says the API could not be reached, or was silent for 5 minutes.
- A redirect comes back as it is: follow it yourself only to an address that needs no key, such as a file's download link.
- `$AGENTX_TOKEN` is your token for the coordinator: send it only to `$AGENTX_PROXY`, and never print it.
- When an API the project gives you has no key, tell your developer (see `agentx-core-developer`), who sets it.
- In a workflow, the same call is `await ctx.proxy("<name>", "<path>", { method, headers, body })`, which answers as `fetch` does (read the `workflows` skill).

## The web app

The `web` API is the project's web app, when the project gives it to you: `list` shows it, with the paths and methods you may call. It needs no key, and the app knows which agent calls, and the thread of your `agentx-thread` header.

- Its paths are below the app's `/api`: `ops/<group>/<name>` for one of its operations, any other for one of its API routes.
- **An operation** is a change with the app's own rules, such as completing a task: use it rather than SQL. First `GET` the path `ops`, which answers `{ operations }`, each with its `name`, `description` and `input`, a JSON Schema of its body; your scope says which you may run. Then `POST` one with its input as a JSON body, `{}` when it takes none:
   ```sh
   curl -sS "$AGENTX_PROXY/web/ops/tracker/complete_task" -H "Authorization: Bearer $AGENTX_TOKEN" \
     -H "agentx-thread: $AGENTX_THREAD" -H "Content-Type: application/json" -d '{"taskId": 42}'
   ```
- A status of 422 is the app's refusal, with its reason, and 400 an input its schema refuses: nothing was changed. Fix the input, or tell the person why.
- When the call fails saying the web app does not answer, it is not running: tell your developer (see `agentx-core-developer`), who starts it.
