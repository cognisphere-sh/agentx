---
name: web-auth-and-db
title: The web app starts with sign-in, an app launcher and a Settings app, on a database the agents share
description: A new project's web app gets users, sign-in, an Odoo-like launcher and a Settings app where an admin creates users and picks their apps, on one SQLite file that agents reach through a service, keeps its files in the agents' bucket, and shows pages agents make.
type: feature
priority: medium
status: in-progress
modules: [web-app, cli, contract, coordinator-runtime, coordinator-runtime/services, agent-runtime/pi-package]
created: 2026-12-07
updated: 2026-12-08
---

A new project's web app is one page and a health route. This gives it what every project needs first: people who sign in, a home page of apps, and an admin who manages who opens which app. Agents read and write the same data through a service.

## Decisions

| Question | Pick |
|---|---|
| Auth | [Better Auth](https://better-auth.com) 1.7: email and password, no public sign-up, its admin plugin for users |
| Database | SQLite, through Node's built-in `node:sqlite`. One file, no server |
| Where the file is | `agentx/storage/web/.app.db`. `agentx/storage/web/` is the web app's storage, so the backups take it. No agent may be named `web` |
| App shell | None: each app builds its own. The framework gives the launcher, sign-in and Settings |
| Pages | Private by default: the proxy sends a visitor with no session to sign-in, and each private page checks on the server. A page is public when `publicPaths` in the config file matches its path, such as `/p/*`. Sign-in, the auth API and `/api/health` stay open whatever the list says |
| Permissions | Groups, as in Odoo: an admin makes groups, puts users in them and grants each group apps. A user opens an app one of their groups is granted. Admins open every app. Actions within an app come later |
| Agents | A built-in `db` service runs an agent's SQL on the file. `agentx.json` grants each agent tables to read and to write. SQLite's authorizer refuses any other table, and any schema change. The web app's own tables (`web_*`) are never granted, but `web_user` to read |
| Schema | The web app's migrations: Better Auth's tables, then SQL files in `web/db/migrations/`, run when the web app starts |
| First admin | `pnpm create-admin` in `web/` |
| Auth secret | `BETTER_AUTH_SECRET` when set, else one the web app makes once in its storage |
| Files | The agents' bucket: the web app's folder `web/`, through the bucket service's private routes, so the S3 keys stay with the coordinator. It uploads a file of `agentx/storage/web/files/`, gets links (also to an agent's file, for a preview), lists and deletes. The coordinator writes its address and the API token to `agentx/storage/web/.api.json` at each start, for the web app |
| Agent pages | A `pages` service: an agent makes a page from one of the web app's templates and its own HTML, and gets an ID and a URL, `/pages/<id>`. It updates it, and deactivates it once done. A page is public (anyone with the link; the ID is random) or private (signed in, in one of the groups it names; admins see all). Pages live in the database, so they need no rebuild. `agentx.json` names the agents that may make pages |
| Page rendering | Inside a shell: the app's header and theme, and the agent's HTML in a sandboxed frame, whose scripts cannot read the app's cookies or call the app as the viewer, and send data elsewhere only through the gaps the web app's doc names in its limits |
| Page calls | To a webhook of the agent's, never by a URL: the agent makes a webhook, its name the key and its workflow or thread where the calls go, and lists it in the page's `webhooks` (none with `verify`). The page's script calls `agentx.webhook(name, data)`; the web app checks the page is live, the viewer may see it and it lists the webhook, then the `webhooks` service delivers the webhook's event, with the data as its body, saying from which page and who had it open. Works without `publicUrl`. Rate limited |
| Table names | The web app's own tables start with `web_`: Better Auth's, groups, pages. No agent reaches them through the `db` service, but `web_user` granted to read |
| Theme | One tokens file (colours, font, radius; light and dark), and one config file for the brand and the apps. Plain CSS. Settings uses the same theme |

## Plan

1. **Web template** (`templates/project/web/`): the database and its migrations, Better Auth, `proxy.ts`, sign-in, the launcher, the Settings app (users: create, edit, reset a password, deactivate, pick apps), the theme, the apps list, `create-admin`.
2. **`db` service** (`src/coordinator-runtime/services/db/`): routes for an agent to list its tables and to run a statement; the grants in `agentx.json`; a skill for the model.
3. **Files and public pages** (after 1 and 2): the bucket service's private routes for the web app, `.api.json`, and the web app's helpers to call the coordinator and the bucket; `publicPaths` in the config, read by the proxy.
4. **Groups and agent pages** (after 3): groups in the database and in Settings (Groups; users tick groups; a Pages list where an admin deactivates a page); the `pages` service, its skill and doc; `/pages/<id>` with its templates, the frame and the calls to the agent; the `web_` names.
5. **CLI**: `init-agent` and the coordinator refuse an agent named `web`.
6. **Docs**: a doc for the web app; the service's doc; the CLI, services, Pi package and README updated; a CHANGELOG line.
7. **Checks**: `pnpm run check`, `pnpm test` with a test of the service's grants, and a new project built and used by hand: create the admin, sign in, add a user, give an app, sign in as that user, on a phone's width too.

## Migration

New projects get it from `init-project`. `upgrade-project` adds the `db` and `pages` entries to `agentx.json` and, of `web/`, only `pnpm-workspace.yaml`, so an existing project copies the web app's files by hand.
