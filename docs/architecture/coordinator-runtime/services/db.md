# Database service

The `db` service runs an agent's SQL on the [web app](../../web-app.md)'s database, `agentx/storage/web/.app.db`, a SQLite file. Each agent reads and writes only the tables `agentx.json` grants it, and no agent changes the schema: the schema is the web app's migrations, checked in. So an agent and the web app work on the same data, such as an app's records, and an agent never sees a password hash or a session.

The code is `src/coordinator-runtime/services/db/`. The model's instructions are the [`db` skill](../../../../src/agent-runtime/pi/pi-package/skills/db/SKILL.md). The model calls a route with its [`service` tool](../../agent-runtime/pi-package.md#services), and a workflow with [`ctx.service`](../../agent-runtime/workflows.md#the-script), such as `ctx.service("db", "query", { sql: "SELECT id, title FROM tasks WHERE done = ?", params: [0] })`.

## Grant a table

1. Make the table in a migration of the web app, in `web/db/migrations/` ([web app](../../web-app.md)), and start the web app, which runs it.
2. Name it for the agent under `services.db.agents` in `agentx.json`, in `read` or in `write` ([config](#config)).
3. Start `agentx serve` again. When a grant is wrong, it logs `Service "db" is off` and why.

## Config

`services.db` in [`agentx.json`](../runtime.md#agentxjson):

```json
"db": {
	"agents": {
		"main": { "read": ["web_user", "customers"], "write": ["tasks"] }
	}
}
```

| Key | Default | Meaning |
|---|---|---|
| `agents` | `{}` | The agents that use the database, by name. A new project has none, and `agentx init-agent` adds none |
| `agents.<agent>.read` | `[]` | The tables the agent may read, each by its name. No pattern |
| `agents.<agent>.write` | `[]` | The tables it may read, insert into, update and delete from |

- **A name matches in any case**, as in SQLite: `Tasks` is `tasks`.
- **A table granted that is not there yet** is listed as missing by `tables`, and refused by `query`, until a migration makes it.
- **A wrong grant leaves the service off** for every agent ([a service that is off](services.md#how-the-coordinator-runs-a-service)): a table whose name starts with `web_`, but `web_user` in `read`; one whose name starts with `sqlite_`; a list of the wrong shape; or an agent the coordinator does not run. The web app's `web_` tables hold its sessions, password hashes, groups and pages, so no agent reads them or writes them through this service; `web_user` says who the users are. An agent makes pages through the [pages service](pages.md).

## Routes

Each is an `agent` route, under `/services/db/`. A call the service refuses answers 400 with why.

| Route | Body | Answers |
|---|---|---|
| `tables` | nothing | `{ tables, missing }`. `tables`: each table the agent may use that the database has, with its `name`, `access`, `read` or `write`, and `sql`, its `CREATE TABLE` statement. `missing`: the names granted that it does not have |
| `query` | `sql`, one statement; `params`, a list for each `?` or an object for each `:name`, `@name` or `$name` | `{ rows }` for a statement that returns rows, such as a `SELECT` or one with `RETURNING`, at most 1000 and 32 MB of JSON, with `more: true` when there are more; else `{ changes, lastInsertRowid }` |

A value in `params` is text, a number or `null`. In an answer, a whole number past 2^53 is its digits as text, and a blob is `{ base64 }`.

## How it works

**The file** is the web app's: it makes it and runs its migrations when it starts. Until it is there, every call answers 400: the web app has not made its database yet, and a person starts it once.

**A process per call, one at a time.** Each call runs in a process of its own, `run-sql.ts`, in the queue of [the web app's database](services.md#the-web-apps-database), which the pages service's writes share. A call that runs over 10 s is killed, and answers 400: the statement ran over 10 s and was stopped. Each statement is a transaction of its own.

**The connection** of a `query` has SQLite's defensive mode, which keeps a statement from corrupting the file. Its length limit is 16 MB: no text or blob a statement makes or reads is larger, so a value such as `zeroblob(1e9)` cannot fill the process's memory. `tables` opens the file read-only.

**The authorizer.** SQLite asks it about each part of a statement as it compiles it, and refuses the statement when it says no. A `query`'s connection has one, for the grant of the agent that calls. It allows:

| Part | When |
|---|---|
| A query, a `WITH RECURSIVE` and a function | Always. A function cannot load an extension: SQLite has them off |
| Reading a column | Of a table the agent may read, or of `json_each` and `json_tree`, which read only the value they are given |
| An insert, an update or a delete | In a table the agent may write |

Everything else is refused: a schema change (`CREATE`, `ALTER`, `DROP`, an index, a view, a trigger), a pragma, `ATTACH`, `VACUUM`, `ANALYZE`, and `BEGIN`, `COMMIT` and savepoints, so each statement is a transaction of its own. A refused read of a column anywhere in the statement, such as in a subquery or in an `INSERT ... SELECT`, refuses the whole of it, and `sqlite_schema` is a table no grant names. The answer to a refusal names the tables the agent may use, and says that another table or a schema change is for the project's developer.

**One statement.** SQLite compiles only the first statement of a text and leaves the rest. So what follows it may hold only spaces, comments and semicolons; else the call is refused before anything runs.

## Limits

- **The grants hold against an agent's calls** to the service, not against an agent that sets out to open the file itself ([an agent runs as the coordinator's OS user](services.md#limits)).
- **What SQLite does for a statement is held to the agent's grant**: a trigger's work, and a foreign key's check or action. An insert into a table whose foreign key names `web_user` needs `web_user` in `read`. A delete from a table that another table's foreign key names needs that table too. A trigger that writes a table the agent may not write refuses the statement that fires it.
- **10 s a call.** A statement that needs longer is stopped every time: make it do less, such as with a `WHERE` on an indexed column.
- **An agent's slow write delays the web app's.** A write holds the write lock while it runs, up to 10 s, so a person's sign-in or save waits for it, and then gets the lock in [the pause](services.md#the-web-apps-database). Checked with two slow writes back to back, from one agent or two: the web app's write waits for the first only, not for both.
- **The agents' calls wait for each other**, and for the pages service's writes. Each slow call ahead of one delays it, by up to 10 s and the pause, so a call behind a dozen slow ones can outlast the [120 s an agent gives a call](../../contract.md#a-call-to-the-coordinator) and fail on the agent's side, though it still runs.
- **1000 rows and 32 MB of JSON a call.** Page a larger result with `LIMIT` and `OFFSET`. A single row over 32 MB is refused.
- **No value over 16 MB**, even one the web app wrote: a query that reads one is refused.
- **A `WITH` table must be read by a column.** SQLite names to the authorizer a table a query reads no column of, such as `r` in `SELECT count(*) FROM r`, without saying it is a `WITH` table, so the authorizer refuses it unless it is granted, and the answer says to read it by a column. `SELECT count(n) FROM r` works.
- **No blob goes in**, as `params` are JSON; one comes out as base64.
- **No transaction spans two calls.** A change that must be whole is one statement, such as an `INSERT ... SELECT` or an `UPDATE` with a subquery.
