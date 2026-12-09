---
name: web-app-access
title: Agents work with the web app at the level agentx.json gives each one, from reading the whole database to the app's named operations and API routes
description: An agent reads and writes the web app's data today only by table-granted SQL, one statement a call, so an app with rules and multi-step changes builds its own token-checked API and a hard-coded address; this gives every project, per agent, a full read, SQL writes that are whole and checked, and the app's named operations and API routes through the api service.
type: feature
priority: medium
status: in-progress
modules: [coordinator-runtime/services, coordinator-runtime/project, web-app, cli, agent-runtime/pi-package]
created: 2026-12-08
updated: 2026-12-08
---

The developer's request, to build after [postgres](postgres.md): a reusable way, across projects, for an agent to change the web app's data with permissions, at a level the developer configures per agent: a full read of the database, writes through its own SQL, or only the app's named operations; and to call the web app's API routes when it needs to.

## Why

The [db service](../../architecture/coordinator-runtime/services/db.md) gives an agent the tables `agentx.json` names, one statement a call, each its own transaction, on the web app's database, the SQLite file or Postgres ([postgres](postgres.md)). That is enough for simple records, not for an app with rules:

- **A change that is several writes** (a row, its history, a ledger entry) can stop half done: no transaction spans two calls.
- **A check and the write that depends on it race** a person in the app, as each is a call of its own.
- **The app's rules live in its code** (`web/lib/`), not in SQL, so an agent with a write grant can do anything to the table: they hold only as long as the agent follows its instructions.
- **No full read**: every table is named, and there is no pattern.

A project works around it by hand: its web app gets its own API route that checks the API token, opened in its `proxy.ts` by hand; the agent calls it through the [api service](../../architecture/coordinator-runtime/services/api.md) at `http://127.0.0.1:<port>/api`, the web app's port written a second time in `agentx.json`, as the coordinator does not know it; and the route cannot tell which agent called, so it trusts a name in the body.

## What it gives

Each level is per agent, in its blocks in `agentx.json` ([an agent's blocks](../../architecture/coordinator-runtime/services/services.md#an-agents-blocks)), and any of them combine:

| Level | What the agent does | Config |
|---|---|---|
| Read all | Reads every table the web app has, but its private ones | `agents.<agent>.services.db.read: "*"` |
| Read some | Reads the tables named, as now | `read: ["tasks", ...]` |
| Write by SQL | Inserts, updates and deletes in the tables named, with its own SQL: one statement, or several in one call, all or none, each with a check that undoes the call when it fails | `write: ["notes", ...]`, the `query` route |
| Some columns only | Updates only the columns named of a table, such as a task's title and notes and never its status | `update: { "tasks": ["title", "notes"] }` |
| Named operations | Calls the operations the app declares that it is granted, each an API route of the web app with the app's own rules. With no SQL write grant, that is the only way it changes data | `agents.<agent>.services.api.web.paths: ["ops", "ops/tracker/*"]` |
| API routes | Calls any other `/api/` route of the web app it is granted, as itself | `agents.<agent>.services.api.web.paths`, `methods` |

A project manager agent on a tracker app would have the blocks `db: { read: "*" }` and `api: { web: { paths: ["ops", "ops/tracker/*"] } }`: it reads anything, and changes the tracker only through the app's own operations, while the app's own token-checked route, its `proxy.ts` entry and the port in `agentx.json` go.

## Decisions

### The db service

The service keeps its name: it is SQL on the web app's database, and a new name would break every project's `agentx.json` and every agent's skill for nothing.

| Question | Pick |
|---|---|
| Full read | `read` is a list of names, or the string `"*"`: every table of the web app's but the private ones, as a flag on the grant, not a name. `["*"]`, a name that is no table's, is refused with a message saying to write `"*"`. On SQLite that is every table of the file, but a virtual table and its shadow tables; on Postgres every table of the `agentx` schema, each granted `SELECT` by its name, never `ON ALL TABLES`, and tables only: a Postgres view reads with its owner's rights, so one over a private table would open it. A table a migration makes after the start is granted at the agent's next call, without a restart. Another schema's table, such as `public.orders`, is not in `"*"`: a grant that needs one names its tables |
| Full write | None. `write` is always a list of names: `"*"` there leaves the service off, saying why |
| The private tables | One rule, checked when a grant is read, and again at each statement by SQLite's authorizer, or by the role's grants on Postgres: `sqlite_*`; Postgres's own schemas, `pg_*` and `information_schema`; and every `web_*` table of the web app's but `web_user`, which `"*"` reads and nothing writes. `web_migration`, the migrations' version, is one. So no grant reads sessions, password hashes, verification tokens, the groups or other agents' pages, and none writes the web app's own tables |
| Several statements | The one `query` route: `{ sql, params?, expect? }` as now, or `{ statements: [{ sql, params?, expect? }] }`, at most 20, run in order as one transaction, under the same 10 s for the whole call. It answers one result for one statement, `{ results }` for a list. Any error, refusal or failed `expect` rolls back all of it, and the answer names the statement. On SQLite they run between `BEGIN IMMEDIATE`, or a plain `BEGIN` for a grant that writes nothing, and `COMMIT` in one process in the queue, each through the same authorizer, defensive mode, length limit and row and size caps; the service's own `run-statements.ts` has none of them, so it is not reused as it is. On Postgres they run in the call's one transaction as the agent's role, each with the extended protocol and its own cursor, and only SELECT, INSERT, UPDATE, DELETE and MERGE commit, as now; the row and byte caps hold for the whole answer, and the coordinator's deadline ends the whole call at 10 s, as the server's `statement_timeout` holds each statement alone |
| A check | `expect` on a statement: `{ changes: n }` for a write, `{ rows: n }` or `{ minRows: n }` for a read. A conditional write, such as `UPDATE ... WHERE status = 'open'` with `expect: { changes: 1 }`, is how a check and its write stay one step: nobody changes the row in between. On a single statement it undoes that statement |
| Column grants | `update: { "<table>": ["<column>", ...] }`: the agent may update those columns only. A table there is readable. An insert and a delete are a whole table's, in `write`. On SQLite the authorizer names the column of an update, so `authorizer()` takes it, and names none for an insert or a delete; on Postgres the role gets `SELECT` on the table and `UPDATE (columns)`. No row grants: SQLite's authorizer cannot see rows, so Postgres's row security is not used either, and both behave alike |

### Named operations and API routes

| Question | Pick |
|---|---|
| What an operation is | An API route of the web app, `/api/ops/<group>/<name>`, such as `/api/ops/tracker/complete_task`, that only agents call. Its code is the app's, in `web/lib/`, so the people's pages and the agents run the same rules and one copy of them |
| Declaring one | `web/operations.ts` lists them, each `{ description, input, run(input, caller) }`. One catch-all route, `app/api/ops/[...name]/route.ts`, runs them: it checks the caller, checks `input` against the operation's JSON Schema (the subset the web app checks: `type`, `properties`, `required`, `enum`, `items`), and answers `run`'s value. `GET /api/ops` lists every operation with its description and input; the api service keeps, of its answer, the operations the calling agent's `paths` grant, so an agent sees only those it may call |
| Async | `run` is async: it may `await`, such as to upload a file to the bucket. Its writes are one `db.transaction(statements)`, all or none, as Settings' are, with no `await` inside: on SQLite the web app has one connection that every request shares, so a transaction that awaited would take in other requests' statements. A statement may have an `expect`, as an agent's: a failed one rolls back all and throws, which the route answers as a refusal, 422, naming the statement. `transaction` answers each statement's rows or changes, such as a `RETURNING id`'s. A check and the write that depends on it stay one step as a conditional write with its `expect`, such as `UPDATE ... WHERE status = 'open'` with `expect: { changes: 1 }`, as for an agent |
| A refusal | `run` throws `OperationError`, which answers 422 with the reason; an input that fails its schema answers 400 |
| How an agent calls them | Through the api service, as any API: `service("api", "web", { path: "ops/tracker/complete_task", body })`. No new service |
| The `web` API | A reserved name in `services.api`. Its entry is `{}`: agentx sets its base URL and its credential, and each agent's block, `agents.<agent>.services.api.web`, has `paths` and `methods`. A `baseUrl` or `auth` in its entry, `services.api.web`, leaves the api service off, saying why; an agent's block keeps `paths` and `methods` only. A grant is a path or a prefix ending in `/*`, as for any API, so `ops/tracker/*` grants a group of operations |
| The web app's address | `http://127.0.0.1:<ports.web>/api`. The coordinator reads `ports.web` itself: the ports' reader moves from the CLI to `coordinator-runtime/project/`, and a service's context gets `webUrl`. No address is written in `agentx.json` |
| Trust between the two | A new secret, made at each start of `agentx serve` and written to `agentx/storage/web/.api.json` beside the coordinator's address, which the api service sends to the `web` API as a bearer. Only the coordinator and the web app hold it: not the API token, which is in `agentx/.env` and opens the coordinator's private routes from outside. `.api.json` is written at each start even with no API token, then without `token` |
| Who is calling | For the `web` API only, the api service sends as headers the agent's name, from its token, and the thread and workflow its call names, which are its word; never from its body. An outside API never gets them |
| Who checks the grants | The api service, before it calls. The web app trusts a call with the secret and does not check the grants again: it runs what is asked, for the caller named |
| The web app's side | `proxy.ts` lets a request with the secret through. `lib/agent-call.ts` gives a route the caller, `{ agent, thread, workflow }`, or none, so a route an agent may call checks it, as a page checks its user. The operations' route needs a caller |
| Which routes | Below `/api/` only: the `web` API's base URL is `/api`, and a path cannot leave it. The web app's other routes are screens for people, in HTML; what an agent needs of them is an API route or an operation |
| Agent pages | Unchanged: an agent makes a page with the [pages service](../../architecture/coordinator-runtime/services/pages.md), a person opens it at `/pages/<id>`, and its actions call the agent's webhooks |
| When the web app is not running | The call answers 502, saying the web app does not answer at its port and a person starts it |
| Large files | A call reaches the route through `proxy.ts`, which keeps a body only up to Next's `proxyClientMaxBodySize`, 30 MB in the template's `next.config.ts`. That is the limit of a file sent to the web app; a project that takes larger files raises it there |
| Skills | The `api` skill: the `web` API, `GET ops` first, and what a 422 and a 502 mean. The `db` skill: what `"*"` reads, several statements with `expect`, column grants, and that a change with rules is an operation |
| Grants as a boundary | As for the db service: the grants hold against an agent's calls, not against an agent that reads the files itself, as it runs as the coordinator's OS user. On Postgres the agent never has the database's URL, so its role's grants are the boundary there |

## Plan

1. **The db service** (`services/db/`): the one rule for the private tables in `grants.ts`, used by the grant's check, by the authorizer and by the Postgres grants; `"*"` in `read`, refused in `write`; `update` column grants in the authorizer and as `UPDATE (columns)` in `pg-roles.ts`; `"*"`'s tables granted on Postgres at start and, for one a migration made since, at the next call; `tables` lists every table the grant reaches, with the columns an agent may update; `statements` and `expect` in `query`, in `run-sql.ts` and `pg-sql.ts`; the refusal's hint. Its doc and the `db` skill.
2. **The web app's address** (`coordinator-runtime/project/`, `services/service.ts`, `coordinator.ts`): the ports' reader moved, the coordinator reading `ports.web` at start, `webUrl` in a service's context. The CLI imports the reader from there.
3. **The secret** (`web-app-api.ts`): made at each start, written to `.api.json`, with or without the API token.
4. **The api service** (`services/api/`): the reserved `web` API, its base URL from `webUrl`, the secret as its bearer, the caller's headers for it alone, `GET ops` filtered to the agent's grants, its 502. Its doc and the `api` skill.
5. **The web app** (`templates/project/web/`): the secret's check in `proxy.ts`; `lib/agent-call.ts`; `db.transaction()` taking an `expect` on a statement and answering each statement's rows or changes, on both databases; `operations.ts`, empty, with the `Operation` type and `OperationError`; the input check; `app/api/ops/[...name]/route.ts` and `GET /api/ops`.
6. **Template config**: `"web": {}` under `services.api` in `templates/project/agentx/agentx.json`, which `upgrade-project` adds.
7. **Docs**: `db.md`; `api.md`; `web-app.md` (operations, calls from agents, the proxy, the file limit); `runtime.md` (`.api.json`, a service's context, `ports`); `cli.md` (ports); `pi-package.md` for the skills; CHANGELOG lines.
8. **Checks**: `pnpm run check` and `pnpm test` on Node 26.0 and CI's 26.x, with and without `AGENTX_TEST_DATABASE_URL`: each db test below runs on SQLite and in the Postgres tests, which CI runs and never skips. Tests of: `"*"` reading every table but the private ones; `"*"` in `write` and `["*"]` refused; no grant writing a `web_` table; a column grant allowing one column's update and refusing another's; several statements committed, and rolled back whole by an error, a refusal and a failed `expect`; on Postgres, a table a migration made after the start read by `"*"`, a view not in `"*"`, and the 10 s and the caps holding a call of several statements; the `web` API's grants, its secret and the caller's headers, and an outside API getting no caller headers; a `baseUrl` on `web` refused; an operation listed (only those granted), run, refused (422 and 400) and its writes rolled back; a route refused without the secret; the web app stopped (502). A web app stub on `node:http` stands in for Next, as the api service's test has its upstream. By hand: a new project, one operation and one route, called by an agent under `agentx dev`, on SQLite and on Postgres. An attack on the new path: caller headers sent to an outside API or with no secret; the secret opening anything outside `/api/`; a path leaving `/api`, by `..` or encoded; an agent reaching `/api/auth` or `/api/pages` with the secret; `GET ops` showing an operation not granted.

## Migration

New projects get it from `init-project`. `upgrade-project` adds `services.api.web`, as it adds any missing key, and of `web/` copies nothing, so an existing project copies by hand: `proxy.ts`, `lib/agent-call.ts`, `lib/coordinator.ts`, `lib/db.ts`, `operations.ts` and `app/api/ops/`. Nothing else carries old state over: a project with an API of its own named `web` in `services.api` renames it, there and in its agents' blocks, the one Breaking line. A project that reaches its web app through an API of its own may move to `web`: its route checks the caller with `lib/agent-call.ts` instead of the API token, or becomes operations, and it drops its API from `agentx.json` and its `proxy.ts` entry. The db grants need nothing: a list of names works as before.
