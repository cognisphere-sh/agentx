---
name: web-app-access
title: Agents work with the web app at the level agentx.json gives each one, from reading the whole database to the app's named operations and API routes
description: An agent reads and writes the web app's data today only by table-granted SQL, one statement a call, so an app with rules and multi-step changes builds its own token-checked API and a hard-coded address; this gives every project, per agent, a full read, SQL writes that are whole and checked, and the app's named operations and API routes through the api service.
type: feature
priority: medium
status: done
modules: [coordinator-runtime/services, coordinator-runtime, web-app, cli, agent-runtime/pi-package]
created: 2026-12-08
updated: 2026-12-10
---

# Agents work with the web app at the level agentx.json gives each one, from reading the whole database to the app's named operations and API routes

Built on 2026-12-08 and 2026-12-09. The design: the [`db` service](../../architecture/coordinator-runtime/services/db.md#config) and [its checks](../../architecture/coordinator-runtime/services/db.md#a-check), [the web API](../../architecture/coordinator-runtime/services/api.md#the-web-api), and the web app's [operations](../../architecture/web-app.md#operations), [API routes for agents](../../architecture/web-app.md#an-api-route-for-agents) and [calls from agents](../../architecture/web-app.md#calls-from-agents).

## What was built

[#26](https://github.com/cognisphere-sh/agentx/pull/26), squashed into `bc57cd1` on `main`. On its branch: `fa913e7` the feature, `3a2db58` the changelog links to #26.

- **The `db` service** (`src/coordinator-runtime/services/db/`):
  - `"read": "*"` reads every table but the private ones, found again at each call.
  - `update`, `{ "<table>": ["<column>", ...] }`, lets an agent update those columns only. On Postgres it is the role's `UPDATE (columns)`.
  - `query` takes `statements`, up to 20, run in order as one transaction under the call's 10 s and caps, and `expect` on a statement: `{ changes }`, `{ rows }` or `{ minRows }`.
  - One rule for the private tables, in `grants.ts`.
- **The `web` API** of the `api` service (`src/coordinator-runtime/services/api/`): a reserved name, whose entry is `{}`. It calls `http://127.0.0.1:<ports.web>/api` with the web app's secret and who calls, keeps of `GET ops` the operations its `paths` grant, and answers 502 when the web app is not running.
- **The coordinator**:
  - reads `ports.web`: the ports' reader moved from `src/cli/deploy/` to `src/coordinator-runtime/project/ports.ts`;
  - gives a service `webUrl`, and agentx's own services `webSecret`;
  - makes the secret at each start and writes it to `.api.json`, which it now writes always, without `token` when there is none (`web-app-api.ts`).
- **The web app** (`templates/project/web/`):
  - `proxy.ts` lets an agent's call through below `/api/`;
  - `lib/agent-call.ts`: `agentCaller(request)`, the agent that calls, or `null`;
  - `operations.ts`: the list, empty, with the `Operation` and `Schema` types and `OperationError`;
  - `app/api/ops/`: `GET /api/ops` lists the operations, and `POST /api/ops/<group>/<name>` checks the input and runs one, answering 400 for a bad input and 422 for a refusal or a failed check;
  - `lib/db.ts`: `transaction()` answers each statement's rows or changes, takes `expect`, and throws `CheckFailed`;
  - `lib/coordinator.ts`: `apiFile()`, which `agentCaller` reads, and a file without `token` fails as a missing one does.
- **Template config**: `"api": { "web": {} }` in `templates/project/agentx/agentx.json`.
- **Agent names**: a lookup by an agent's name takes its own key only: `ownValue`, moved to `config-values.ts`, for the secret store, webhooks and Composio sessions as for the services' blocks; a `Map` in `api.ts`; `Object.hasOwn` in `init-agent`.
- **Skills**: `api` and `db`, both at version 4.

## Decisions

- **`"*"` is a flag on `read`, never on `write`**: every table but the private ones, at each call; no view, no virtual table on SQLite, and no other schema's on Postgres: [config](../../architecture/coordinator-runtime/services/db.md#config).
- **One rule for the private tables**, checked on the grant, by SQLite's authorizer, and before a Postgres grant: [the private tables](../../architecture/coordinator-runtime/services/db.md#the-private-tables).
- **Column grants, no row grants.** SQLite's authorizer cannot see rows, so Postgres's row security is not used either, and both behave alike: [limits](../../architecture/coordinator-runtime/services/db.md#limits).
- **A check and its write stay one step** as a conditional write with its `expect`, in one call: [a check](../../architecture/coordinator-runtime/services/db.md#a-check).
- **On SQLite, `statements`, or a statement with a check, take the write lock first** (`BEGIN IMMEDIATE`), but for an agent whose grant writes nothing, which reads one snapshot after a plain `BEGIN`: [on SQLite](../../architecture/coordinator-runtime/services/db.md#on-sqlite).
- **On Postgres, every statement's first word is checked before any is sent**, and before each statement after the first the timeout is set again to what is left of the 10 s: [on Postgres](../../architecture/coordinator-runtime/services/db.md#on-postgres).
- **An operation is an API route of the web app**, its code in `web/lib/`, so the people's pages and the agents run the same rules: [operations](../../architecture/web-app.md#operations).
- **An operation's writes are one `db.transaction()`**, the list of statements of [#24](2-postgres.md), with no `await` inside. It now answers each statement's result and takes a check on a statement, so a check and its write stay one step in the web app as for an agent: [the database](../../architecture/web-app.md#the-database).
- **No new service.** The web app is the `api` service's reserved `web` API, at `ports.web`, which the coordinator reads. The service checks the grants, and the web app does not check them again: [the web API](../../architecture/coordinator-runtime/services/api.md#the-web-api).
- **A secret of its own, new at each start**, not the API token: only the coordinator and the web app hold it: [the web API](../../architecture/coordinator-runtime/services/api.md#the-web-api) and [the API server](../../architecture/coordinator-runtime/runtime.md#the-api-server).
- **Only the agent's name is proved.** The thread and the workflow are its word, so a route trusts `agent` alone: [an API route for agents](../../architecture/web-app.md#an-api-route-for-agents).
- **Only `/api/` takes an agent's call**, and each route checks the caller itself: the secret opens no page, and `/api/auth`, `/api/pages` and `/api/health` never read it: [calls from agents](../../architecture/web-app.md#calls-from-agents).
- **A lookup by an agent's name takes its own key only**, as an agent may be named `constructor`: [an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks).

## Changes from the plan

- **The config's layout.** The plan put each agent's grants under the service, `services.db.agents.<agent>` and `services.api.web.agents.<agent>`, and gave the template `"web": { "agents": {} }`. [#25](3-agent-service-blocks.md) merged first and moved them to the agent's own block. So they are `agents.<agent>.services.db` and `agents.<agent>.services.api.web`, and `services.api.web` is `{}`.
- **Who is calling.** The plan took the agent's name, its thread and its workflow from its token. The token proves only the agent: the thread and the workflow are what its call names, as in any [call to the coordinator](../../architecture/contract.md#a-call-to-the-coordinator). So they are the agent's word.
- **`webSecret` in a service's context**, beside `webUrl`, as the `api` service sends the secret. Only agentx's own services get it.
- **A wrong `ports` stops `agentx serve --port` too**, as the coordinator now reads `ports.web`.
- **`lib/coordinator.ts` changed too**, and joins the files to copy: `.api.json` may have no `token` now, and `agentCaller` reads the secret through it.
- **`"*"` on SQLite reads real tables only.** The plan had every table of the file. `"*"` first took them from `sqlite_schema`, which does not tell a virtual table from a real one, so it reached the shadow tables that hold an FTS5 index's data; it takes them from `pragma_table_list` now. It reads no view either: SQLite asks for a view's columns as well as its tables', and `"*"` names tables only.
- **On SQLite, an agent whose grant writes nothing opens a plain `BEGIN`.** The plan ran `statements` between `BEGIN IMMEDIATE` and `COMMIT` for every agent. With it, a read-only agent's `statements` held the write lock, and the web app's writes, and its whole process, waited for them.
- **On Postgres, the server holds the whole call to 10 s.** The plan had `statement_timeout` hold each statement alone, and the coordinator end the call. A statement may lift the timeout for the rest of the transaction, so before each statement after the first the service sets it again to what is left of the 10 s.
- **The web app's code is checked by hand only.** The plan had tests of an operation run, refused and undone, and of a route refused without the secret: `proxy.ts`, `agentCaller`, `app/api/ops/` and `db.transaction()` have none. The tests' stand-in for the web app checks the `api` service's side only.
- **Not in the plan, from the build, its reviews and the attacks:**
  - on Postgres, every statement's first word is checked before any is sent, as a `COMMIT` among them would commit those before it;
  - the `web` API refuses a path with an encoded `/` or `\`: the web app decodes a segment, so `ops/tracker/..%2fbilling` would pass an `ops/tracker/*` grant;
  - the operations' route finds an operation by its own key only, so a name such as `constructor` finds nothing;
  - `CheckFailed` is known by its name: Next loads `lib/db.ts` more than once, and the database, kept on `globalThis`, throws the class of the copy that opened it, so `instanceof` failed in the route, and a failed check answered 500;
  - an agent named after a key every object has, such as `constructor`: `init-agent` made its folder but did not list it in `agentx.json`; the `api` service's `list` showed it every API; and its deleting an API or a webhook named, say, `keys` broke `agentx serve`. The bug shipped in 0.1.6, so it has a Fixed line in the changelog;
  - on Postgres, an agent whose name has a capital letter, such as `valueOf`, failed every query: the large-object check cast `current_user` to `regrole`, which folds it to lower case. The bug came with [#24](2-postgres.md), not released then, so it has no changelog line;
  - a table in both `write` and `update` leaves the service off;
  - new lines in the limits of `db` and `api`, which Follow-ups lists.

## Migration

- **New projects** get all of it from `init-project`.
- **A project from before 0.1.7** takes the steps of [#24](2-postgres.md) and [#25](3-agent-service-blocks.md) first: this task's config is in #25's layout.
- **An API of the project's own named `web`**, with a `baseUrl` or an `auth`, leaves the `api` service off. Rename it, in `services.api`, in its agents' blocks and in their calls. Do it before `upgrade-project`, which adds `"web": {}` only when `services.api` has no `web`.
- **`upgrade-project`** adds `"web": {}` under `services.api`, and copies nothing of `web/`. Copy from agentx's template `web/` its `proxy.ts`, `operations.ts`, `lib/agent-call.ts`, `lib/coordinator.ts`, `lib/db.ts` and `app/api/ops/`. Copy `lib/coordinator.ts` even when no agent calls the web app: with no API token, `agentx serve` now writes `.api.json` without `token`, where it removed the file, and the old `lib/coordinator.ts` takes the file for a token and calls with `Bearer undefined`.
- **The project's own `db.transaction()` calls** work as before: `expect` is optional, and the answer, which was nothing, is each statement's result now.
- **To let an agent call the web app**, give it `agents.<agent>.services.api.web`, with `paths` such as `["ops", "ops/tracker/*"]`. A project that reaches its web app through an API of its own may move to `web`: its route checks the caller with `agentCaller` instead of the API token, or becomes an operation; then its API leaves `agentx.json`, and its entry leaves `proxy.ts`.
- **The `db` grants** need nothing: a list of names works as before.
- **A wrong `ports`** in `agentx.json` now stops `agentx serve` with `--port` too.

## Verification

- `pnpm run check` and `pnpm test` on Node 26.0.0 and 26.13.1: 173 of 173 with Postgres 15, and 168 with the 5 Postgres tests skipped without it. The Postgres tests pass on Supabase's image too, 6 of 6. Three tests are new, and others grew. They cover:
  - `"*"`: every table but the private ones, one made since, no view, no virtual table, and on Postgres no other schema's;
  - the wrong grants: `"*"` in a list or in `write`, and a table both written and updated by column;
  - column grants; several statements undone whole by an error, a refusal or a failed check; the caps and the 10 s over a whole call; no write lock for an agent that writes nothing;
  - on Postgres, an agent named `valueOf`, and a statement that lifts the timeout for no other;
  - the `web` API, against a stand-in for the web app on `node:http`: its grants, its secret and who calls, which no other API gets; `GET ops` kept to the operations its `paths` grant; no path out of `/api` or with an encoded `/` or `\`; its entry with any key; a web app that is not running; and an agent named `constructor`;
  - `.api.json` with the secret, and without a token; a wrong `ports` with `--port`; `upgrade-project` adding `web`.
- **By hand**, on a fresh project from the built CLI under `agentx dev`, on SQLite, Homebrew's Postgres and Supabase's: agents called an operation and a route through the `web` API, at each grant level the plan lists.
- **Two rounds of attacks** on the new paths: the secret from outside, paths that leave `/api`, forged caller headers, private tables through `"*"`, ungranted columns, partial commits, large objects, functions that run with their owner's rights, and agent names such as `constructor` and `valueOf`. Each finding is fixed, or is a limit under Follow-ups; each new test fails with its fix reverted.
- **Not checked:** a real server under `agentx server`; and, by a test, the web app's own code, as above.

## Follow-ups

- `GET ops` keeps operations by `paths` only: an agent whose `methods` leave out `POST` sees operations it cannot call ([the web API](../../architecture/coordinator-runtime/services/api.md#the-web-api)).
- An agent that reads `.api.json` itself has the web app's secret, until sandboxes; and while the web app is stopped, another process on its port gets it ([`api` limits](../../architecture/coordinator-runtime/services/api.md#limits)).
- On SQLite, the `statements`, or a statement with a check, of an agent that may write hold the write lock from the start, even when they only read ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).
- A column grant does not hold against SQLite's `REPLACE` on a conflict, or a Postgres `BEFORE` trigger ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).
- On Postgres, a table renamed to a `web_` name keeps its grant until the next start, and a grant reads a table's children's rows ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).
- On Postgres, an agent's call can hold the migrations' advisory lock and delay the web app's start by up to 10 s ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).
- On SQLite, a virtual table cannot be queried, even by its name ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).

## Original plan

The request: a reusable way, across projects, for an agent to change the web app's data with permissions, at a level the developer configures per agent: a full read of the database, writes through its own SQL, or only the app's named operations; and to call the web app's API routes when it needs to.

### Why

The [db service](../../architecture/coordinator-runtime/services/db.md) gives an agent the tables `agentx.json` names, one statement a call, each its own transaction, on the web app's database, the SQLite file or Postgres ([postgres](2-postgres.md)). That is enough for simple records, not for an app with rules:

- **A change that is several writes** (a row, its history, a ledger entry) can stop half done: no transaction spans two calls.
- **A check and the write that depends on it race** a person in the app, as each is a call of its own.
- **The app's rules live in its code** (`web/lib/`), not in SQL, so an agent with a write grant can do anything to the table: they hold only as long as the agent follows its instructions.
- **No full read**: every table is named, and there is no pattern.

A project works around it by hand: its web app gets its own API route that checks the API token, opened in its `proxy.ts` by hand; the agent calls it through the [api service](../../architecture/coordinator-runtime/services/api.md) at `http://127.0.0.1:<port>/api`, the web app's port written a second time in `agentx.json`, as the coordinator does not know it; and the route cannot tell which agent called, so it trusts a name in the body.

### What it gives

Each level is per agent, in `agentx.json`, and any of them combine:

| Level | What the agent does | Config |
|---|---|---|
| Read all | Reads every table the web app has, but its private ones | `services.db.agents.<agent>.read: "*"` |
| Read some | Reads the tables named, as now | `read: ["tasks", ...]` |
| Write by SQL | Inserts, updates and deletes in the tables named, with its own SQL: one statement, or several in one call, all or none, each with a check that undoes the call when it fails | `write: ["notes", ...]`, the `query` route |
| Some columns only | Updates only the columns named of a table, such as a task's title and notes and never its status | `update: { "tasks": ["title", "notes"] }` |
| Named operations | Calls the operations the app declares that it is granted, each an API route of the web app with the app's own rules. With no SQL write grant, that is the only way it changes data | `services.api.web.agents.<agent>.paths: ["ops", "ops/tracker/*"]` |
| API routes | Calls any other `/api/` route of the web app it is granted, as itself | `services.api.web.agents.<agent>.paths`, `methods` |

A project manager agent on a tracker app would be `db: { read: "*" }` and `api.web: { paths: ["ops", "ops/tracker/*"] }`: it reads anything, and changes the tracker only through the app's own operations, while the app's own token-checked route, its `proxy.ts` entry and the port in `agentx.json` go.

### Decisions

#### The db service

The service keeps its name: it is SQL on the web app's database, and a new name would break every project's `agentx.json` and every agent's skill for nothing.

| Question | Pick |
|---|---|
| Full read | `read` is a list of names, or the string `"*"`: every table of the web app's but the private ones, as a flag on the grant, not a name. `["*"]`, a name that is no table's, is refused with a message saying to write `"*"`. On SQLite that is every table of the file; on Postgres every table of the `agentx` schema, each granted `SELECT` by its name, never `ON ALL TABLES`, and tables only: a Postgres view reads with its owner's rights, so one over a private table would open it. A table a migration makes after the start is granted at the agent's next call, without a restart. Another schema's table, such as `public.orders`, is not in `"*"`: a grant that needs one names its tables |
| Full write | None. `write` is always a list of names: `"*"` there leaves the service off, saying why |
| The private tables | One rule, checked when a grant is read, and again at each statement by SQLite's authorizer, or by the role's grants on Postgres: `sqlite_*`; Postgres's own schemas, `pg_*` and `information_schema`; and every `web_*` table of the web app's but `web_user`, which `"*"` reads and nothing writes. `web_migration`, the migrations' version, is one. So no grant reads sessions, password hashes, verification tokens, the groups or other agents' pages, and none writes the web app's own tables |
| Several statements | The one `query` route: `{ sql, params?, expect? }` as now, or `{ statements: [{ sql, params?, expect? }] }`, at most 20, run in order as one transaction, under the same 10 s for the whole call. It answers one result for one statement, `{ results }` for a list. Any error, refusal or failed `expect` rolls back all of it, and the answer names the statement. On SQLite they run between `BEGIN IMMEDIATE` and `COMMIT` in one process in the queue, each through the same authorizer, defensive mode, length limit and row and size caps; the service's own `run-statements.ts` has none of them, so it is not reused as it is. On Postgres they run in the call's one transaction as the agent's role, each with the extended protocol and its own cursor, and only SELECT, INSERT, UPDATE, DELETE and MERGE commit, as now; the row and byte caps hold for the whole answer, and the coordinator's deadline ends the whole call at 10 s, as the server's `statement_timeout` holds each statement alone |
| A check | `expect` on a statement: `{ changes: n }` for a write, `{ rows: n }` or `{ minRows: n }` for a read. A conditional write, such as `UPDATE ... WHERE status = 'open'` with `expect: { changes: 1 }`, is how a check and its write stay one step: nobody changes the row in between. On a single statement it undoes that statement |
| Column grants | `update: { "<table>": ["<column>", ...] }`: the agent may update those columns only. A table there is readable. An insert and a delete are a whole table's, in `write`. On SQLite the authorizer names the column of an update, so `authorizer()` takes it, and names none for an insert or a delete; on Postgres the role gets `SELECT` on the table and `UPDATE (columns)`. No row grants: SQLite's authorizer cannot see rows, so Postgres's row security is not used either, and both behave alike |

#### Named operations and API routes

| Question | Pick |
|---|---|
| What an operation is | An API route of the web app, `/api/ops/<group>/<name>`, such as `/api/ops/tracker/complete_task`, that only agents call. Its code is the app's, in `web/lib/`, so the people's pages and the agents run the same rules and one copy of them |
| Declaring one | `web/operations.ts` lists them, each `{ description, input, run(input, caller) }`. One catch-all route, `app/api/ops/[...name]/route.ts`, runs them: it checks the caller, checks `input` against the operation's JSON Schema (the subset the web app checks: `type`, `properties`, `required`, `enum`, `items`), and answers `run`'s value. `GET /api/ops` lists every operation with its description and input; the api service keeps, of its answer, the operations the calling agent's `paths` grant, so an agent sees only those it may call |
| Async | `run` is async: it may `await`, such as to upload a file to the bucket. Its writes are one `db.transaction(statements)`, all or none, as Settings' are, with no `await` inside: on SQLite the web app has one connection that every request shares, so a transaction that awaited would take in other requests' statements. A statement may have an `expect`, as an agent's: a failed one rolls back all and throws, which the route answers as a refusal, 422, naming the statement. `transaction` answers each statement's rows or changes, such as a `RETURNING id`'s. A check and the write that depends on it stay one step as a conditional write with its `expect`, such as `UPDATE ... WHERE status = 'open'` with `expect: { changes: 1 }`, as for an agent |
| A refusal | `run` throws `OperationError`, which answers 422 with the reason; an input that fails its schema answers 400 |
| How an agent calls them | Through the api service, as any API: `service("api", "web", { path: "ops/tracker/complete_task", body })`. No new service |
| The `web` API | A reserved name in `services.api`. Its entry has only `agents`, each with `paths` and `methods`: agentx sets its base URL and its credential. A `baseUrl` or `auth` there leaves the api service off, saying why. A grant is a path or a prefix ending in `/*`, as for any API, so `ops/tracker/*` grants a group of operations |
| The web app's address | `http://127.0.0.1:<ports.web>/api`. The coordinator reads `ports.web` itself: the ports' reader moves from the CLI to `coordinator-runtime/project/`, and a service's context gets `webUrl`. No address is written in `agentx.json` |
| Trust between the two | A new secret, made at each start of `agentx serve` and written to `agentx/storage/web/.api.json` beside the coordinator's address, which the api service sends to the `web` API as a bearer. Only the coordinator and the web app hold it: not the API token, which is in `agentx/.env` and opens the coordinator's private routes from outside. `.api.json` is written at each start even with no API token, then without `token` |
| Who is calling | For the `web` API only, the api service sends the agent's name, its thread and its workflow as headers, from the agent's token, never from its body. An outside API never gets them |
| Who checks the grants | The api service, before it calls. The web app trusts a call with the secret and does not check the grants again: it runs what is asked, for the caller named |
| The web app's side | `proxy.ts` lets a request with the secret through. `lib/agent-call.ts` gives a route the caller, `{ agent, thread, workflow }`, or none, so a route an agent may call checks it, as a page checks its user. The operations' route needs a caller |
| Which routes | Below `/api/` only: the `web` API's base URL is `/api`, and a path cannot leave it. The web app's other routes are screens for people, in HTML; what an agent needs of them is an API route or an operation |
| Agent pages | Unchanged: an agent makes a page with the [pages service](../../architecture/coordinator-runtime/services/pages.md), a person opens it at `/pages/<id>`, and its actions call the agent's webhooks |
| When the web app is not running | The call answers 502, saying the web app does not answer at its port and a person starts it |
| Large files | A call reaches the route through `proxy.ts`, which keeps a body only up to Next's `proxyClientMaxBodySize`, 30 MB in the template's `next.config.ts`. That is the limit of a file sent to the web app; a project that takes larger files raises it there |
| Skills | The `api` skill: the `web` API, `GET ops` first, and what a 422 and a 502 mean. The `db` skill: what `"*"` reads, several statements with `expect`, column grants, and that a change with rules is an operation |
| Grants as a boundary | As for the db service: the grants hold against an agent's calls, not against an agent that reads the files itself, as it runs as the coordinator's OS user. On Postgres the agent never has the database's URL, so its role's grants are the boundary there |

### Plan

1. **The db service** (`services/db/`): the one rule for the private tables in `grants.ts`, used by the grant's check, by the authorizer and by the Postgres grants; `"*"` in `read`, refused in `write`; `update` column grants in the authorizer and as `UPDATE (columns)` in `pg-roles.ts`; `"*"`'s tables granted on Postgres at start and, for one a migration made since, at the next call; `tables` lists every table the grant reaches, with the columns an agent may update; `statements` and `expect` in `query`, in `run-sql.ts` and `pg-sql.ts`; the refusal's hint. Its doc and the `db` skill.
2. **The web app's address** (`coordinator-runtime/project/`, `services/service.ts`, `coordinator.ts`): the ports' reader moved, the coordinator reading `ports.web` at start, `webUrl` in a service's context. The CLI imports the reader from there.
3. **The secret** (`web-app-api.ts`): made at each start, written to `.api.json`, with or without the API token.
4. **The api service** (`services/api/`): the reserved `web` API, its base URL from `webUrl`, the secret as its bearer, the caller's headers for it alone, `GET ops` filtered to the agent's grants, its 502. Its doc and the `api` skill.
5. **The web app** (`templates/project/web/`): the secret's check in `proxy.ts`; `lib/agent-call.ts`; `db.transaction()` taking an `expect` on a statement and answering each statement's rows or changes, on both databases; `web/operations.ts`, empty, with the `Operation` type and `OperationError`; the input check; `app/api/ops/[...name]/route.ts` and `GET /api/ops`.
6. **Template config**: `"web": { "agents": {} }` under `services.api` in `templates/project/agentx/agentx.json`, which `upgrade-project` adds.
7. **Docs**: `db.md`; `api.md`; `web-app.md` (operations, calls from agents, the proxy, the file limit); `runtime.md` (`.api.json`, a service's context, `ports`); `cli.md` (ports); `pi-package.md` for the skills; CHANGELOG lines.
8. **Checks**: `pnpm run check` and `pnpm test` on Node 26.0 and CI's 26.x, with and without `AGENTX_TEST_DATABASE_URL`: each db test below runs on SQLite and in the Postgres tests, which CI runs and never skips. Tests of: `"*"` reading every table but the private ones; `"*"` in `write` and `["*"]` refused; no grant writing a `web_` table; a column grant allowing one column's update and refusing another's; several statements committed, and rolled back whole by an error, a refusal and a failed `expect`; on Postgres, a table a migration made after the start read by `"*"`, a view not in `"*"`, and the 10 s and the caps holding a call of several statements; the `web` API's grants, its secret and the caller's headers, and an outside API getting no caller headers; a `baseUrl` on `web` refused; an operation listed (only those granted), run, refused (422 and 400) and its writes rolled back; a route refused without the secret; the web app stopped (502). A web app stub on `node:http` stands in for Next, as the api service's test has its upstream. By hand: a new project, one operation and one route, called by an agent under `agentx dev`, on SQLite and on Postgres. An attack on the new path: caller headers sent to an outside API or with no secret; the secret opening anything outside `/api/`; a path leaving `/api`, by `..` or encoded; an agent reaching `/api/auth` or `/api/pages` with the secret; `GET ops` showing an operation not granted.

### Migration

New projects get it from `init-project`. `upgrade-project` adds `services.api.web`, as it adds any missing key, and of `web/` copies nothing, so an existing project copies by hand: `proxy.ts`, `lib/agent-call.ts`, `lib/db.ts`, `web/operations.ts` and `app/api/ops/`. Nothing else carries old state over: a project with an API of its own named `web` in `services.api` renames it, the one Breaking line. A project that reaches its web app through an API of its own may move to `web`: its route checks the caller with `lib/agent-call.ts` instead of the API token, or becomes operations, and it drops its API from `agentx.json` and its `proxy.ts` entry. The db grants need nothing: a list of names works as before.
