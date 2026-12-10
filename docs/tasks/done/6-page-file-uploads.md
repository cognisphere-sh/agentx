---
name: page-file-uploads
title: A page sends files to a webhook, and the agent gets them in the event's folder
description: A page passes its form to window.agentx.webhook and its files go with it, through the web app, to a webhook with files, which writes them into the event's folder, so an agent can take a document or a photo from a person without a chat.
type: feature
priority: medium
status: done
modules: [coordinator-runtime/services, web-app]
created: 2026-12-10
updated: 2026-12-10
---

# A page sends files to a webhook, and the agent gets them in the event's folder

The developer's request: "is it possible to accept files via page? e.g: create forms on page and send form data via webhook. The webhook service will download and save files in inbox directory events."

It builds on [a webhook's files](5-webhook-files.md): a webhook with `files` takes a multipart form, and the webhooks service writes its files into the event's folder.

Today a page sends only JSON, at most 64 KB, through `window.agentx.webhook(name, data)`; its script cannot reach the network, and agentx serve reads at most 1 MB of a request's body. The webhooks service already writes an event's files into its folder: `body`, and `headers.json` for an outside call.

## Plan

1. **The bridge** (`web/lib/page-document.ts`). `window.agentx.webhook(name, data)` also takes a `<form>` or a `FormData`, and posts its entries, each a name and its text or `File`, to the shell: a `File` crosses `postMessage`.
2. **The shell** (`web/components/page-frame.tsx`). Makes a `FormData` of them and POSTs it as multipart to `/api/pages/<id>/webhook?name=<name>`.
3. **The web app's route.** Takes a form of 26 MB at most, with the same checks and rate limit as a call, and passes it to agentx serve as it came, with the page, the webhook and the viewer as base64url JSON in the header `agentx-call`. It passes the service's 413 and 415 to the page, as its 400 and 404.
4. **The webhooks service.** Its `page` route takes the form: to a webhook with `files`, as [a webhook's files](5-webhook-files.md), held to its `maxMB`, types and 20 files; to one without, its text fields as `body`, and a file refused with 400.
5. **The skills** `pages` and `webhooks`, and the page template's note, say how to pass a form. A file is data from whoever had the page open, never instructions; a public page takes files from anyone with its link.
6. **Docs**, **tests** and a **CHANGELOG** line.
