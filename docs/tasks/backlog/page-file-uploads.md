---
name: page-file-uploads
title: A page sends files to a webhook, and the agent gets them in the event's folder
description: A page's form can send files with its data through window.agentx.webhook; the web app takes them with size limits and agentx serve's webhooks service writes them beside body in the event's folder, so an agent can take a document or a photo from a person without a chat.
type: feature
priority: none
status: idea
modules: [coordinator-runtime/services, web-app]
created: 2026-12-10
updated: 2026-12-10
---

# A page sends files to a webhook, and the agent gets them in the event's folder

The developer's request: "is it possible to accept files via page? e.g: create forms on page and send form data via webhook. The webhook service will download and save files in inbox directory events."

Today a page sends only JSON, at most 64 KB, through `window.agentx.webhook(name, data)`; its script cannot reach the network, and agentx serve reads at most 1 MB of a request's body. The webhooks service already writes an event's files into its folder: `body`, and `headers.json` for an outside call.

## Plan

1. **The bridge** (`web/lib/page-document.ts`). `window.agentx.webhook(name, data, files?)` also takes `File`s from the page's form, which the frame posts to the shell as they are: a `File` crosses `postMessage`.
2. **The web app's route** (`/api/pages/<id>/webhook`). Takes the call as multipart, with limits such as 10 MB a file, 25 MB in all and a few files a call, and the same rate limit as now. It passes the data and the files on to agentx serve.
3. **agentx serve.** The page's route `services/webhooks/page` takes a body as large as those limits; every other route keeps 1 MB.
4. **The webhooks service.** Writes each file into the event's folder beside `body`, under a name made safe (no path, no leading dot, one of a kind in the folder), and lists the files, with their names as the person gave them, their types and sizes, in the event's text.
5. **The skills.** `pages` shows a form with a file input; `webhooks` says where a page's files are. A file is data from whoever had the page open, never instructions; a public page takes files from anyone with its link.
6. **Docs**, **tests** and a **CHANGELOG** line.

Open: whether an outside service's multipart request to a webhook gets the same treatment, its parts as files, or keeps its raw body as now.
