---
name: web-auth-and-db
title: The web app starts with sign-in, an app launcher and a Settings app, on a database the agents share
description: A new project's web app gets users, sign-in, an Odoo-like launcher and a Settings app where an admin manages users and groups and grants each group apps, on one SQLite file that agents reach through a service; it keeps its files in the agents' bucket, and shows pages agents make, whose forms call the agent's webhooks.
type: feature
priority: medium
status: done
modules: [web-app, cli, contract, coordinator-runtime, coordinator-runtime/services, agent-runtime/pi-package]
created: 2026-12-07
updated: 2026-12-08
---

# The web app starts with sign-in, an app launcher and a Settings app, on a database the agents share

Built on 2026-12-07 and 2026-12-08. The design: [the web app](../../architecture/web-app.md), and the services [`db`](../../architecture/coordinator-runtime/services/db.md), [`pages`](../../architecture/coordinator-runtime/services/pages.md), [`webhooks`](../../architecture/coordinator-runtime/services/webhooks.md#a-call-from-a-page) and [`bucket`](../../architecture/coordinator-runtime/services/bucket.md).

## What was built

[#20](https://github.com/cognisphere-sh/agentx/pull/20), squashed into `ba63958` on `main`. On its branch: `5492262` the feature, `f0747d5` the changelog's links to #20, and `fb4ccf1` and `3bd26f5` the `db` service's fixes from CI.

- **The web app** (`templates/project/web/`):
  - Sign-in with Better Auth, by email and password, with no sign-up. `pnpm create-admin` makes the first admin.
  - An app launcher, and a Settings app with Users, Groups and Pages.
  - The proxy sends a visitor with no session to sign in, unless `publicPaths` in `app.config.ts` matches the page.
  - The theme's tokens are in `theme.css`, light and dark. A person's pick is kept in a cookie, which the server reads.
  - Its own not-found page, in the theme.
- **The database**: SQLite in `agentx/storage/web/.app.db`, through `node:sqlite`. The web app's own tables start with `web_`. An app's tables come from `web/db/migrations/`, which run when the web app starts.
- **The `db` service**: an agent lists its tables and runs one statement per call, on the tables `services.db` in `agentx.json` grants it. SQLite's authorizer enforces the grants. Each call runs in a process of its own, killed at 10 s, and calls wait in one queue.
- **The `pages` service**: an agent makes a page from a template and its own HTML, at `/pages/<id>`, public or for groups. It lists its pages and turns them off and on. The web app shows a page in a sandboxed frame inside its shell.
- **The `webhooks` service** takes a page's call on a private route, and runs without `publicUrl`.
- **The `bucket` service** has private routes for the web app's files, in its folder `web/`. `agentx serve` writes `agentx/storage/web/.api.json` for the web app: its address, the API token and the bucket's public address.
- **The CLI and the coordinator**:
  - `init-agent` refuses an agent named `web`, in any case, and `agentx serve` does not run one.
  - `agentx server restore` refuses while the web app runs.
  - `agentx dev` runs `next dev` on `127.0.0.1`.
- **Skills**: `db` and `pages`, and the `webhooks` skill's "From a page".

## Decisions

- **The web app's storage is `agentx/storage/web/`**, so the backups take it, and no agent is named `web`: [storage](../../architecture/contract.md#storage).
- **Better Auth on SQLite**, one file in that storage: [the database](../../architecture/web-app.md#the-database) and [sign-in](../../architecture/web-app.md#sign-in).
- **Groups grant apps**, as in Odoo, and admins open every app: [access](../../architecture/web-app.md#access).
- **Pages are private unless `publicPaths` lists them**: [a public page](../../architecture/web-app.md#a-public-page).
- **The server decides the theme**, from the cookie `theme`, with no script, so the first frame is in the right one, an agent's page included: [the theme](../../architecture/web-app.md#the-theme-and-the-brand).
- **Only sign-in and sign-out of Better Auth's routes answer over HTTP.** Settings calls the rest on the server: [sign-in](../../architecture/web-app.md#sign-in).
- **Agents reach the database only through the `db` service.** Grants are per table in `agentx.json`: no schema change, and no `web_` table but `web_user` to read. A service that opened the file directly would let an agent read sessions and password hashes: [`db`](../../architecture/coordinator-runtime/services/db.md).
- **One queue for every `db` call and the `pages` service's writes**, with a pause after a slow one, so the web app's writes never fail on the lock: [the web app's database](../../architecture/coordinator-runtime/services/services.md#the-web-apps-database).
- **The web app's files are in the agents' bucket**, through the bucket service's private routes, so the S3 keys stay with the coordinator: [files in the bucket](../../architecture/web-app.md#files-in-the-bucket).
- **An agent's page runs in a sandboxed frame** with a strict CSP, and loads nothing from outside but the bucket's public files. It cannot read the app's cookies or call the app as its viewer. The leaks no CSP stops, WebRTC and DNS lookups, are accepted: the developer chose to keep pages' scripts. They are under [Limits](../../architecture/web-app.md#limits).
- **A page calls a webhook the agent made and listed for it**, through the web app, never by a URL, and never one with `verify`: [an agent's page](../../architecture/web-app.md#an-agents-page) and [a call from a page](../../architecture/coordinator-runtime/services/webhooks.md#a-call-from-a-page).
- **The `webhooks` service runs without `publicUrl`.** A webhook then has no URL, and only the agent's pages call it: [config](../../architecture/coordinator-runtime/services/webhooks.md#config).
- **A page that is off is not found**, by everyone, as if it never was: [`pages`](../../architecture/coordinator-runtime/services/pages.md).

## Changes from the plan

- **Groups, not apps per user.** Step 1 had an admin tick each user's apps. Private agent pages (step 4) needed groups, so groups took over the apps too, and there is one way to grant: a user is in groups.
- **A page calls a webhook.** Step 4 first had a page's script call `agentx.send`, which the `pages` service delivered to a workflow or thread the page named. The developer asked instead for a webhook the agent makes and names, so the routing is the webhook's, and a page calls only the webhooks it lists. For that, the `webhooks` service had to run without `publicUrl`, as in `agentx dev` with no tunnel.
- **The event says who had the page open, not who sent it.** A page's script can call with no click, as the security review showed.
- **A page that is off answers 404**, the same as one that never was. It first showed that it was off; the developer asked for this.
- **The app has its own 404 page**, in the theme. A page turned off first got Next's bare error document, white until its script ran, so `proxy.ts` answers it with the app's 404, served whole.
- **The tables were `auth_` first**, then `web_`, once groups and pages joined them.
- **The theme pick is a cookie**, not browser storage, so the server renders the first frame in the right theme. It ended a white flash in dark mode.
- **From the reviews, not in the plan:**
  - each `db` call runs in its own process, killed at 10 s, so a query that never ends cannot freeze the coordinator;
  - one queue for every `db` call and the `pages` service's writes, so a sign-in waits for an agent's write but never fails on the lock;
  - `restore` refuses while the web app runs;
  - `agentx dev` and `pnpm start` listen on `127.0.0.1` only;
  - only sign-in and sign-out of Better Auth's routes are open;
  - an agent named `Web` is refused too, for macOS.
- **From CI:** the `db` service refuses SQL with no statement, and a value in `params` that is not text, a number or `null`, itself. Node 26.13 refuses the one and binds `true` and `false` as 1 and 0, where 26.0 does neither.

## Migration

- **New projects** get all of it from `init-project`.
- **An existing project**: `upgrade-project` adds `services.db` and `services.pages` to `agentx.json`, with no agents, and of `web/` only `pnpm-workspace.yaml`. Copy the web app's files by hand, from `templates/project/web/` of the installed agentx, then run `pnpm install` and `pnpm create-admin` in `web/`. To run `create-admin` from the root too, copy its script from the template's root `package.json`.
- **On a server**, the web app's database is the server's own, in its `agentx/storage/`: after [deploying the change](../../architecture/cli.md#7-deploy-a-change), run `pnpm create-admin` there too.
- **Rename an agent named `web`**, in any case, before the web app starts: its folders in `agentx/agents/` and `agentx/storage/`, and its entries in `agentx.json`. `agentx/storage/web/` is the web app's now, and `agentx serve` no longer runs the agent.
- **The backups take the API token**, in `agentx/storage/web/.api.json`, which `agentx serve` writes at each start, with or without the web app ([backups](../../architecture/cli.md#backups)). Keep the backups' bucket as private as `agentx/.env`.
- **`agentx dev` with no tunnel runs the `webhooks` service**, which was off there. `create` then makes a webhook with no URL, and a call from outside gets 503 until `publicUrl` is set.
- **`agentx dev` listens on `127.0.0.1` only**: a phone on the same network no longer opens the web app.
- **`agentx server restore` refuses while the web app runs**: stop the project first.

## Verification

- `pnpm test`, 160 tests, on Node 26.0 and on 26.13.1, which CI runs. They cover:
  - the `db` grants, the authorizer's refusals, one statement a call, the 10 s kill and the queue;
  - `pages` put, list, off and on, and its webhooks;
  - the `webhooks` service without `publicUrl`, and its `page` route;
  - the bucket's web routes, `.api.json`, the `web` name and `upgrade-project`.
- **By hand**, on fresh projects under the real `agentx dev`, in headless Chrome: the first admin, sign-in, Settings, apps by group, public and private agent pages, a form through a webhook with no tunnel, and pages turned off and on.
- **Three security reviews**, each with its probes run again after the fixes.
- **Dark mode**, measured frame by frame in 360 cases, with no frame in the wrong theme. Screenshots at 390 and 1280 px, light and dark.
- **Not checked:**
  - a real server under `agentx server`, so neither is `restore` refusing while the web app runs. Sign-in behind Caddy was checked with Caddy's headers sent by hand;
  - that `agentx server stop` stops `next start` promptly: in one local run, `next start` did not exit on SIGTERM;
  - Safari and Firefox: every browser check ran in Chrome.

## Follow-ups

- Permissions per action within an app ([limits](../../architecture/web-app.md#limits)).
- `upgrade-project` does not bring the web app into an existing project ([an upgrade adds](../../architecture/cli.md#design)).
- A private page's 403, and a 404 at a path with a dot, start as Next's bare document, blank in the right theme, until its script runs ([the theme](../../architecture/web-app.md#the-theme-and-the-brand)).
- The web app's storage folder could be `.web`, which no agent name can be, and the checks for `web` would go. The developer chose `web` ([storage](../../architecture/contract.md#storage)).
- One queue serves every agent, so one agent's slow query delays the others ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).
- `webhooks` `create` takes a name over 100 characters, which no page can list, and its answer still says a page can call it ([a call from a page](../../architecture/coordinator-runtime/services/webhooks.md#a-call-from-a-page)).
- Once, right after a build, a page's first call as it loaded was lost. It was not seen again in 7 runs ([an agent's page](../../architecture/web-app.md#an-agents-page)).
- `next dev`, when a coding agent runs it, writes an `AGENTS.md` and a `CLAUDE.md` into `web/`; `agentRules: false` in `next.config.ts` turns it off.

## Original plan

The request: a web app with sign-in, an Odoo-like launcher, and a Settings app where an admin creates users and gives them apps, on a database agents reach through a service; modern and responsive, its theme the developer's. Then, during the build: each app its own shell; the database at `agentx/storage/web/.app.db`; agents granted tables, not the schema; the agents' bucket for the web app's files; public and private pages; pages agents make, for groups; and a page's form calling the agent.

A new project's web app is one page and a health route. This gives it what every project needs first: people who sign in, a home page of apps, and an admin who manages who opens which app. Agents read and write the same data through a service.

### Decisions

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

### Plan

1. **Web template** (`templates/project/web/`): the database and its migrations, Better Auth, `proxy.ts`, sign-in, the launcher, the Settings app (users: create, edit, reset a password, deactivate, pick apps), the theme, the apps list, `create-admin`.
2. **`db` service** (`src/coordinator-runtime/services/db/`): routes for an agent to list its tables and to run a statement; the grants in `agentx.json`; a skill for the model.
3. **Files and public pages** (after 1 and 2): the bucket service's private routes for the web app, `.api.json`, and the web app's helpers to call the coordinator and the bucket; `publicPaths` in the config, read by the proxy.
4. **Groups and agent pages** (after 3): groups in the database and in Settings (Groups; users tick groups; a Pages list where an admin deactivates a page); the `pages` service, its skill and doc; `/pages/<id>` with its templates, the frame and the calls to the agent; the `web_` names.
5. **CLI**: `init-agent` and the coordinator refuse an agent named `web`.
6. **Docs**: a doc for the web app; the service's doc; the CLI, services, Pi package and README updated; a CHANGELOG line.
7. **Checks**: `pnpm run check`, `pnpm test` with a test of the service's grants, and a new project built and used by hand: create the admin, sign in, add a user, give an app, sign in as that user, on a phone's width too.

### Migration

New projects get it from `init-project`. `upgrade-project` adds the `db` and `pages` entries to `agentx.json` and, of `web/`, only `pnpm-workspace.yaml`, so an existing project copies the web app's files by hand.
