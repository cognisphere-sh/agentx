---
name: postgres
title: The web app and the services that share its database run on SQLite or on Postgres, and grant apps and pages to users as well as groups
description: A project picks its web app's database by config, the SQLite file as today or Postgres such as Supabase's, with the same features on both, agents still limited to the tables agentx.json grants them; and an admin or an agent can give an app or a private page to one user as well as to a group.
type: feature
priority: medium
status: in-progress
modules: [web-app, cli, coordinator-runtime, coordinator-runtime/services, agent-runtime/pi-package]
created: 2026-12-08
updated: 2026-12-08
---

# The web app and the services that share its database run on SQLite or on Postgres, and grant apps and pages to users as well as groups

The developer's request: "in .web the sqlite db for app is optional. Also add postgres support. So enable app with Supabase or other postgres db", and "also, pages and app permissions can be given to individual users as well."

The developer chose:
- **SQLite or Postgres, by config.** With a Postgres URL, the web app and the `db` and `pages` services use it; without one, the SQLite file as today. Same features on both.
- **Agents keep SQL, with a role per agent.** The `db` service's routes and skill stay. On Postgres, agentx keeps a login role for each agent and grants it the tables `agentx.json` lists, so the database enforces them.
- **Supabase's Postgres only.** Sign-in stays Better Auth and files stay in agentx's bucket; Supabase Auth, Storage and Realtime are not used.
- **A schema of its own**, `agentx`, for everything the SQLite file holds today.

## Plan

1. **Apps and pages for a user.** Two tables beside the groups', `web_user_app` and `web_page_user`, in a new migration `002`. A person opens an app granted to them or to one of their groups; a private page is seen by admins, the members of its groups and its users. Settings ticks a user's own apps on their page, besides their groups, and lists a page's users. The `pages` service's `put` takes `users`, the emails of web app users, refusing one it does not know, and `list` gives them back. There is no route that lists users: an agent names a person it knows.
2. **The database URL.** `"database": "$AGENTX_DATABASE_URL"` in `agentx.json`, with a described line in `agentx/.env`. The coordinator reads it for the `db` and `pages` services; `agentx dev`, `agentx server` and `create-admin` give it to the web app. It holds the database's password: no agent gets it.
3. **The web app on either database.** `lib/db.ts` gives one async interface over `node:sqlite` or a `pg` pool whose `search_path` is `agentx`, a schema made when missing. Queries are written once for both: `?` placeholders, JSON built in JavaScript, `lower()`, `ON CONFLICT DO NOTHING`, `IS DISTINCT FROM`. Better Auth gets the pool. The migrations runner keeps its version in a table and runs one file at a time: `BEGIN IMMEDIATE` on SQLite, an advisory lock on Postgres. The template's migrations run on both; a project's own run on the database it uses.
4. **The `db` service on Postgres.** At each start of `agentx serve`, each agent with grants has a login role, named from the database and the agent so that two projects on one server do not clash, with a new random password. The role gets usage of the schema and exactly its grants: `SELECT` to read, `SELECT`, `INSERT`, `UPDATE` and `DELETE` to write, and the sequences those need; no `CREATE`. A grant may name another schema's table, such as `public.orders`. Each call runs on the agent's own connection, through a cursor, which uses the extended protocol so the server takes one statement, and is cancelled at 10 s; a temporary table it makes is dropped after it. The answers, the row and size caps and the hints stay as they are; `tables` reads Postgres's catalog and says which database it is. The URL's user needs `CREATEROLE`, as Supabase's `postgres` has.
5. **The `pages` service on Postgres**, with its queries written for both, through the coordinator's own connection.
6. **Backups.** On Postgres, `agentx server`'s backups hold `agentx/storage/` and not the database: the docs say to rely on the provider's, such as Supabase's.
7. **Tests** against a real Postgres: on this machine Homebrew's, or Supabase's image in Docker for Supabase's roles; in CI a Postgres service container, where the Postgres tests must run rather than be skipped.
8. **Docs** and **CHANGELOG** lines.

Not in this task: Supabase Auth, Storage and Realtime; moving a project's data between SQLite and Postgres; `pg_dump` in the backups. Existing projects copy the template's web changes by hand, as `upgrade-project` does not touch `web/`.

To check first: that `CREATEROLE` and the grants work as Supabase's `postgres` user, on Supabase's image. Not checked here: that a per-agent role connects through Supabase's session pooler; a direct connection always works.
