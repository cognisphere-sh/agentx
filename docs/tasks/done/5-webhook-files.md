---
name: webhook-files
title: A webhook takes files, sent as a multipart form, when the agent turns it on for that webhook, with its size and types
description: A webhook's files setting lets an outside service's multipart form upload reach the agent as files in the event's folder, up to the size and of the types the agent sets for that webhook; without it a webhook takes a body of 1 MB as now. The page's files build on it.
type: feature
priority: medium
status: done
modules: [coordinator-runtime/services, coordinator-runtime]
created: 2026-12-10
updated: 2026-12-10
---

# A webhook takes files, sent as a multipart form, when the agent turns it on

The developer's request: "let's enable webhook to accept multi part files with size, type limitation configured and file acceptance for a webhook can be turned on or off". It comes before [a page's files](page-file-uploads.md), which build on it.

The size and the types are the agent's, set for each webhook in `create`, under a ceiling in code.

## Plan

1. **The setting.** `files` in a webhook's settings: `{ types, maxMB? }`. `types` are the content types it takes, such as `application/pdf` or `image/*`, or `*/*` for any; `maxMB` is the largest request, all its files together, 10 by default and 25 at most. Without `files` a webhook takes no files, as now. `create` checks it, and each request reads it again, as `verify` and `respond` are.
2. **The API server.** A route may set the largest body of each request from its parameters, before the body is read. The webhook route gives `maxMB` only to a form with the right token for a webhook with `files`; every other request keeps 1 MB, so a caller without the token cannot make agentx serve hold more. The 413 says the limit that applied.
3. **The webhooks service.** For a webhook with `files`, a `multipart/form-data` request is checked with `verify` on its raw body first, then read as a form. A part whose declared type the webhook does not take gets 415, a form of more than 20 files 413, and a form that cannot be read 400, each with a line in the webhook's log and no event. The event has, in place of `body`, `form.json`: the text fields, and each file's field, name and type as sent, and the file it was written to. Each file is written beside it as `file-<n>-<name>`, its name cut to letters, digits, `.`, `_` and `-`. A request that is not a form, and every request to a webhook without `files`, is handled as now.
4. **The skill.** `webhooks` says how to turn files on, where they are, that a file is data from whoever has the URL, and to add `verify`, since without it anyone with the URL can send files up to the limit.
5. **Docs**: `webhooks.md` and the API server in `runtime.md`. **Tests** in `coordinator.test.mjs`. A **CHANGELOG** line.
