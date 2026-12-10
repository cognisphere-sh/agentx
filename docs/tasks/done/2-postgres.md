---
name: postgres
title: The web app and the services that share its database run on SQLite or on Postgres, and grant apps and pages to users as well as groups
description: A project picks its web app's database by config, the SQLite file as today or Postgres such as Supabase's, with the same features on both, agents still limited to the tables agentx.json grants them; and an admin or an agent can give an app or a private page to one user as well as to a group.
type: feature
priority: medium
status: done
modules: [web-app, cli, coordinator-runtime, coordinator-runtime/services, agent-runtime/pi-package]
created: 2026-12-08
updated: 2026-12-10
---

# The web app and the services that share its database run on SQLite or on Postgres, and grant apps and pages to users as well as groups

Built on 2026-12-08. The design: the web app's [database](../../architecture/web-app.md#the-database), [migrations](../../architecture/web-app.md#migrations) and [a user's own apps](../../architecture/web-app.md#groups-and-a-users-own-apps), the [`db` service on Postgres](../../architecture/coordinator-runtime/services/db.md#on-postgres), the [`pages` service](../../architecture/coordinator-runtime/services/pages.md#how-it-works), and [what the two share](../../architecture/coordinator-runtime/services/services.md#the-web-apps-database).

## What was built

[#24](https://github.com/cognisphere-sh/agentx/pull/24), squashed into `79ac985` on `main`. On its branch: `b01dc30` the feature, `be59d73` the changelog's links to #24.

- **The database, by config**: `"database": "$AGENTX_DATABASE_URL"` in `agentx.json`, with a described line in `agentx/.env`. A `postgres://` URL is Postgres; none, or an empty one, is the SQLite file.
- **The web app** (`templates/project/web/`):
  - `lib/db.ts`: one async interface over `node:sqlite` or a `pg` pool whose search path is the schema `agentx`. Better Auth gets the same pool. Every query became async, and its callers, `proxy.ts` too. The storage folder moved to `lib/storage.ts`.
  - `lib/migrate.ts`: on Postgres the schema `agentx` first, then Better Auth's tables, then each SQL file above the highest number in `web_migration`, one process at a time.
  - `002-user-grants.sql`: `web_user_app` and `web_page_user`. A user opens an app granted to them or to one of their groups; a private page is seen by admins, its groups' members and its users.
  - Settings: a user's form ticks their own apps besides their groups, Users lists each one's apps, and Pages shows a page's users beside its groups.
  - `pg` 8.23.1 in its dependencies. `pnpm create-admin` reads `agentx/.env`.
- **The `db` service on Postgres** (`pg-roles.ts`, `pg-sql.ts`, `answers.ts`):
  - At each start of `agentx serve`, a login role for each agent with a grant, `agentx_<a hash of the database's name>_<agent>`, with a new password and exactly its tables. The roles of agents no longer granted are dropped.
  - A call runs as the agent's role, on its own connections. Only a query or a write is sent; its rows come in one cursor read; a large object is refused; `DISCARD ALL` resets the connection after.
  - The server stops a statement at 10 s, by the role's `statement_timeout`. The service ends a call still running at 11 s, or past 64 MB.
  - `tables` answers `database`, and a `CREATE TABLE` statement made from Postgres's catalog.
  - At each start, a log line for each `SECURITY DEFINER` function an agent's role may run.
  - A grant names a table by its plain name, and the table Postgres finds by it is checked too.
- **The `pages` service** on either database, its SQL written once for both. `put` takes `users`, the emails of web app users, and `list` gives them back.
- **The CLI and the coordinator**:
  - `agentx dev` gives `next dev` `AGENTX_DATABASE_URL`; `agentx server` gives it to `next build` and to the web app's unit, escaped for systemd, and writes the units readable by the project's user only.
  - The coordinator gives agentx's own services the URL, as `database` in their context, and logs no missing `database`.
  - `upgrade-project` adds the new key and its `.env` line.
- **Skills**: `db` for both databases, and `users` in `pages`.
- **CI** runs a `postgres:17.6` service, with a user that may make databases and roles and is no superuser, so the Postgres tests run there.

## Decisions

- **One key picks the database**, with the same features on both: [`agentx.json`](../../architecture/coordinator-runtime/runtime.md#agentxjson) and [which one](../../architecture/web-app.md#the-database).
- **The web app's tables are in a schema of their own, `agentx`**, so Supabase's API, which serves `public`, has none of them: [the database](../../architecture/web-app.md#the-database).
- **On Supabase, only its Postgres.** Sign-in stays Better Auth's, and files stay in agentx's bucket, on either database: [sign-in](../../architecture/web-app.md#sign-in) and [files in the bucket](../../architecture/web-app.md#files-in-the-bucket).
- **Under `agentx dev` and `agentx server`, the web app gets the URL and nothing else of `agentx/.env`**: [`agentx dev`](../../architecture/cli.md#agentx-dev) and [`agentx server`](../../architecture/cli.md#what-each-action-does).
- **The SQL is written once for both**, behind one interface. A transaction is a list of statements, not a function, as on SQLite Better Auth shares the one connection: [the database](../../architecture/web-app.md#the-database).
- **The migrations are recorded in `web_migration`**, under one lock for the whole run: [migrations](../../architecture/web-app.md#migrations).
- **Agents keep SQL on Postgres**: each runs as a login role of its own, which the database holds to its grant. The password is new at each start, in the coordinator's memory only, and sent as SCRAM's verifier, so no server log has it: [on Postgres](../../architecture/coordinator-runtime/services/db.md#on-postgres).
- **A call sends only a statement whose first word is a query's or a write's**, and reads its rows in one go: [on Postgres](../../architecture/coordinator-runtime/services/db.md#on-postgres).
- **No queue on Postgres**: it locks rows, not the database, so calls run side by side: [on Postgres](../../architecture/coordinator-runtime/services/db.md#on-postgres) and [the web app's database](../../architecture/coordinator-runtime/services/services.md#the-web-apps-database).
- **A grant is a plain name**, and one rule checks the name and the table Postgres finds: [config](../../architecture/coordinator-runtime/services/db.md#config) and [the private tables](../../architecture/coordinator-runtime/services/db.md#the-private-tables).
- **`SECURITY DEFINER` functions are logged, not revoked**: a migration revokes them: [limits](../../architecture/coordinator-runtime/services/db.md#limits).
- **A database that does not answer at start** leaves the services on, answering 503 until it does. A wrong login, or a user that cannot make roles, is the project's to fix, and the service does not try again: [on Postgres](../../architecture/coordinator-runtime/services/db.md#on-postgres) and [the web app's database](../../architecture/coordinator-runtime/services/services.md#the-web-apps-database).
- **A user's own apps and pages are kept by their id**, so a new email keeps them. An agent names users by email, and no route lists them: [the tables](../../architecture/web-app.md#migrations), [a page](../../architecture/coordinator-runtime/services/pages.md#how-it-works) and [`put`'s fields](../../architecture/coordinator-runtime/services/pages.md#routes).
- **No backup of a Postgres database**: rely on the provider's: [the database](../../architecture/web-app.md#the-database).

## Changes from the plan

- **Temporary tables.** The plan gave the roles no `TEMP`. Postgres gives it to `PUBLIC`, which every role has, so a role keeps it, and `DISCARD ALL` after each call drops a temporary table, a setting or an advisory lock the call made.
- **The deadline.** The plan cancelled a call at 10 s. The server stops each statement by the role's `statement_timeout`, and the service ends a call at 11 s, or once its rows pass 64 MB. The rows come in one cursor read of 1001, one past the cap, as Postgres reads the setting anew at each read: a statement that set it to 0 would run on in a later read.
- **`tables` reads Postgres's catalog**, not `information_schema`, to answer a `CREATE TABLE` statement, as on SQLite.
- **A call differs on Postgres**, where the plan kept the answers as they were: `params` is a list for `$1`, `$2`, and a write answers `{ changes }` with no `lastInsertRowid`, as `RETURNING id` gives the id.
- **The migrations' lock covers the whole run**, not one file at a time, so two processes starting at once run each change once, Better Auth's too: on SQLite one `BEGIN IMMEDIATE`, which Better Auth joins; on Postgres an advisory lock held throughout, each file a transaction of its own.
- **The check on Supabase's image**, which the plan asked for first: `DROP OWNED BY`, which takes back what a role had, runs only for a member of the role, so the URL's user joins each role, by its name, as `GRANT ... TO current_user` ends Supabase's server.
- **An existing project records its migrations by hand**, or starts its database over, besides copying `web/` as the plan said: nothing reads a 0.1.6 file's `PRAGMA user_version`.
- **From the attacks and the end-to-end check, not in the plan:**
  - only a statement whose first word is a query's or a write's is sent, as a `DO` block could catch the deadline's cancel and run on;
  - a call that makes a large object is refused, as the object would stay outside any table;
  - the table Postgres finds by a grant's name is checked too, so no name, quoted or not, reaches a private table;
  - the `SECURITY DEFINER` functions a role may run are logged, with the `REVOKE` for a migration: those it runs by name, and those an aggregate, an operator or a cast runs;
  - a call the service ends as it commits, such as one whose many notifications make its commit long, answers that whether its change was made is not known;
  - Postgres down at start leaves the `db` service on: it makes the roles at the next call, and it and the `pages` service answer 503, try again, until the database answers;
  - a wrong password, or a user that cannot make roles, leaves the `db` service off at start; found at a call, it answers that a person fixes it, then starts `agentx serve` again, with no new try;
  - Settings › Users has an Apps column.

## Migration

- **New projects** get all of it from `init-project`, on SQLite until `AGENTX_DATABASE_URL` is set.
- **`upgrade-project`** adds `"database": "$AGENTX_DATABASE_URL"` to `agentx.json` and its line to `agentx/.env`. It brings none of the web app's changes.
- **The web app, by hand**, with the project stopped: copy from agentx's template `web/` its `lib/`, `scripts/`, `app/page.tsx`, `app/pages/`, `app/settings/`, `instrumentation.ts`, `proxy.ts` and `package.json`, and `db/migrations/002-user-grants.sql` under the next free number, such as `003-user-grants.sql` when the project has a `002` of its own. Then `pnpm install`. The project's own code that uses `lib/db.ts` or `userApps` moves to their async interface.
- **Then the database**, as the migrations are now recorded in `web_migration`. Either start it over, losing its users, groups and pages: move `agentx/storage/web/.app.db*` aside, then `pnpm create-admin`. Or, before the web app's first start, record the last migration that ran:

  ```sh
  sqlite3 agentx/storage/web/.app.db "CREATE TABLE web_migration (number INTEGER PRIMARY KEY, ran_at TEXT NOT NULL); INSERT INTO web_migration SELECT user_version, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM pragma_user_version"
  ```

  Without either, the start fails at `001`, whose tables are there, and changes nothing.
- **Until then**, the `pages` service's `put` and `list` answer that the web app has not made its database, as `web_page_user` is missing.
- **A `db` grant that is not a plain name**, such as one in quotes, leaves the `db` service off: write it plain.
- **To move to Postgres**, set `AGENTX_DATABASE_URL` in `agentx/.env`: never a transaction pooler, and, when an agent has a `db` grant, a direct connection whose user has `CREATEROLE`. The web app makes its tables in the schema `agentx` at its next start; nothing copies the SQLite file's data, so run `pnpm create-admin` again. On a server, `agentx server`'s backups then no longer hold the web app's database.

## Verification

- `pnpm test` on Node 26.0.0 and 26.13.1: all 169 pass with Postgres 15; without it, 165 pass and its 4 tests are skipped. The Postgres tests also pass on Supabase's image and on CI's `postgres:17.6`. They cover:
  - an agent's role on Postgres: what it reads and writes, and what it is refused;
  - on Postgres, the 10 s deadline, the answer's size, and a user that cannot make roles;
  - a database that does not answer at start, and a login it refuses;
  - `pages` for groups and users, on both;
  - grant names that are not plain;
  - the URL reaching `next dev` and the web app's unit, and `upgrade-project`'s new key and line.
- **By hand**, under `agentx dev` on fresh projects on SQLite, Homebrew's Postgres 15 and Supabase's Postgres image: sign-in, Settings, apps and pages for groups and for one user, the `db` and `pages` services as an agent, and a page's form reaching the agent. Screenshots in light and dark, on phone and desktop.
- **Three rounds of attacks** on the agents' Postgres roles, on Postgres 15 and Supabase's image, each followed by fixes and a rerun.
- **The by-hand upgrade step**, on copies of a real 0.1.6 database.
- **Missed:** on Postgres, an agent whose name has a capital letter failed every `db` query. Fixed in [#26](4-web-app-access.md), before 0.1.7.
- **Not checked:** Supabase's session pooler, and TLS options.

## Follow-ups

- On Postgres an agent can still use disk or WAL beyond its grant, run a `SECURITY DEFINER` function no migration revoked, and reach tables it was not granted through a foreign key's action ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).
- A built-in function that never checks for a cancel runs past the 10 s deadline ([on Postgres](../../architecture/coordinator-runtime/services/db.md#on-postgres)).
- One `agentx serve` per database, and the `db` service needs a direct connection, as no pooler was checked ([`db` limits](../../architecture/coordinator-runtime/services/db.md#limits)).
- The backups do not hold a Postgres database; `pg_dump` could come later ([CLI limits](../../architecture/cli.md#limits)).
- The web app needs Postgres to answer as it starts: under `agentx dev` it stops otherwise ([the database](../../architecture/web-app.md#the-database)).
- `upgrade-project` brings none of the web app's changes into an existing project ([an upgrade adds](../../architecture/cli.md#design)).
- `put` tells an agent whether an email is a user's ([`pages` limits](../../architecture/coordinator-runtime/services/pages.md#limits)).
- Not in this task: moving a project's data between SQLite and Postgres, and Supabase's Realtime.

## Original plan

The developer's request: "in .web the sqlite db for app is optional. Also add postgres support. So enable app with Supabase or other postgres db", and "also, pages and app permissions can be given to individual users as well."

The developer chose:
- **SQLite or Postgres, by config.** With a Postgres URL, the web app and the `db` and `pages` services use it; without one, the SQLite file as today. Same features on both.
- **Agents keep SQL, with a role per agent.** The `db` service's routes and skill stay. On Postgres, agentx keeps a login role for each agent and grants it the tables `agentx.json` lists, so the database enforces them.
- **Supabase's Postgres only.** Sign-in stays Better Auth and files stay in agentx's bucket; Supabase Auth, Storage and Realtime are not used.
- **A schema of its own**, `agentx`, for everything the SQLite file holds today.

### Plan

1. **Apps and pages for a user.** Two tables beside the groups', `web_user_app` and `web_page_user`, in a new migration `002`. A person opens an app granted to them or to one of their groups; a private page is seen by admins, the members of its groups and its users. Settings ticks a user's own apps on their page, besides their groups, and lists a page's users. The `pages` service's `put` takes `users`, the emails of web app users, refusing one it does not know, and `list` gives them back. There is no route that lists users: an agent names a person it knows.
2. **The database URL.** `"database": "$AGENTX_DATABASE_URL"` in `agentx.json`, with a described line in `agentx/.env`. The coordinator reads it for the `db` and `pages` services; `agentx dev`, `agentx server` and `create-admin` give it to the web app. It holds the database's password: no agent gets it.
3. **The web app on either database.** `lib/db.ts` gives one async interface over `node:sqlite` or a `pg` pool whose `search_path` is `agentx`, a schema made when missing. Queries are written once for both: `?` placeholders, JSON built in JavaScript, `lower()`, `ON CONFLICT DO NOTHING`, `IS DISTINCT FROM`. Better Auth gets the pool. The migrations runner keeps its version in a table and runs one file at a time: `BEGIN IMMEDIATE` on SQLite, an advisory lock on Postgres. The template's migrations run on both; a project's own run on the database it uses.
4. **The `db` service on Postgres.** At each start of `agentx serve`, each agent with grants has a login role, named from the database and the agent so that two projects on one server do not clash, with a new random password. The role gets usage of the schema and exactly its grants: `SELECT` to read, `SELECT`, `INSERT`, `UPDATE` and `DELETE` to write, and the sequences those need; no `CREATE` and no `TEMP`. A grant may name another schema's table, such as `public.orders`. Each call runs on the agent's own connection, with the extended protocol so the server takes one statement, and is cancelled at 10 s. The answers, the row and size caps and the hints stay as they are; `tables` reads `information_schema` and says which database it is. The URL's user needs `CREATEROLE`, as Supabase's `postgres` has.
5. **The `pages` service on Postgres**, with its queries written for both, through the coordinator's own connection.
6. **Backups.** On Postgres, `agentx server`'s backups hold `agentx/storage/` and not the database: the docs say to rely on the provider's, such as Supabase's.
7. **Tests** against a real Postgres: on this machine Homebrew's, or Supabase's image in Docker for Supabase's roles; in CI a Postgres service container, where the Postgres tests must run rather than be skipped.
8. **Docs** and **CHANGELOG** lines.

Not in this task: Supabase Auth, Storage and Realtime; moving a project's data between SQLite and Postgres; `pg_dump` in the backups. Existing projects copy the template's web changes by hand, as `upgrade-project` does not touch `web/`.

To check first: that `CREATEROLE` and the grants work as Supabase's `postgres` user, on Supabase's image. Not checked here: that a per-agent role connects through Supabase's session pooler; a direct connection always works.
