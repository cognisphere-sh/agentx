---
name: db
description: How to read and write the web app's database through the db service, on the tables the project gives you, with SQL. Read it before you read or change data of the project's web app, such as its users or an app's records.
metadata:
  version: 4
---

# The web app's database

The `db` service runs your SQL on the project's web app database: a SQLite file, or Postgres. You use only the tables the project's `agentx.json` grants you: some to read, some to read and write, some to update only a few columns of. Or you read every table but the web app's own, which hold sign-in and access, `web_user` aside, which says who the users are.

1. **See your tables first**, with route `tables`. It answers `database`, `sqlite` or `postgres`, whose SQL you write, and each table you may use, with `access`, `read` or `write`, `update`, the only columns you may update when it has it, and its `CREATE TABLE` statement, so you know its columns. `missing` lists the tables granted to you that the database does not have yet. On Postgres, a table of another schema has its whole name, such as `public.orders`.
2. **Run SQL** with route `query`: `{ "sql", "params"?, "expect"? }` for one statement. Put every value in `params`, never in the SQL text. A value is text, a number or `null`; write `true` and `false` as `1` and `0`.

   | | SQLite | Postgres |
   |---|---|---|
   | A value | `?`, with `"params": [0]`, or `:name`, with `"params": {"name": 0}` | `$1`, `$2`, with `"params": [0]` |
   | A list of values, as one parameter with JSON | `WHERE id IN (SELECT value FROM json_each(?))`, with `["[1, 2, 3]"]` | `WHERE id IN (SELECT value::int FROM json_array_elements_text($1::json))`, with `["[1, 2, 3]"]` |
   | A JSON column's field | `data ->> '$.name'` | `data ->> 'name'` |
   | A new row's id | `lastInsertRowid` in the answer | `INSERT ... RETURNING id` |

   - A statement that returns rows, such as a `SELECT` or one with `RETURNING`, answers `{ rows }`, at most 1000 a call. With `"more": true` there are more: page with `LIMIT` and `OFFSET`. Any other answers `{ changes }`, with `lastInsertRowid` on SQLite.
   - A blob comes as `{ "base64": "..." }`. On Postgres a `numeric` comes as text.
   - On Postgres, a name that `CREATE TABLE` shows in double quotes, such as `"emailVerified"` of `web_user`, keeps them in your SQL: without, it is taken in lower case.
   - On SQLite, read a `WITH` table by a column: `SELECT count(n) FROM r`, as `SELECT count(*) FROM r` is refused.
   - A call that runs over 10 s is stopped: make it do less, such as with a `WHERE` on an indexed column or a `LIMIT`.
3. **A change of several writes is one call**: `{ "statements": [{ "sql", "params"?, "expect"? }, ...] }`, at most 20, run in order as one transaction, all or none. It answers `{ "results": [...] }`, one answer each. Any error, refusal or failed check undoes all of it, and the answer starts with the statement's index, such as `statements[1]: ...`.
   - **`expect` is a check** that undoes the call when it fails: `{ "changes": n }` for a write, `{ "rows": n }` or `{ "minRows": n }` for a statement that returns rows.
   - **Check and write in one step** with a conditional write and its check, so nobody changes the row in between: `UPDATE tasks SET status = 'done' WHERE id = $1 AND status = 'open'` with `"expect": { "changes": 1 }` changes nothing when the task was no longer open.
4. **What you may not do**, which the service refuses with the database's message:
   - Read or write a table you were not granted, even inside a subquery or a function, or, on SQLite, a trigger or a foreign key's check. Update a column `update` does not list.
   - Read a view, unless it is granted by its name.
   - Change the schema: `CREATE`, `ALTER`, `DROP`, an index or a view. The web app owns it, through its migrations.
   - `BEGIN` and `COMMIT`, or more than one statement in one `sql`: the service makes the transaction. Nor `PRAGMA` and `ATTACH` on SQLite, nor `SET`, `DO`, `CALL`, `COPY` or `LISTEN` on Postgres.
5. **A change with the app's rules**, such as completing a task, is one of the web app's operations when it has one: call it through the `api` service's `web` API (see the `api` skill), not with SQL, so the app's rules hold.
6. **When you need more**, a table you may not use or a new table or column, do not look for a way around: tell your developer (see `agentx-core-developer`), who grants a table in `agentx.json`, or adds a migration to the web app.

When a call says the web app has not made its database yet, tell your developer (see `agentx-core-developer`) to start the web app once.
