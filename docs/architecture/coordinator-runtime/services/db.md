# Database service

The `db` service runs an agent's SQL on the [web app](../../web-app.md)'s database: the SQLite file `agentx/storage/web/.app.db`, or Postgres, such as Supabase's ([which one](../../web-app.md#the-database)). Each agent reads and writes only the tables `agentx.json` grants it, or reads every table but the private ones, and no agent changes the schema: the schema is the web app's migrations, checked in. So an agent and the web app work on the same data, such as an app's records, and an agent never sees a password hash or a session.

The code is `src/coordinator-runtime/services/db/`. The model's instructions are the [`db` skill](../../../../src/agent-runtime/pi/pi-package/skills/db/SKILL.md). The model calls a route with its [`service` tool](../../agent-runtime/pi-package.md#services), and a workflow with [`ctx.service`](../../agent-runtime/workflows.md#the-script), such as `ctx.service("db", "query", { sql: "SELECT id, title FROM tasks WHERE done = ?", params: [0] })`.

## Grant a table

1. Make the table in a migration of the web app, in `web/db/migrations/` ([web app](../../web-app.md)), and start the web app, which runs it.
2. Name it in the agent's block for the service in `agentx.json`, `agents.<agent>.services.db`, in `read`, `write` or `update`, or give the agent `"read": "*"` ([config](#config)).
3. Start `agentx serve` again. When a grant is wrong, it logs `Service "db" is off` and why. On Postgres, the URL's user needs `CREATEROLE`, as Supabase's `postgres` has, to make the agents' roles ([on Postgres](#on-postgres)).

## Config

Each agent's grant is [its block](services.md#an-agents-blocks) for the service in [`agentx.json`](../runtime.md#agentxjson):

```json
"agents": {
	"main": { "services": { "db": { "read": ["web_user", "customers"], "write": ["notes"], "update": { "tasks": ["title", "notes"] } } } },
	"manager": { "services": { "db": { "read": "*" } } }
},
"services": {
	"db": {}
}
```

| Key | Default | Meaning |
|---|---|---|
| `agents.<agent>.services.db` | none | The agent's grant. An agent without one uses no table, and `agentx init-agent` writes none |
| `agents.<agent>.services.db.read` | `[]` | The tables the agent may read, each by its plain name: letters, digits and `_`, starting with a letter or `_`, with no quotes or spaces. No pattern. On Postgres, a name is a table of the web app's schema, `agentx`, and another schema's is `schema.table`, such as `public.orders`. Or `"*"`: every table but [the private ones](#the-private-tables) |
| `agents.<agent>.services.db.write` | `[]` | The tables it may read, insert into, update and delete from, each by its name: never `"*"` |
| `agents.<agent>.services.db.update` | `{}` | The columns it may update, by table, such as a task's title and never its status. It may read those tables. An insert and a delete are a whole table's, in `write` |

- **A name matches in any case**, as SQLite does, and Postgres for a name made without quotes: `Tasks` is `tasks`. So does a column's.
- **`"*"` is every table there is at each call**, but the private ones: on SQLite each table of the file, never a virtual table, such as an FTS5 index, or the shadow tables that hold its data; on Postgres each table of the `agentx` schema, never a view, and never another schema's, such as `public.orders`. A table a migration makes is read from the agent's next call, with no restart.
- **A table or a column granted that is not there yet** is refused by `query` until a migration makes it; `tables` lists such a table as missing.
- **A wrong grant leaves the service off** for every agent ([a service that is off](services.md#how-the-coordinator-runs-a-service)): a name that is not plain; a private table; `"*"` in a list, such as `["*"]`, or in `write`; a table in both `write` and `update`; a list of the wrong shape; or a grant of an agent the coordinator does not run. On Postgres, the service checks the table Postgres finds by the name too, and logs and leaves out a private one, which `tables` then does not list. An agent makes pages through the [pages service](pages.md).

### The private tables

No grant reaches them, not even `"*"`: `sqlite_` tables, SQLite's own; Postgres's own schemas, `pg_` and `information_schema`; and every table of the web app's whose name starts with `web_`, but `web_user`, which `read` may name and `"*"` reads, and nothing writes. The web app's `web_` tables hold its sessions, password hashes, groups, pages and migrations; `web_user` says who the users are. One rule in `grants.ts` checks a grant when the service starts, each SQLite statement in the authorizer, and each table on Postgres before it is granted.

## Routes

Each is an `agent` route, under `/services/db/`. A call the service refuses answers 400 with why.

| Route | Body | Answers |
|---|---|---|
| `tables` | nothing | `{ database, tables, missing }`. `database`: `sqlite` or `postgres`. `tables`: each table the agent may use that the database has, with its `name`, `access`, `read` or `write`, `update`, the columns it may update, when `update` grants it some, and `sql`, its `CREATE TABLE` statement: SQLite's own, or on Postgres one made from its catalog, with the columns, their types and defaults, and the keys and checks. `missing`: the names granted that it does not have |
| `query` | One statement: `sql`; `params`: on SQLite a list for each `?` or an object for each `:name`, `@name` or `$name`; on Postgres a list for `$1`, `$2` and on; and `expect`, [a check](#a-check). Or several: `statements`, a list of at most 20 of those, which run in order as one transaction | For one statement, `{ rows }` for a statement that returns rows, such as a `SELECT` or one with `RETURNING`, with `more: true` when there are more; else `{ changes }`, with `lastInsertRowid` on SQLite: on Postgres, `RETURNING id` gives an id. For `statements`, `{ results }`, one of those each. At most 1000 rows and 32 MB of JSON a call, of all its statements |

A value in `params` is text, a number or `null`. In an answer, a whole number past 2^53 is its digits as text, and a blob, or a `bytea`, is `{ base64 }`. On Postgres, a `numeric` is text, a date or a time is as Postgres writes it, and `json` is JSON.

### A check

`expect` on a statement is what it must do, or the call is undone: `{ "changes": n }`, the rows a write changes; `{ "rows": n }`, the rows a read answers, and no `more`; or `{ "minRows": n }`, at least that many. A check counts the rows of the answer, so with `more` they are what the caps left room for. A statement that answers rows takes `rows` or `minRows`, and one that answers changes takes `changes`.

A check and the write that depends on it stay one step as a conditional write with its check: `UPDATE tasks SET status = 'done' WHERE id = $1 AND status = 'open'` with `expect: { changes: 1 }` fails, and changes nothing, when someone closed the task first.

**Undone whole.** Any error, refusal or failed check in `statements` rolls back all of them, and the answer starts with the statement's index, such as `statements[1]: The check { "changes": 1 } failed: it changed 0. Nothing of the call was committed.` A refusal of the whole call names none: one past [10 s, or on Postgres 64 MB as the server sends it](#limits), on Postgres a large object ([on Postgres](#on-postgres)), or a `COMMIT` that fails, such as on a deferred foreign key. A check on a single `sql` undoes that statement, and its refusal names none.

## How it works

The database is the web app's, as `database` in `agentx.json` names it: the service never makes it. A call is one transaction, on either: its one statement, or its statements in order.

### On SQLite

**The file** is the web app's: it makes it and runs its migrations when it starts. Until it is there, every call answers 400: the web app has not made its database yet, and a person starts it once.

**A process per call, one at a time.** Each call runs in a process of its own, `run-sql.ts`, in the queue of [the web app's database](services.md#the-web-apps-database), which the pages service's writes share. A call that runs over 10 s, of one statement or several, is killed, and answers 400: the call ran over 10 s and was stopped. SQLite rolls back what it had not committed.

**The connection** of a `query` has SQLite's defensive mode, which keeps a statement from corrupting the file. Its length limit is 16 MB: no text or blob a statement makes or reads is larger, so a value such as `zeroblob(1e9)` cannot fill the process's memory. `tables` opens the file read-only. With `"*"`, the process reads the file's tables as it opens it, so a table a migration made since the last call is among them.

**The transaction.** A single `sql` with no check commits alone. `statements`, or a statement with a check, run between `BEGIN IMMEDIATE`, which takes the write lock first, so no write of the web app's comes between a check and its write, and `COMMIT`, which only the service sends. For an agent whose grant writes nothing, a plain `BEGIN`: its statements read one snapshot, as the file is in WAL mode, and take no lock that a write waits for. A refusal closes the file with the transaction open, which rolls it back.

**The authorizer.** SQLite asks it about each part of a statement as it compiles it, and refuses the statement when it says no. A `query`'s connection has one, for the grant of the agent that calls, set after the service's `BEGIN`. It allows:

| Part | When |
|---|---|
| A query, a `WITH RECURSIVE` and a function | Always. A function cannot load an extension: SQLite has them off |
| Reading a column | Of a table the agent may read, or of `json_each` and `json_tree`, which read only the value they are given |
| An insert or a delete | In a table the agent may write |
| An update | Of a column of a table the agent may write, or of one `update` grants it: SQLite names the column an update sets |

Never a [private table](#the-private-tables). Everything else is refused: a schema change (`CREATE`, `ALTER`, `DROP`, an index, a view, a trigger), a pragma, `ATTACH`, `VACUUM`, `ANALYZE`, and `BEGIN`, `COMMIT` and savepoints. A refused read of a column anywhere in the statement, such as in a subquery or in an `INSERT ... SELECT`, refuses the whole of it, and `sqlite_schema` is a table no grant names. A view is read only when its own name is granted, as SQLite asks for the view's columns as well as its tables', so `"*"`, which names tables only, reads none. The answer to a refusal names the tables the agent may use, and says that another table or a schema change is for the project's developer.

**One statement in each `sql`.** SQLite compiles only the first statement of a text and leaves the rest. So what follows it may hold only spaces, comments and semicolons; else the call is refused before anything runs.

### On Postgres

**A role per agent.** At each start of `agentx serve`, the service, as the URL's user, gives each agent with a grant a login role of its own (`pg-roles.ts`), and drops those of agents no longer there. A role's name is `agentx_<a hash of the database's name>_<agent>`, so two projects on one server keep theirs apart; one longer than Postgres's 63 bytes is cut, with a hash of the agent's name. The service makes the role when it is missing, or takes back all it had, its privileges and what it made (`DROP OWNED BY`, which Postgres lets only a member of the role run, so the URL's user becomes one). Then it gives the role a new random password, which only the coordinator's memory holds, sent as SCRAM's verifier, so no log of the server's has it, and grants it:

| What | Which |
|---|---|
| `USAGE` | On `agentx`, and on the schema of each table granted |
| `SELECT` | On each table to read; with `"*"`, on each table of `agentx` but the private ones, by its name, never `ON ALL TABLES`, and no view: a view reads with its owner's rights, so one over a private table would open it |
| `SELECT`, `UPDATE (columns)` | On each table `update` names, for the columns it has |
| `SELECT`, `INSERT`, `UPDATE`, `DELETE` | On each table to write, and `USAGE` on its sequences, such as a `serial` column's |
| Settings | `statement_timeout` 10 s, `lock_timeout` 5 s, `search_path` `agentx` |

Nothing else: no `CREATE` on any schema, so no schema change. A table that the database has not yet, or a column of `update` that its table has not yet, is granted at the agent's next call once a migration has made it; and with `"*"`, so is each new table of `agentx`, which one query at each call finds. A database that does not answer as `agentx serve` starts, such as one still starting, leaves the service on: it logs why, and makes the roles at the next call, which answers 503 until the database answers ([on Postgres](services.md#the-web-apps-database)), one try at a time. A URL's user without `CREATEROLE`, or a login the database refuses (SQLSTATE class 28), such as a wrong password, is the project's to fix, and the service does not try again: found as `agentx serve` starts, it leaves the service off, and says why; found at a call, as the database did not answer at the start, that call and every one after answer 503 with why, and that a person fixes it, then starts `agentx serve` again. With no agent's grant, as in a new project, the service makes no connection.

**A call** runs on a pool of the agent's own connections (`pg-sql.ts`), as its role, so the database itself holds it to its grant, in a subquery, a function or `query_to_xml` as anywhere, but a `SECURITY DEFINER` function ([limits](#limits)); and it cannot become another role. The service sends only statements whose first word, after comments, white space and opening parentheses, is `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `WITH`, `VALUES` or `TABLE`: it checks every statement of a call before it sends any, and refuses the call for any other, such as `BEGIN`, `COMMIT`, `SET`, `DO`, `CALL`, `EXPLAIN`, `COPY` or `LISTEN`, as a `DO` block could catch the deadline's cancel and run on, and a `COMMIT` would commit the statements ahead of it. Each call is a transaction the service opens. Each statement goes with the extended protocol, which takes one statement only, and its rows come through a cursor of its own, in one read of 1001 at most, one past the cap. It rolls back and refuses a statement that Postgres reports as another command than `SELECT`, `INSERT`, `UPDATE`, `DELETE` or `MERGE`, and, asked once before the commit, a call that made a large object, which would stay outside any table; it commits the rest. Then `DISCARD ALL` resets the connection, so nothing a statement set outlives its call: a temporary table, a setting such as one `set_config` made, an advisory lock.

**The deadline.** The server stops a statement at 10 s, by the role's `statement_timeout`. Postgres reads the setting anew at each read of a cursor, which is why the rows come in one read: so a statement that sets it to 0 does not lift it for itself. A statement may lift it for the rest of the transaction, so before each statement after the first the service sets it again to what is left of the call's 10 s: the server stops the call at 10 s as a whole. A call still running at 11 s, or whose rows pass 64 MB as they come, such as one huge value, the service ends: `pg_terminate_backend`, so the server rolls it back, unless it had committed, and frees its locks, then the connection. When the end comes as the call commits, it answers that whether its change was made is not known, so the agent reads before it writes again. Neither stops a statement inside a built-in that never checks for a cancel, such as the distance between two long paths: it runs until it is done, holding its locks, whether `agentx serve` runs or not.

**No queue.** Postgres locks rows, not the database, so the calls run side by side, each agent's and the web app's. A statement waits 5 s at most for another's lock, then fails.

**`tables`** reads Postgres's catalog on the service's own connection, as the URL's user.

## Limits

- **The grants hold against an agent's calls** to the service, not against an agent that sets out to open the file, or to read the URL, itself ([an agent runs as the coordinator's OS user](services.md#limits)).
- **10 s a call**, of all its statements. A statement that needs longer is stopped: make it do less, such as with a `WHERE` on an indexed column. On Postgres, but for one inside a built-in that never checks for a cancel ([the deadline](#on-postgres)).
- **1000 rows and 32 MB of JSON a call**, of all its statements: once the answer is full, a statement after answers `{ rows: [], more: true }`. Page a larger result with `LIMIT` and `OFFSET`. A single row over 32 MB is refused, and on Postgres so is a call whose rows, at most 1001 a statement, pass 64 MB as the server sends them.
- **At most 20 statements a call.**
- **No blob goes in**, as `params` are JSON; one comes out as base64.
- **No transaction spans two calls.** A change that must be whole is one call, of one statement or several.
- **No row grants**: a grant is a table's, or an update's columns. SQLite's authorizer cannot see rows, so Postgres's row security is not used either, and both behave alike.

On SQLite:

- **What SQLite does for a statement is held to the agent's grant**: a trigger's work, and a foreign key's check or action. An insert into a table whose foreign key names `web_user` needs `web_user` in `read`. A delete from a table that another table's foreign key names needs that table too. A trigger that writes a table the agent may not write refuses the statement that fires it.
- **An agent's slow write holds up the web app.** A write holds the write lock while it runs, up to 10 s. A write of the web app's that comes meanwhile, such as a person's sign-in or save, waits for it, and so does the web app's whole process, as `node:sqlite` waits for a lock without giving its thread back: every request waits, not only that write. The write then gets the lock in [the pause](services.md#the-web-apps-database). Checked with two slow writes back to back, from one agent or two: the web app's write waits for the first only, not for both.
- **`statements`, or a statement with a check, of an agent that may write hold the write lock from the start**, even when they only read, as `BEGIN IMMEDIATE` takes it: a slow one holds up the web app as a slow write does.
- **A column grant does not hold against a conflict's `REPLACE`.** `UPDATE OR REPLACE`, or an update of a column whose `UNIQUE` says `ON CONFLICT REPLACE`, deletes the other row that has the value, and SQLite does not ask the authorizer about that delete. So an agent that may update a column of a unique key may delete a row that clashes with its update: keep such a column out of `update`, or put its table in `write`. Postgres has no `REPLACE`.
- **The agents' calls wait for each other**, and for the pages service's writes. Each slow call ahead of one delays it, by up to 10 s and the pause, so a call behind a dozen slow ones can outlast the [120 s an agent gives a call](../../contract.md#a-call-to-the-coordinator) and fail on the agent's side, though it still runs.
- **No value over 16 MB**, even one the web app wrote: a query that reads one is refused.
- **A `WITH` table must be read by a column.** SQLite names to the authorizer a table a query reads no column of, such as `r` in `SELECT count(*) FROM r`, without saying it is a `WITH` table, so the authorizer refuses it unless it is granted, and the answer says to read it by a column. `SELECT count(n) FROM r` works.
- **A virtual table cannot be queried**, such as an FTS5 index, even when `read` names it: the authorizer refuses what the table runs inside.

On Postgres:

- **A foreign key's check and action run as the table's owner**, not the agent: an insert into a table whose key names `web_user` needs no grant of `web_user`, and a delete cascades into, or sets null in, a table the agent may not write. A trigger runs as the agent, unless its function is `SECURITY DEFINER`.
- **A column grant does not hold against a `BEFORE` trigger.** Postgres checks the columns an `UPDATE` sets, not what a trigger changes in the new row: an agent's update of a column it may update also changes a column the web app's trigger sets.
- **What Postgres gives `PUBLIC`, the role has too**: reading the catalog, a temporary table, gone after the call, `pg_notify`, any function in a schema `PUBLIC` may use, and an advisory lock for the call, such as the web app's [migration lock](../../web-app.md#migrations), so one call can delay the web app's start by up to 10 s.
- **`pg_logical_emit_message`**, which `PUBLIC` may run, lets any role write WAL that outlives the call, even one that is refused.
- **Many notifications make a long commit.** A statement that queues many, with `pg_notify`, can make its commit run past the deadline, holding its locks: seen on Postgres 15; on Supabase's image the same statement was quick.
- **A refused large object still takes disk.** Its data is written before the rollback, and takes disk until vacuum reuses it: the files do not shrink.
- **A `SECURITY DEFINER` function runs as its owner**, past the agent's grant, and `PUBLIC`, so every agent, may run a function unless its owner revokes it. At each start the service logs each one outside `pg_catalog` that an agent's role may run, with the `REVOKE EXECUTE ... FROM PUBLIC` for a migration: on the function, or the procedure, when the role may call it by name, in a schema it may use, or through an operator in such a schema, or a cast; on the aggregate, when an aggregate in such a schema runs it, as an aggregate's functions run with its owner's right to. It revokes nothing itself, and logs no other way to one, such as a domain's `CHECK`, a default or an index's expression: a migration that makes a `SECURITY DEFINER` function revokes `EXECUTE` on it from `PUBLIC`. Supabase's image has none a new role may run.
- **A `SELECT ... INTO` a temporary table** runs, as Postgres reports it as a `SELECT`, and its table is gone after the call.
- **The rule on the web app's `web_` tables is on the name** that `agentx.json` grants: a view over them that it names reads them. On Supabase, a table of Supabase's own schemas that the URL's user may grant, such as `vault.secrets`, is granted when named.
- **A grant is the table's, not its name's.** A table a migration renames to a `web_` name keeps what an agent was granted on it, by its old name or by `"*"`, until the next start of `agentx serve` takes back all the role had.
- **Reading a table reads its children's rows**: those of a table that inherits it, and of its partitions. So a grant of a table, by its name or by `"*"`, reads the rows of a `web_` table that a migration makes its child or its partition.
- **`dblink`, when installed**, connects a role that is no superuser only with a password, and an agent has none: checked on Postgres 15 with it in `public`, and on Supabase's image, where it is in `extensions`, which a new role cannot use.
- **A table the URL's user may not grant**, as it neither owns it nor has it `WITH GRANT OPTION`, is left out of the grant, and the service logs it.
- **One `agentx serve` per database.** Each start gives the roles new passwords, and drops those of agents it does not run, so a second coordinator on the same database, such as `agentx dev` against the server's, fails the first's calls until the first starts again.
- **A direct connection.** The service needs one: the roles log in at the URL's host, and were not checked through a pooler, such as Supabase's session pooler, which names a user `<role>.<project>`.
- **With no agent's grant**, as in a new project, the service does not connect, so the roles of agents granted before stay, with their grants, and a password no coordinator holds, until a start that grants one.
