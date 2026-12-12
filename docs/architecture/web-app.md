# Web app

`web/` is the project's Next.js app. A new project's app has sign-in, a launcher of apps, and a Settings app where an admin adds users, puts them in groups and grants apps to each group or user, and signs the project in to model providers. It shows the pages agents make, at `/pages/<id>`. Its data is in one database, the SQLite file or Postgres, such as Supabase's ([the database](#the-database)), which the agents reach through the [`db` service](coordinator-runtime/services/db.md), and its files are in the agents' bucket. An agent changes its data with the app's own rules through its [operations](#operations), and calls its [API routes](#an-api-route-for-agents), through the [`proxy` service](coordinator-runtime/services/proxy.md#the-web-api). Each app, such as Orders, builds its own pages: there is no shared shell but the one around an agent's page.

The code is `templates/project/web/`, which `agentx init-project` copies ([the project](cli.md#the-project)).

## Use it

### The first admin

```sh
pnpm create-admin     # in the project's root or in web/
```

It asks for a name, an email and a password, twice, and hides the password. It brings the database up to date, then makes the admin, in the database `AGENTX_DATABASE_URL` names in `agentx/.env` or the environment ([which](#the-database)). It refuses an email a user has already. With input piped in, it reads the four answers as lines, such as `printf 'Ada\nada@example.com\n<password>\n<password>\n' | pnpm create-admin`. Run it again for another admin, or when no admin can sign in.

### Sign in, and add a user

1. Open the app, such as `http://localhost:3000` under `agentx dev`. It goes to `/login`.
2. Sign in. The launcher shows a tile for each app you may open.
3. Open **Settings**, then **Users**, then **New user**. Give a name, an email, a password of 8 characters or more, and tick their groups and their own apps, or **Admin**.
4. Give them the password yourself. There is no sign-up, no email and no "forgot password".

On a user's page an admin changes their name, email, role, groups and own apps, sets a new password, and deactivates or reactivates them. An admin cannot remove their own admin role, or deactivate themselves.

### Groups, and a user's own apps

A user opens an app one of their groups is granted, or one ticked on their own page, besides their groups'. An admin opens every app, and sees every agent's page, whatever their groups.

- **Settings › Groups › New group**: a name, its members and its apps. The group's id is made from the name, such as `sales-team` for "Sales team": lowercase letters `a` to `z`, digits and dashes, 48 at most. The form shows it before the group is made. A name whose id another group has is refused, as is one with no letter or digit.
- **A group's page** changes its name, members and apps. The id never changes: agents name the group by it, for a [private page](#agent-pages).
- **Deleting a group** asks first. Its members lose the apps it opens, and a private page that named only it is seen by admins only.

### Models and logins

**Settings › Models** is the project's logins to model providers, which every agent uses, and the models agents may run on. A project starts with no login, so this is where an admin first signs it in ([logins](cli.md#logins)).

- **Default model**: one of those enabled, for an agent whose own model is not ([which model an agent runs on](contract.md#agentjson)).
- **A card per provider** that Pi signs in to, those signed in first, with a search. It says whether the project is signed in, and has **Sign out**, or a button for each way in: with an account, such as ChatGPT, Codex or OpenRouter, or with a key, such as Vercel AI Gateway.
- **A sign-in** shows Pi's steps in the card: a link to open, a device code, a box for a key, a choice. A sign-in with an account opens a page that comes back to the machine agentx runs on. On a server, the browser then ends on a page that does not load: copy its whole address into the box the card shows. **Cancel** stops it.
- **Models (n)** opens the provider's models, as Pi lists them, in a list that scrolls, with a search. A box ticked enables a model; the default cannot be unticked. An id the provider does not list, such as a new model, is typed in the search and enabled with the button under the list: it is added on that machine only ([models and logins](coordinator-runtime/runtime.md#models-and-logins)).

A change reaches each agent's next session. It is saved in `agentx.json`, so on a server, commit it.

**The Settings frame** is a side bar on a wide screen, which folds to its icons and stays so (a cookie, `sidebar`), with the account and the theme at its foot; on a phone, a bar at the bottom, whose **More** opens the rest.

### Add an app

1. Make its folder under `web/app/`, such as `web/app/orders/`.
2. Add it to `apps` in `web/app.config.ts`: `id`, `name`, `href`, `icon` (the path data of a 24 by 24 icon, such as from lucide.dev), and `adminOnly` when only admins open it. Its tile and its checkbox in the forms of a group and a user follow.
3. Check access in each of its pages, server actions and route handlers with `await requireApp("orders")` from `web/lib/access.ts`. A server action is a public endpoint: the check on the page does not cover it.

Never change an app's `id` once a group or a user has it: the grants are kept by it.

### The theme and the brand

- **Colours, font, radii, shadows**: `web/app/theme.css`, for light and dark. It is the only file with colour values; `web/app/globals.css` and the agents' pages use its tokens. Its dark values are there twice: for a person who picked dark, and for the system's dark when they picked nothing.
- **The rules every page has**, the app's and the agents' alike, such as the focus ring and a ticked checkbox: `web/app/base.css`.
- **Name and logo**: `brand` in `web/app.config.ts`. The logo is a file in `web/public/`, such as `"/logo.svg"`; without one, the name's first letter stands in.

The theme follows the system until a person picks light or dark with the button in the header. Their browser keeps the choice in the cookie `theme`, which the server reads (`lib/theme.ts`): it renders each page with `<html data-theme>` and that `color-scheme`, and with no choice `theme.css` follows the system through `prefers-color-scheme`. No script sets the theme, so the first frame is in the right one, an agent's page and its frame included. A page Next draws only once its script runs, the 403 of a private page or a 404 at a path with a dot, is blank in the right theme until then, by its `color-scheme`. Checkboxes are drawn from the tokens, and other native controls take `accent-color` and the theme's `color-scheme`.

### Add a table

1. Add a SQL file to `web/db/migrations/`, its name starting with the next number, such as `003-orders.sql`, in the SQL of the project's database. Do not start a table's name with `web_`.
2. Start the web app, which runs it.
3. To let an agent use it, grant it in `agentx.json` ([`db` service](coordinator-runtime/services/db.md#grant-a-table)).

A migration runs once and is never edited after: a change is a new file.

### Operations

An operation is a change with the app's own rules, such as completing a task, that only agents call, at `/api/ops/<group>/<name>`. `web/operations.ts` lists them, and their code is the app's, in `web/lib/`, so the people's pages and the agents run the same rules:

```ts
// web/operations.ts, in its list
"tracker/complete_task": {
	description: "Marks an open task done; a task done already is refused.",
	input: { type: "object", required: ["taskId"], properties: { taskId: { type: "integer" } } },
	run: ({ taskId }: { taskId: number }, caller) => completeTask(taskId, caller),
},
```

```ts
// web/lib/tracker.ts
import type { Caller } from "./agent-call.ts";
import { db } from "./db.ts";

export async function completeTask(taskId: number, caller: Caller) {
	await db.transaction([
		["UPDATE task SET status = 'done', done_by = ? WHERE id = ? AND status = 'open'", [caller.agent, taskId], { changes: 1 }],
		["INSERT INTO task_log (task_id, agent) VALUES (?, ?)", [taskId, caller.agent]],
	]);
	return { done: taskId };
}
```

- **`input`** is the JSON Schema of the body, which the route checks first, in the part it knows: `type`, `properties`, `required`, `enum` and `items`, with a `description` for the agent. An input it refuses answers 400, saying what is wrong, such as `input.taskId is missing.`
- **`run(input, caller)`** is async, and its value is the answer, as JSON. `caller` is the agent that calls ([an API route for agents](#an-api-route-for-agents)). Its writes are one `db.transaction()`, all or none, with no `await` inside ([the database](#the-database)).
- **A check and its write stay one step** as a conditional write with its `expect`, such as the `UPDATE` above with `{ changes: 1 }`: no one changes the row between them. A failed check undoes the transaction and answers 422, naming the statement.
- **A refusal** is `throw new OperationError("<why>")`, which answers 422 with its message. Any other error answers 500, and the log says why.
- **An agent** lists the operations it may call with `GET ops`, and calls one with its input as the body. `agentx.json` grants them to it as paths, such as `"ops/tracker/*"` ([the web API](coordinator-runtime/services/proxy.md#the-web-api)).

### An API route for agents

Any route below `/api/` can take an agent's call through the `proxy` service, such as one that takes a file. It checks the caller with `agentCaller(request)` from `web/lib/agent-call.ts`, as a page checks its user:

```ts
// web/app/api/reports/route.ts
import { agentCaller } from "../../../lib/agent-call.ts";

export async function POST(request: Request): Promise<Response> {
	const caller = agentCaller(request);
	if (!caller) return Response.json({ error: "Only an agent calls this." }, { status: 403 });
	const form = await request.formData();
	// ...
}
```

`caller` is `{ agent, thread, workflow? }`: the agent's name, which agentx proved, and the thread and the workflow its call names, which are its word, so a route trusts `agent` alone. A person's request has none, `null`. Each route checks it itself: `proxy.ts` only looks for a cookie or agentx's secret, and does not see a path that ends in an extension. Only paths below `/api/` take an agent's call; a page is for people.

### A public page

A page is private unless `publicPaths` in `web/app.config.ts` lists it:

```ts
export const publicPaths: string[] = ["/about", "/p/*"];
```

An entry is an exact path, or a prefix ending in `/*`, which matches whole segments: `/p/*` opens `/p` and `/p/x`, never `/private`. `/login`, `/api/auth/*` and `/api/health` are open whatever the list says. A public page may call `currentUser()` to show more to a person signed in. A server action a public page uses still checks access itself, as each one does.

### Agent pages

An agent makes a page with the [`pages` service](coordinator-runtime/services/pages.md), which says who sees a public, a private and a turned-off page. The web app shows it at `/pages/<id>`, read from the database at each visit, so it needs no rebuild:

- **A private page** sends someone signed out to sign in first. A signed-in user who may not see it gets "You may not see this page", with a 403, and not its title.
- **A page with a password** shows only a form for it, with the tab's title "Locked page", until the person enters it, in any case and with a space or a dash between its words. The form's **Remember it on this device for 30 days** keeps the page open in that browser for 30 days; without it, until the browser closes. Admins skip the form. A new password, or none, ends what every browser remembered.
- **A page turned off** is not found, as an id that never was, for everyone, admins too: the app's 404 page, which shows nothing of it, not even its title. Turned on again, it is back at the same link. `proxy.ts` answers it, a link followed within the app too, with the 404 page served whole.

A person sees the app's header, with the brand (back to the launcher when signed in), the page's title, the theme button and their menu, for a person signed in (a visitor of a public page gets no link to sign in), then a line "Made by the agent `<name>`, not part of the app", then the page. A form on the page sends its answers to one of the agent's webhooks, which gives the agent an event that says who had the page open.

**Settings › Pages** lists every page: its title (opens it; for a page turned off, only its title and path), its agent, who sees it (anyone with the link, and its password when it has one; or its groups, then its people, such as "Groups: Sales team · People: Bob Builder"), the webhooks it calls, whether it is on, and when it last changed. An admin deactivates or activates a page there. The agent that made it can activate it again.

**Add a template.** The templates are in `web/page-templates/` ([what a template is](coordinator-runtime/services/pages.md#how-it-works)). A new project has `default`: a centred column with the title as its heading. Copy it to `<name>.html`, change the layout, keep its `<head>` and its four placeholders, and say in its first HTML comment what it is for, its kit and how to call the agent: the agents read that comment. A comment at the top of a template is left out of the page's document. `{{theme}}` is `web/app/theme.css`, `web/app/base.css` and `web/page-templates/kit.css`, so every template has the app's tokens, light and dark, and the kit: cards, grids, stats, badges, callouts, tables and forms.

**Calling the agent.** A page calls the agent through a webhook. The agent makes it with the [`webhooks` service](coordinator-runtime/services/webhooks.md), and names it in the page's `webhooks` when it puts the page ([`pages`](coordinator-runtime/services/pages.md#routes)). A script in the page calls `window.agentx.webhook(name, data)`, with `data` any JSON value, or a `<form>` or `FormData`, sent as a form with its files. It answers a promise of `{ ok: true, event }` once the agent has the event, or rejects with the reason. A webhook made with `"respond": "workflow"` answers `{ ok: true, event, status, answer }` with what its workflow answered, so a page can show live data, such as on open ([an answer from its workflow](coordinator-runtime/services/webhooks.md#an-answer-from-its-workflow)). What the agent hears is the webhooks service's [`page`](coordinator-runtime/services/webhooks.md#routes) route. The page never holds the webhook's URL or a token: its call goes through the app, which checks the viewer. It is a page's one way to reach the agent; the frame stops the others it can ([the frame](#an-agents-page), [limits](#limits)).

### Files

The web app keeps its files in the agents' bucket, through `agentx serve`, so the bucket and the [`bucket` service](coordinator-runtime/services/bucket.md) must be set up, and `agentx serve` running. `web/lib/files.ts` has, on the server only:

| Function | Does |
|---|---|
| `uploadFile(file, { name, public? })` | Puts a file a person uploaded under `name`, and answers `{ name, bytes, url? }` |
| `putFile(path, { name?, public?, contentType? })` | Puts a file the app wrote in `agentx/storage/web/files/` (`filesDir`) |
| `fileUrl(name, { seconds?, agent? })` | A link that downloads the file until it expires ([`url`](coordinator-runtime/services/bucket.md#routes)), or `null` when there is none. With `agent`, the file is that agent's, for a preview |
| `listFiles(prefix?)` | The files, with `name`, `bytes` and `modified` |
| `deleteFile(name)` | Deletes one |

A file of the same name is replaced, so the code picks the name, such as `orders/<id>/<file's name>`. Upload in a server action that checks access, then puts the file:

```ts
"use server";
import { requireApp } from "../../lib/access.ts";
import { uploadFile } from "../../lib/files.ts";

export async function attach(orderId: string, form: FormData) {
	await requireApp("orders");
	const file = form.get("file") as File;
	await uploadFile(file, { name: `orders/${orderId}/${file.name}` });
}
```

- **A public file** has a lasting address, `url` in what `uploadFile` and `putFile` answer: keep it, and link to it.
- **A private file** gets a link from `fileUrl` each time a page renders, on the server. Never keep that link: it expires.
- **25 MB** is the largest file an upload takes, set in `web/next.config.ts`. A larger one fails the server action, and the file is not put.

## How it works

### The files

| File | Is |
|---|---|
| `app.config.ts` | The brand and the apps: the only list of apps |
| `lib/db.ts` | The database, SQLite or Postgres, behind one interface |
| `lib/storage.ts` | The web app's storage folder |
| `lib/auth.ts`, `lib/password.ts` | Better Auth's settings; the shortest password, which the forms use too |
| `lib/theme.ts`, `app/theme.css`, `app/base.css` | The theme picked; the tokens; the rules the app's pages and the agents' share |
| `lib/form.ts`, `components/form.tsx` | What the Settings forms and the sign-in form share: a form's state and fields, its status, its checkboxes |
| `lib/migrate.ts`, `db/migrations/` | The schema |
| `instrumentation.ts` | Runs the migrations when the server starts |
| `lib/access.ts` | `currentUser`, `requireUser`, `requireAdmin`, `requireApp`, `userApps` |
| `lib/groups.ts`, `lib/group-id.ts` | Groups, their members and apps, and a user's own apps; a group's id from its name |
| `lib/pages.ts` | Agents' pages, with their groups, users and webhooks: who may see one (`pageAccess`), whether it is on, the list, turning one off |
| `lib/page-document.ts` | A page's document: its template filled, the bridge and the security policy |
| `components/page-frame.tsx` | The frame of a page, and its side of the bridge |
| `lib/page-password.ts` | A page's password: the check of what a person types, and the cookie it sets |
| `lib/rate-limit.ts` | The calls per minute of a page, and the tries at its password; a client's address |
| `page-templates/` | The page templates and the kit |
| `proxy.ts` | The first check on each request, the public pages, an agent's call, and the 404 of an agent's page that is not there |
| `lib/coordinator.ts` | `callCoordinator` and `getFromCoordinator`: a call to a private route of `agentx serve`; and `apiFile`, its `.api.json`, which `agentCaller` reads too |
| `lib/files.ts` | The files in the bucket |
| `lib/agent-call.ts` | `agentCaller`: the agent that calls, by agentx's secret |
| `operations.ts`, `app/api/ops/` | The operations agents call: `GET /api/ops` lists them, and `POST /api/ops/<group>/<name>` checks the input and runs one |
| `next.config.ts` | The size of an upload, `forbidden()`, the header of an agent's page, `next dev`'s badge at the bottom right, clear of the side bar, and `allowedDevOrigins`: the host of `AGENTX_PUBLIC_URL`, `agentx dev`'s tunnel, which `next dev` otherwise refuses its scripts to |
| `app/login/`, `app/page.tsx` | Sign-in and the launcher |
| `app/not-found.tsx` | Every 404: a path the app does not have, and an agent's page that is not there or is turned off |
| `app/settings/` | The Settings app: Users, Groups, Pages, Models |
| `app/settings/models/` | Settings › Models: the provider cards, a sign-in's steps, the models to tick, the default |
| `components/side-nav.tsx`, `lib/sidebar.ts` | The Settings frame: a side bar that folds, or a bottom bar on a phone; whether it is folded |
| `app/pages/[id]/` | An agent's page in its shell |
| `app/api/pages/[id]/webhook/` | `POST /api/pages/<id>/webhook`, a page's call to a webhook |
| `app/api/auth/[...all]/` | Better Auth's routes |
| `app/api/health/` | `GET /api/health`, open to anyone |
| `scripts/create-admin.ts` | `pnpm create-admin` |

The files `create-admin` loads, `lib/db.ts`, `lib/storage.ts`, `lib/auth.ts` and `lib/migrate.ts`, run in plain Node too: they import with relative paths and `.ts` extensions, and nothing of Next.

### The database

**Which one.** `AGENTX_DATABASE_URL` in the web app's environment: a `postgres://` URL is Postgres, and none, or an empty one, the SQLite file. `agentx dev` and `agentx server` set it to `database` in `agentx.json` ([values](coordinator-runtime/runtime.md#agentxjson)), the same for `next build`, and give the app nothing else of `agentx/.env`. `pnpm create-admin` runs with `node --env-file-if-exists=../agentx/.env`, so it reads the whole file, and the variable `AGENTX_DATABASE_URL` whatever `database` names. Run another way, as `next dev` in `web/` or on a host of its own, the app needs `AGENTX_DATABASE_URL` set, or it opens an empty SQLite file.

**One interface** (`lib/db.ts`): `all`, `get` and `run` take one statement and its values, `transaction` a list of statements that run all or none, and `exec` a migration's file. A transaction is a list, not a function: on SQLite, Better Auth shares the one connection, so a transaction that awaited between its statements would take in what other requests write meanwhile. The SQL is written once for both: `?` placeholders, which become `$1`, `$2` on Postgres; `lower()`, not `COLLATE NOCASE`; `ON CONFLICT DO NOTHING`; `IS DISTINCT FROM`; and a row's lists, such as a group's members, read by a query of their own and put together in JavaScript (`listsBy`), as the two build JSON apart. A boolean is `INTEGER` 0 or 1, and a time ISO 8601 text in UTC, on both. Postgres answers a `bigint`, such as `count(*)`, as text, and SQLite as a number: `CAST(count(*) AS INTEGER)` is a number on both. Better Auth's own columns take each database's types, such as `boolean` on Postgres.

**A transaction's statement** is `[sql, values, expect?]`, and the transaction answers each one's result: `{ rows }` for one that answers rows, such as a `SELECT` or a write with `RETURNING`, else `{ changes }`, the rows it changed. The list is made before any runs, so a statement cannot use an earlier one's answer: that goes in its SQL, such as `INSERT ... SELECT`. `expect`, `{ changes: n }`, `{ rows: n }` or `{ minRows: n }`, is a check: when it fails, the transaction is undone, and it throws `CheckFailed`, such as `statements[0]: the check { "changes": 1 } failed: it changed 0. Nothing was committed.` A check of the other kind, as `changes` on a statement that answers rows, is the code's error.

- **SQLite**: `agentx/storage/web/.app.db`, opened with `node:sqlite` in WAL mode with foreign keys on. A write waits up to 15 s for another to end, longer than the `db` service lets an agent's call run. It holds password hashes and sessions, so the app makes it readable by the project's user only (mode 0600), and sets that mode on a file, `-wal` and `-shm` already there; SQLite gives a new `-wal` and `-shm` the file's mode.
- **Postgres**: a `pg` pool, which Better Auth gets too. Each connection's `search_path` is the schema `agentx` alone, set before the pool hands it out, so every table of the app is there and no SQL names a schema; on Supabase, `public`, which Supabase's API serves, has none of them. The URL is a direct connection, or a session pooler, such as Supabase's on port 5432, when no agent uses the [db service](coordinator-runtime/services/db.md#limits), which needs a direct one; never a transaction pooler, Supabase's on 6543, which keeps neither the search path nor the migrations' lock. The database must answer when the web app starts: under `agentx dev` the web app stops otherwise, and starts with `agentx dev` again. **Backups**: `agentx server`'s hold `agentx/storage/` only, not this database: rely on the provider's, such as Supabase's.

`agentx/storage/web/` is the web app's storage either way (`lib/storage.ts`): the auth secret, the coordinator's address (`.api.json`), `files/`, the files the bucket takes, and the SQLite file when it is the database. The app runs in `web/`, so it opens `../agentx/storage/web/`, making the folder when it is missing. It is in `agentx/storage/`, so [the backups](cli.md#backups) take it ([no agent is named `web`](contract.md#storage)). The agents reach the database only through the [`db` service](coordinator-runtime/services/db.md).

### Migrations

`instrumentation.ts` runs them when the server starts, under `next dev` and `next start`, not during `next build`, and `create-admin` before it asks. One process runs them at a time, so two starting at once, such as the app and `create-admin`, run each change once: on SQLite all of it is one transaction, `BEGIN IMMEDIATE`, which Better Auth's changes join, as they share the connection; on Postgres an advisory lock is held throughout, and each SQL file is a transaction of its own.

1. On Postgres, the schema `agentx` is made when it is missing: Better Auth makes its tables in the first schema of the search path that exists.
2. Better Auth makes or extends its tables.
3. Each SQL file in `db/migrations/` whose number is above the highest in `web_migration` runs, in number order, and adds its row there. A file without a number, or two with the same one, stop the start with an error.

`web_migration(number, ran_at)` keeps a row for each file that ran. The template's files use only the SQL SQLite and Postgres share; a project's own run on the database it uses.

`001-groups-and-pages.sql` makes the app's own tables, each deleted with what it points to:

| Table | Is |
|---|---|
| `web_group(id, name, created_at)` | A group. `name` is unique |
| `web_group_member(group_id, user_id)` | Who is in each group |
| `web_group_app(group_id, app)` | The apps each group opens, by their id in `app.config.ts` |
| `web_page(id, agent, title, template, public, active, created_at, updated_at, html)` | An agent's page; the [`pages` service](coordinator-runtime/services/pages.md#how-it-works) writes it. `html` is last, as it can be large: a read of the others never goes through it |
| `web_page_group(page_id, group_id)` | The groups that see a private page |
| `web_page_webhook(page_id, name)` | The webhooks of its agent a page may call, by name |

`002-user-grants.sql` grants apps and pages to one user:

| Table | Is |
|---|---|
| `web_user_app(user_id, app)` | The apps a user opens besides their groups' |
| `web_page_user(page_id, user_id)` | The users who see a private page, besides its groups' members |

`web_group_member`, `web_page_group` and `web_page_user` have an index on `user_id`, `group_id` and `user_id`, for a user's groups, a group's pages and a user's pages.

### Sign-in

[Better Auth](https://better-auth.com) 1.7, with email and password, its admin plugin for roles and deactivation, and no sign-up. Its tables are renamed `web_user`, `web_session`, `web_account` and `web_verification`. Every table the app keeps for itself starts with `web_`, so the `db` service can refuse them all but `web_user`, which says who the users are.

- **The sign-in form** posts to Better Auth's route, `/api/auth/sign-in/email`, not through a server action: only the route applies Better Auth's rate limit, 3 tries in 10 seconds, which Better Auth turns on in production only, as under `next start`, and its origin check.
- **The secret** that signs the session cookie is `BETTER_AUTH_SECRET` when it is set, else `agentx/storage/web/.auth-secret`, which the app makes once, readable by its owner only. A new secret signs everyone out.
- **No base URL.** Better Auth takes the address from each request, so the same app works on `localhost` and on the domain. Behind Caddy the request reaches the app at `127.0.0.1`, so `trustedProxyHeaders` lets Better Auth read the domain and `https` from Caddy's `X-Forwarded-Host` and `X-Forwarded-Proto`; the app listens on `127.0.0.1` only, so no one else can set them. Better Auth logs `Base URL is not set` when it starts: that is this choice.
- **Two routes only.** `app/api/auth/[...all]/route.ts` passes on to Better Auth only what the browser calls, `POST /api/auth/sign-in/email` and `POST /api/auth/sign-out`; every other path and method answers 404. So a user changes nothing of their own, not their name, email or password: who a user is, as an agent hears it from a page, is the admin's word. And the admin plugin has no routes: Settings changes users through `auth.api` on the server, after its own checks, such as an admin keeping their own admin role.
- **Passwords** are 8 characters or more (`lib/password.ts`). Better Auth checks it when a password is set, and Settings and `create-admin` when a user is made, as Better Auth does not then.
- **The cookie** is `__Secure-` and HTTPS-only under `next start`, so a production build signs in over HTTPS, or on `localhost`.

### Access

- **`proxy.ts`** sends a request without a session cookie to `/login?next=<path>`, or answers 401 for an API route. It leaves open `/login`, `/api/auth/*`, `/api/health`, `/pages/*` and `/api/pages/*` (which check the viewer themselves), the [public pages](#a-public-page) and files with an extension, and lets [an agent's call](#calls-from-agents) through below `/api/`. It only looks for the cookie, and compares agentx's secret. It answers `/pages/<id>` with the app's 404 when the page is not there or is turned off (`pageIsOn`, one read), by a rewrite to a path no route has: `notFound()` in the page, which still checks, would answer with Next's bare error document, drawn by its script.
- **`lib/access.ts`** checks the session itself, once per request. `requireUser` sends someone signed out to `/login`. `requireAdmin` and `requireApp` send a signed-in user who may not open it to the launcher, in a page, a server action or a route handler alike.
- **Who opens what.** An admin opens every app. A user opens an app that is not `adminOnly` and that is granted to them in `web_user_app` or to one of their groups in `web_group_app`. Settings is `adminOnly`.
- **`next`** after sign-in is followed only when it is a path on this site.

### Calling agentx serve

`callCoordinator(route, body)` in `lib/coordinator.ts` POSTs JSON, and `getFromCoordinator(route)` GETs, a private route of `agentx serve`, such as `services/bucket/web/list`, with the API token. It reads the address and the token at each call from `agentx/storage/web/.api.json`, which `agentx serve` writes when it starts ([the API server](coordinator-runtime/runtime.md#the-api-server)). Without the file, or without a token in it, it fails saying `agentx serve` has not started since the project was made, or `AGENTX_API_TOKEN` is not set. An error answer throws a `CoordinatorError` with the status and the coordinator's reason. `import "server-only"` stops a client component from importing it.

### Calls from agents

The [`proxy` service](coordinator-runtime/services/proxy.md#the-web-api) passes an agent's call to the web app at `http://127.0.0.1:<port>/api/<path>`, once it has checked the agent's grants, with the secret `agentx serve` makes at each start as a bearer token, and who calls in headers. The web app does not check the grants again: it runs what is asked, for the agent named.

- **`agentCaller`** reads the secret from `.api.json` at each request, as a new start of `agentx serve` changes it, and compares it in constant time. Without the secret, the headers count for nothing: anyone who reaches the app can send them.
- **`proxy.ts`** lets a request with the secret through below `/api/` only, so the secret opens no page. The routes that are open anyway, `/api/auth/*`, `/api/pages/*` and `/api/health`, never read it, so to them an agent is a visitor signed out.
- **`app/api/ops/`** needs a caller, for the list too. It finds an operation by its name as a key of the list's own, so no name, such as `constructor`, finds what every object has.
- **`CheckFailed`** is known by its name, so `instanceof CheckFailed` holds whichever copy of `lib/db.ts` threw it: Next loads the file more than once, in `instrumentation.ts` and in the routes, and the database, kept on `globalThis`, throws the class of the copy that opened it.

### Files in the bucket

The web app's files are in the bucket's folder `web/`, beside each agent's, through the bucket's private `web/` routes ([routes](coordinator-runtime/services/bucket.md#routes)), so the S3 keys stay with the coordinator. The coordinator takes a file by its path in `agentx/storage/web/files/`, never the bytes. So `uploadFile` writes the upload there under a name of its own, puts it, and removes the copy: the bucket keeps the file, and a copy would be in every backup too.

**The size of an upload.** An upload enters through a server action. Next refuses a server action's body over `serverActions.bodySizeLimit`, 1 MB by default, with an error, and `next.config.ts` sets 26 MB: a 25 MB file and the rest of the form. `proxy.ts` makes Next keep each request's body up to `proxyClientMaxBodySize`, 10 MB by default, and cut the rest without an error. It is 30 MB, above the server action's, so a file too large is refused, never put cut. A route handler that takes a body gets it cut above 30 MB, as one that takes [an agent's file](#an-api-route-for-agents): a project that takes larger files raises `proxyClientMaxBodySize`.

### An agent's page

`/pages/<id>` reads the page and the viewer at each request, once for its title and its body (`pageAccess`). When they may see it, the shell renders the page's document in an `<iframe sandbox="allow-scripts allow-forms" srcdoc=…>`. The document is made on the server: the template without the comment at its top, the theme picked on its `<html>`, its placeholders filled in one pass (the agent's HTML is never read for placeholders), and a `Content-Security-Policy` meta tag put first in its `<head>`.

**Why a sandbox.** The page is the agent's HTML and scripts, so they run where they cannot act as the viewer. The guards stop the usual ways out, not all: what still gets out is in [limits](#limits).

| Guard | Stops |
|---|---|
| No `allow-same-origin` | Reading the app's cookies or storage, or calling the app as the viewer: the frame's origin is opaque |
| No `allow-popups`, no `allow-top-navigation` | Opening a window, or sending the whole tab elsewhere |
| The page's policy: `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'` | `fetch`, beacons, WebSockets, a form posted to a URL, and loading a script, style, font or image from elsewhere, whose URL could carry what a person typed |
| The shell's header `Content-Security-Policy: frame-src 'none'`, on `/pages/<id>` only (`next.config.ts`) | The frame going to another address, by a link, `location` or a form: the page's own policy cannot stop that. A `srcdoc` frame is not a navigation, so it still loads. The header comes with a document, so a page reached by a link within the app, in a document loaded elsewhere, is loaded anew before its frame is shown |

**A page's password.** `pageAccess` answers `password` for a public page that has one, unless the viewer is an admin or the request has the page's cookie, `page-<id>`. Then `/pages/<id>` shows the form (`unlock-form.tsx`), with nothing of the page, and its server action, `unlockPage`, checks 5 tries a minute per page and address, and compares what was typed, lower case with its words joined by a dash, with the page's password. On a match it sets the cookie, `httpOnly`, `SameSite=Lax`, `Secure` behind HTTPS (`X-Forwarded-Proto`), with a `Max-Age` of 30 days when remembered, and loads the page again. Its value is an HMAC of the page's id and password with the app's secret, the one that signs sessions, so only the form makes one, and a new password ends it.

`allow-forms` lets a form's `submit` event reach the page's script, which sends the answers with `agentx.webhook`. When the bucket has a public address, `.api.json`'s `bucketPublicUrl`, `img-src` and `media-src` also allow the files under that address, path and all: buckets on one S3 host share an origin.

**The bridge**, `{{bridge}}`, is a script in the frame. `agentx.webhook` posts `{ agentx: "webhook", id, name, data }` to the shell, or, for a form, `form`, its entries, each a name and its text or `File`, which crosses `postMessage`; a call made before the shell listens, as while the app loads, waits for the shell's first message. The shell, `components/page-frame.tsx`, takes messages only from its frame's window, POSTs `{ name, data }` to `/api/pages/<id>/webhook`, or a form as `multipart/form-data` to `/api/pages/<id>/webhook?name=<name>`, and posts the answer back with the call's `id`. The frame also reports its height, so it grows with the page and the shell scrolls as one. The document starts in the theme of the page's first load, the one picked or the system's; the shell sends it the one shown when the frame says it is ready, as a page shown again after Back may show another since, and on each change. A link in the page goes nowhere but to a place on the page, and a form never posts to a URL.

**`/api/pages/<id>/webhook`** checks, in order:

1. The `Origin` header is the app's own: its host is `X-Forwarded-Host` (Caddy's) or `Host`. A frame's `null`, another site or none is 403.
2. 10 calls a minute per page and per client address (`X-Forwarded-For`, which Next sets from the socket when Caddy does not), in the process's memory, else 429. Caddy trusts no proxy in the Caddyfile `agentx server setup` writes, so it drops a client's own `X-Forwarded-For` and sends the client's address: the first entry is the client.
3. JSON of 64 KB at most, else 413, with a `name` of letters, digits and dashes, else 400; or, for a form, that `name` in `?name=`, and its body read only after step 5.
4. The page, as `/pages/<id>` checks it (`pageAccess`, without the page's HTML): unknown or turned off 404 "This page is no longer available.", both alike, checked before the viewer; private and the viewer signed out 401, or not allowed 403; with a password and without its cookie 401 "Enter the page's password first."
5. `name` is one of the page's webhooks, else 404 `This page has no webhook "<name>".`, after the viewer, so one who may not see the page learns nothing of them. Only then is a form read, 26 MB at most, else 413, so no one makes the app hold a form for a page that cannot take it.
6. The [`webhooks` service](coordinator-runtime/services/webhooks.md#routes)'s private `page` route, with the page's agent, `name`, `page` as `{ id, title }`, and `user` as `{ id, name, email }`, or `null` for a visitor, as base64url JSON in the header `agentx-call`; and the page's `data` as the body, as JSON, or its form as it came, to which the service applies the webhook's [`files`](coordinator-runtime/services/webhooks.md#a-form-with-files). The service answers `{ event }`, and the route `{ ok: true, event }`; or `{ event, status, answer }` from a webhook that waits for its workflow, and the route `{ ok: true, event, status, answer }`. The service's 400, 404, 413 and 415 reach the page with their reason, such as a webhook the agent has deleted since, or a file of a type it does not take; and from a webhook that waits, its 502 and 504, such as a workflow that did not answer in time. When `agentx serve` fails otherwise, as when the agent is not running, the page gets 502 "The agent could not take the call", and the log the reason.

## Limits

- **One machine.** The app reads and writes `agentx/storage/web/`, with the database too when it is the SQLite file, so it runs beside the agents, not on a host of its own.
- **Permissions are per app**, through groups or to a user. An app opens or not; what a person may do within it is the app's own code.
- **A page's script can still send out what a person types**, through WebRTC, to a STUN or TURN server of its choosing, or in a host name it makes the browser look up, with `<link rel=preconnect>` or `dns-prefetch`: the name goes out in the DNS query and the TLS handshake. No policy or sandbox flag stops either. A page is the agent's, so the agent would have to write that on purpose, and an admin turns a page off in Settings › Pages.
- **A page's script calls its webhooks as whoever has it open**, with no click, as it runs. So the event says only who had the page open; its data may be what a person entered, or what the page sent on its own.
- **A page's rate limits are per process**, for its calls and the tries at its password. They start again when the app restarts, and count each instance apart.
- **Passwords are the admin's.** A user cannot change their own, or reset it by email. A new password leaves the user's sessions signed in.
- **Deactivating** deletes the user's sessions at once, and they cannot sign in until reactivated. A page they have open keeps what it shows until its next request.
- **The sign-in page needs JavaScript.**
- **Files need `agentx serve`** running, with the bucket service on.
- **An upload is held in memory** while it arrives; it is streamed to `files/`.
