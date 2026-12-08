---
name: db
description: How to read and write the web app's database through the db service, on the tables the project gives you, with SQL. Read it before you read or change data of the project's web app, such as its users or an app's records.
metadata:
  version: 2
---

# The web app's database

The `db` service runs your SQL on the project's web app database, a SQLite file. You use only the tables the project's `agentx.json` grants you: some to read, some to read and write.

1. **See your tables first**, with route `tables`. It answers each table you may use, with `access`, `read` or `write`, and its `CREATE TABLE` statement, so you know its columns. `missing` lists the tables granted to you that the database does not have yet.
2. **Run one statement per call** with route `query`: `{"sql": "SELECT id, title FROM tasks WHERE done = ? ORDER BY id LIMIT 50", "params": [0]}`.
   - Put every value in `params`, never in the SQL text: a list for each `?`, or an object for each `:name`, such as `{"sql": "UPDATE tasks SET done = 1 WHERE id = :id", "params": {"id": 7}}`. A value is text, a number or `null`; write `true` and `false` as `1` and `0`.
   - A list of values goes as one parameter with JSON: `WHERE id IN (SELECT value FROM json_each(?))`, with `["[1, 2, 3]"]`.
   - A statement that returns rows, such as a `SELECT` or one with `RETURNING`, answers `{ rows }`, at most 1000. With `"more": true` there are more: page with `LIMIT` and `OFFSET`. Any other answers `{ changes, lastInsertRowid }`.
   - A blob comes as `{ "base64": "..." }`.
   - Read a `WITH` table by a column: `SELECT count(n) FROM r`, as `SELECT count(*) FROM r` is refused.
   - A statement that runs over 10 s is stopped: make it do less, such as with a `WHERE` on an indexed column or a `LIMIT`.
3. **What you may not do**, which the service refuses with SQLite's message:
   - Read or write a table you were not granted, even inside a subquery, a trigger or a foreign key's check.
   - Change the schema: `CREATE`, `ALTER`, `DROP`, an index or a view. The web app owns it, through its migrations.
   - `PRAGMA`, `ATTACH`, `BEGIN` and `COMMIT`, or more than one statement in a call. Each statement is its own transaction.
4. **When you need more**, a table you may not use or a new table or column, do not look for a way around: tell your developer (see `agentx-core-developer`), who grants a table in `agentx.json`, or adds a migration to the web app.

When a call says the web app has not made its database yet, tell your developer (see `agentx-core-developer`) to start the web app once.
