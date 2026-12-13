# Changelog

What changes in each release of `@cognisphere-sh/agentx`, newest first. Each pull request that changes what a user of the package sees adds its lines under Unreleased, each ending with a link to the pull request, in one of these sections; one that changes nothing a user sees, such as tests, CI or this file, adds none:

- **Breaking Changes**: what stops working as it did, and what to do about it.
- **Added**: what a user can do that they could not, such as a command, a service or an option.
- **Changed**: changes to what is there.
- **Fixed**: what did not work as it should, and now does.

A release keeps the sections that have lines. How it is made: [develop agentx](docs/develop.md#branches-pull-requests-and-releases).

## Unreleased

### Breaking Changes

### Added

### Changed

### Fixed

## 0.1.10 - 2026-12-14

### Breaking Changes

- The `api` service is now the `proxy` service, and an agent calls an outside API by plain HTTP through it, with `curl` or a workflow's `ctx.proxy`, in place of `POST /services/api/<api>` with `{ path, method, body, files }`, which is gone ([proxy](docs/architecture/coordinator-runtime/services/proxy.md)). In `agentx.json`, rename `services.api` to `services.proxy`, and `api` to `proxy` in each agent's `services` block; rename `agentx/storage/.api-secrets.json` to `.proxy-secrets.json` to keep the keys people gave the agents; and change a workflow's `ctx.service("api", …)` to `ctx.proxy(…)` ([#37](https://github.com/cognisphere-sh/agentx/pull/37))
- `GET ops` of the web API lists all the web app's operations, no longer only those the agent may run: the agent's scope is checked when it runs one ([the web API](docs/architecture/coordinator-runtime/services/proxy.md#the-web-api)) ([#37](https://github.com/cognisphere-sh/agentx/pull/37))

### Added

- Settings › Models in the web app: an admin signs the project in to a model provider, with an account (ChatGPT, Codex, OpenRouter and the others Pi signs in to) or a key (Vercel AI Gateway and others), or signs it out. A card per provider opens its models, as Pi lists them, to tick those the project enables, and a model Pi does not list is enabled by its id ([#36](https://github.com/cognisphere-sh/agentx/pull/36))
- `models` in `agentx.json`: the models agents may run on and the default, on which an agent runs when the project does not enable its own. A change from Settings reaches each agent's next session. A new project enables `openai/gpt-6.2-sol`; `upgrade-project` adds none, so an existing project runs as before ([#36](https://github.com/cognisphere-sh/agentx/pull/36))
- An agent's call to an outside API takes any method in its scope, headers and body, such as a form with a field many times or a file of any size, and gets the API's answer as it is, its status, headers and bytes, such as an image it saves with `curl -o`. A call may take as long as it needs, if it is not silent for 5 minutes ([proxy](docs/architecture/coordinator-runtime/services/proxy.md#how-it-works)) ([#37](https://github.com/cognisphere-sh/agentx/pull/37))
- `ctx.proxy(api, path, init)` in a workflow, and `callProxy` for an agent's own script, call an outside API through the proxy and answer as `fetch` does ([workflows](docs/architecture/agent-runtime/workflows.md#the-script)) ([#37](https://github.com/cognisphere-sh/agentx/pull/37))
- A note or a skill can be for some threads only, such as a thread of recurring work, every thread of one kind, or a thread dedicated to one task: `threads` in its frontmatter, a thread's name or a `*` pattern, or a list of them, such as `threads: ["main", "chat-*"]`. Without it, it is in every thread; a wrong one is named as left out ([#38](https://github.com/cognisphere-sh/agentx/pull/38))

### Changed

- `agentx dev`, `agentx server setup` and `agentx server start` start a project with no model login, and ask for none: `agentx serve` logs each agent that lacks one, and an admin signs the project in from Settings › Models, or a developer with `agentx login` ([#36](https://github.com/cognisphere-sh/agentx/pull/36))
- The Settings app has a side bar that folds to its icons, with the account and the theme at its foot, and a bar at the bottom on a phone ([#36](https://github.com/cognisphere-sh/agentx/pull/36))
- A note that cannot be read is left out alone, no longer with every other note, and the section `agentx-knowledge-unreadable` names it and says why ([#38](https://github.com/cognisphere-sh/agentx/pull/38))
- Frontmatter at a note's start, the lines between two `---`, is no longer in the prompt, and a note whose lines there are not `name: value` lines is left out and named in `agentx-knowledge-unreadable` ([#38](https://github.com/cognisphere-sh/agentx/pull/38))
- The threading strategy says which work goes to which thread, and a thread that meets work the strategy gives another thread sends it there instead of doing it ([#38](https://github.com/cognisphere-sh/agentx/pull/38))

## 0.1.9 - 2026-12-11

### Added

- An agent's threading strategy, the note `.pi/knowledge/system_prompt/threading-strategy.md`, which its developer or the agent writes: how it splits its work into threads, such as one per person, project or task. Until there is one, everything goes to `main` ([#34](https://github.com/cognisphere-sh/agentx/pull/34))
- A thread list: each thread writes what it is for and works on with `thread_describe`, which its prompt shows, and `thread_search` finds threads by name and entry ([#34](https://github.com/cognisphere-sh/agentx/pull/34))
- `agentx --version` and `-v` print the version of agentx ([#34](https://github.com/cognisphere-sh/agentx/pull/34))

### Changed

- The memory index's table `sessions` is now `session_files`: an agent's `storage/memory/index.db` drops the old one when next opened and indexes its session files again, which needs nothing done ([#34](https://github.com/cognisphere-sh/agentx/pull/34))
- A public page's header has no Sign in link: copy `web/app/pages/[id]/page.tsx` and `shell.tsx` from agentx's template ([#34](https://github.com/cognisphere-sh/agentx/pull/34))

## 0.1.8 - 2026-12-10

### Breaking Changes

- agentx serve's routes are below `/agentx/` of the project's address, such as `<publicUrl>/agentx/services/webhooks/…`, and the rest of that address is the web app's. On a server, run `agentx server setup` again, so Caddy sends `/agentx/*` to agentx serve; until then Telegram's messages, Composio's triggers and webhooks do not arrive. Telegram bots and Composio's webhook are registered at the new address when agentx serve starts; each agent hears its webhooks' new URLs, and the outside services that call them must be given those ([runtime](docs/architecture/coordinator-runtime/runtime.md)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- An agent's prompt names the web app's address and the developer's Telegram chat from its `promptVars`, no longer from its `env`: in each agent's entry of `agentx.json`, add `"promptVars": { "webAppUrl": "$AGENTX_PUBLIC_URL", "developerChat": "$TELEGRAM_DEVELOPER_CHAT_ID" }`, and take `TELEGRAM_DEVELOPER_CHAT_ID` out of its `env` ([values](docs/architecture/agent-runtime/pi-package.md#system-prompt)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- A page's calls to a webhook carry the call in a header, and a page may pass a form: `upgrade-project` does not touch `web/`, so copy from agentx's template `web/` its `lib/page-document.ts`, `lib/coordinator.ts`, `components/page-frame.tsx` and `app/api/pages/[id]/webhook/route.ts`, and `allowedDevOrigins` in `next.config.ts`, which lets `agentx dev`'s tunnel open the web app; until then a page's webhook calls fail ([an agent's page](docs/architecture/web-app.md#an-agents-page)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- A page's password needs the web app's table and pages: copy from agentx's template `web/` its `db/migrations/003-page-passwords.sql`, `lib/auth.ts`, `lib/rate-limit.ts`, `lib/pages.ts`, `lib/page-password.ts`, `app/pages/[id]/page.tsx`, `app/pages/[id]/actions.ts`, `app/pages/[id]/unlock-form.tsx`, `app/api/pages/[id]/webhook/route.ts`, `app/settings/pages/page.tsx` and `app/globals.css`, then restart the web app; until then the pages service's `put` and `list` fail ([pages](docs/architecture/coordinator-runtime/services/pages.md)). ([#31](https://github.com/cognisphere-sh/agentx/pull/31))
- A page's call to a webhook that waits for its workflow gets the answer: copy from agentx's template `web/` its `lib/page-document.ts`, `components/page-frame.tsx` and `app/api/pages/[id]/webhook/route.ts`; until then such a call resolves with `{ ok, event }` and no answer ([an agent's page](docs/architecture/web-app.md#an-agents-page)). ([#32](https://github.com/cognisphere-sh/agentx/pull/32))

### Added

- A webhook made with `"respond": "workflow"` holds its request until its workflow calls `ctx.respond({ status, body })`, and its caller gets that answer, within the workflow's `timeoutSeconds` (60 at most) and 5 s; a page's `agentx.webhook` resolves with `{ ok, event, status, answer }`, so a page can show live data ([an answer from its workflow](docs/architecture/coordinator-runtime/services/webhooks.md#an-answer-from-its-workflow)). ([#32](https://github.com/cognisphere-sh/agentx/pull/32))
- `parallel` in `workflows.json` runs up to 4 of a workflow's events at once, out of order ([workflows](docs/architecture/agent-runtime/workflows.md)). ([#32](https://github.com/cognisphere-sh/agentx/pull/32))
- A public page can ask for a password: `put` with `"password": true` makes two random words, such as `kabeto-mirasu`, that the agent gives to the people it means; a visitor may keep it on their device for 30 days ([pages](docs/architecture/coordinator-runtime/services/pages.md)). ([#31](https://github.com/cognisphere-sh/agentx/pull/31))
- A webhook takes a multipart form with files when the agent sets its `files`, `{ types, maxMB }`, up to 25 MB: the event's folder has `form.json`, with the form's fields and what each file is, and the files ([a form with files](docs/architecture/coordinator-runtime/services/webhooks.md#a-form-with-files)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- A page's script passes a `<form>` or `FormData` to `agentx.webhook`, files included, to a webhook that takes them; a form without files reaches any webhook as its text fields ([an agent's page](docs/architecture/web-app.md#an-agents-page)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- `agentx dev`'s ngrok tunnel opens the web app too, through a proxy that sends `/agentx/*` to agentx serve, as Caddy does on a server ([agentx dev](docs/architecture/cli.md)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- An agent's prompt names Pi's docs and examples, so it can write an extension of its own, and the web app's address ([the preamble](docs/architecture/agent-runtime/pi-package.md)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- A workflow run's log opens and closes with agentx's lines, in the project's time zone: when it started, and how it ended after how long ([workflows](docs/architecture/agent-runtime/workflows.md)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))

### Changed

- An agent shares a plan, details, an illustration or something interactive as a page and sends its link, never an HTML file ([the Pi package](docs/architecture/agent-runtime/pi-package.md)). ([#32](https://github.com/cognisphere-sh/agentx/pull/32))
- A workflow's event starts at once rather than up to about 2 s later: the router watches the inbox and wakes the workflow runner ([workflows](docs/architecture/agent-runtime/workflows.md)). ([#32](https://github.com/cognisphere-sh/agentx/pull/32))
- `init-agent` gives a new agent every Composio toolkit but Telegram's, which agentx has a service for, in place of a list of seven ([composio](docs/architecture/coordinator-runtime/services/composio.md)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))
- An agent's rules and skills: each webhook, schedule, trigger and workflow goes to a thread of its own and `main` stays lean; the agent schedules what it sees coming; it polls a service with a workflow, waking only when needed; it looks up Telegram's methods; the rules name no file the agent cannot see, and the project section is gone, as an agent changes only its own storage and knowledge ([the Pi package](docs/architecture/agent-runtime/pi-package.md)). ([#30](https://github.com/cognisphere-sh/agentx/pull/30))

### Fixed

- `GET ops` of the `api` service's `web` API lists no operation to an agent whose `methods` leave out `POST`, which runs one: it listed the operations its `paths` grant, which the agent could not call ([the web API](docs/architecture/coordinator-runtime/services/api.md#the-web-api)). ([#29](https://github.com/cognisphere-sh/agentx/pull/29))

## 0.1.7 - 2026-12-09

### Breaking Changes

- An event's metadata name with a space or a character that is not plain ASCII, such as an accented letter, or that starts with `agentX` in any case or spelling, such as `agentX_Service` or `_agentX-Service`, is refused with the rule, and a schedule with such a name is skipped until it is renamed: rename it ([an event](docs/architecture/agent-runtime/events.md#an-event)). ([#23](https://github.com/cognisphere-sh/agentx/pull/23))
- An agent's settings for a service, such as its Telegram bot, its Composio user id or its `db` grant, are its block in its own entry of `agentx.json`, `agents.<agent>.services.<service>`, no longer `services.<service>.agents.<agent>`; an API's scope is `agents.<agent>.services.api.<api>`, no longer `services.api.<api>.agents.<agent>`. `services` keeps what is the project's. `agentx serve` leaves a service off while it has an `agents` key, even `{}`, as `composio`, `telegram`, `db` and `pages` have in every project made before, and `upgrade-project` moves nothing: by hand, move each agent's entry to its block, then delete the `agents` key and keep the service's entry, `{}` when it holds nothing else ([an agent's blocks](docs/architecture/coordinator-runtime/services/services.md#an-agents-blocks)). ([#25](https://github.com/cognisphere-sh/agentx/pull/25))
- A `db` grant in `agentx.json` names a table by its plain name only: letters, digits and `_`, with its schema before one dot on Postgres, such as `public.orders`. A name in quotes or with spaces leaves the `db` service off, saying why: write it plain ([db service](docs/architecture/coordinator-runtime/services/db.md)). ([#24](https://github.com/cognisphere-sh/agentx/pull/24))
- The `pages` service needs the web app's table `web_page_user`: in a project made before it, `put` and `list` answer that the web app has not made its database. `upgrade-project` does not touch `web/`, so with the project stopped, copy from agentx's template `web/` its `lib/`, `scripts/`, `app/page.tsx`, `app/pages/`, `app/settings/`, `instrumentation.ts`, `proxy.ts` and `package.json`, and `db/migrations/002-user-grants.sql` under the next free number, such as `003-user-grants.sql` when the project has a `002` of its own; then `pnpm install`. The project's own code that uses `lib/db.ts` or `userApps` moves to their async interface ([the database](docs/architecture/web-app.md#the-database)). The web app now records the migrations that ran in its table `web_migration`, so either start its database over, losing its users, groups and pages: move `agentx/storage/web/.app.db*` aside, then `pnpm create-admin`; or, before its first start, record the last that ran: `sqlite3 agentx/storage/web/.app.db "CREATE TABLE web_migration (number INTEGER PRIMARY KEY, ran_at TEXT NOT NULL); INSERT INTO web_migration SELECT user_version, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM pragma_user_version"` ([migrations](docs/architecture/web-app.md#migrations)). ([#24](https://github.com/cognisphere-sh/agentx/pull/24))
- `web` in `services.api` of `agentx.json` is the web app's API, whose address and secret agentx sets: a project's own API of that name, with a `baseUrl` or an `auth`, leaves the `api` service off, saying why. Rename it, in `agentx.json`, in its agents' blocks and in their calls ([the web API](docs/architecture/coordinator-runtime/services/api.md#the-web-api)). ([#26](https://github.com/cognisphere-sh/agentx/pull/26))

### Added

- An agent has a developer's chat on Telegram, `TELEGRAM_DEVELOPER_CHAT_ID`, which `agentx init-agent` puts in a new agent's `env` and its Telegram bot's `chats`. Its system prompt names the chat, with what only the developer can do, such as a grant or a service that is off, which the agent writes there, and that the developer may ask there to change anything about how it works ([your developer](docs/architecture/agent-runtime/pi-package.md#system-prompt)). An agent made before keeps its entries: add `"TELEGRAM_DEVELOPER_CHAT_ID": "$TELEGRAM_DEVELOPER_CHAT_ID"` to its `env` and `"$TELEGRAM_DEVELOPER_CHAT_ID"` to its Telegram `chats`, `agents.<agent>.services.telegram.chats`, and set `TELEGRAM_DEVELOPER_CHAT_ID` in `agentx/.env`. ([#23](https://github.com/cognisphere-sh/agentx/pull/23))
- `promptVars` in an agent's entry in `agentx.json`: values, each a string, a number or a `"$NAME"`, listed last in its system prompt, after its notes, which may name them, such as an admin chat's id, with who in that chat may ask for what written in the notes ([values](docs/architecture/agent-runtime/pi-package.md#system-prompt)). `agentx init-agent` gives a new agent `"promptVars": {}`. ([#23](https://github.com/cognisphere-sh/agentx/pull/23))
- A new project's web app grants an app to one user as well as to a group, on the user's page in Settings, and an agent's private page can name users by their emails, with the `pages` service's `users`; Settings › Pages shows them ([web app](docs/architecture/web-app.md#groups-and-a-users-own-apps), [pages service](docs/architecture/coordinator-runtime/services/pages.md)). ([#24](https://github.com/cognisphere-sh/agentx/pull/24))
- A new project's web app runs on Postgres, such as Supabase's, when `database` in `agentx.json`, `"$AGENTX_DATABASE_URL"`, has a `postgres://` URL, with its tables in the schema `agentx`; without one, on the SQLite file as before. `agentx dev` and `agentx server` give the web app that URL, and no other value of `agentx/.env`; `pnpm create-admin` reads `AGENTX_DATABASE_URL` from `agentx/.env`. On Postgres, `agentx server`'s backups do not hold the database: rely on the provider's. `upgrade-project` adds the key and its line in `agentx/.env` ([the database](docs/architecture/web-app.md#the-database)). ([#24](https://github.com/cognisphere-sh/agentx/pull/24))
- The `db` and `pages` services use the web app's database on Postgres too. On Postgres, each agent that `agentx.json` grants tables gets a login role of its own, made at each start of `agentx serve` with a new password, which the database holds to its tables; the URL's user needs `CREATEROLE`, as Supabase's `postgres` has. An agent writes `$1`, `$2` for its values, a write answers `{ changes }` without `lastInsertRowid`, and a grant may name another schema's table, as `public.orders`. `tables` answers which database it is ([db service](docs/architecture/coordinator-runtime/services/db.md#on-postgres)). ([#24](https://github.com/cognisphere-sh/agentx/pull/24))
- An agent's `db` block in `agentx.json`, `agents.<agent>.services.db`, grants it `"read": "*"`, every table of the web app's database but the private ones: SQLite's, Postgres's and the web app's own `web_` tables, `web_user` aside; on SQLite no virtual table, such as an FTS5 index; on Postgres the tables of the schema `agentx`, no view and no other schema's. A table a migration makes is read from the agent's next call. And `update`, `{ "<table>": ["<column>", ...] }`, lets an agent update those columns only, such as a task's title and never its status; `tables` lists them. `"*"` in `write`, or in a list, leaves the service off, saying why ([db service](docs/architecture/coordinator-runtime/services/db.md#config)). ([#26](https://github.com/cognisphere-sh/agentx/pull/26))
- The `db` service's `query` takes `statements`, up to 20, which run in order as one transaction under the call's 10 s and its caps, and answers `{ results }`; and `expect` on a statement, `{ changes }`, `{ rows }` or `{ minRows }`, a check whose failure undoes the call. Any error, refusal or failed check undoes all of it and names the statement, so a check and its write, or a change of several writes, stay one step. The `db` skill says how ([a check](docs/architecture/coordinator-runtime/services/db.md#a-check)). ([#26](https://github.com/cognisphere-sh/agentx/pull/26))
- An agent calls the web app's API routes and operations through the `api` service as the `web` API, with `{ path, body }` as for any API, at `http://127.0.0.1:<ports.web>/api`: its block `agents.<agent>.services.api.web` in `agentx.json` grants it `paths` and `methods`, such as `"ops/tracker/*"`, and the service checks them. agentx sets the address and the credential, a secret the coordinator makes at each start of `agentx serve`, and each call names the agent, its thread and its workflow in headers that no other API gets. `GET ops` lists only the operations the agent may call, and a web app that is not running answers 502, saying so. A new project has `"api": { "web": {} }`, and `upgrade-project` adds it; the `api` skill says how ([the web API](docs/architecture/coordinator-runtime/services/api.md#the-web-api)). ([#26](https://github.com/cognisphere-sh/agentx/pull/26))
- A new project's web app takes agents' calls through the `api` service's `web` API. Its operations, changes with the app's own rules, are listed in `web/operations.ts`, each with a description and the JSON Schema of its input, which the app checks; agents list them with `GET /api/ops` and call one at `/api/ops/<group>/<name>`, and it answers 422 when it refuses with `OperationError`. Any other route below `/api/` takes an agent's call when it checks it with `agentCaller(request)` from `web/lib/agent-call.ts`, which names the agent, by the secret of `.api.json`. `db.transaction()` answers each statement's rows or changes, and takes a check on a statement, `{ changes }`, `{ rows }` or `{ minRows }`, whose failure undoes it and throws `CheckFailed`. `upgrade-project` copies nothing of `web/`: in a project made before, copy from agentx's template `web/` its `proxy.ts`, `operations.ts`, `lib/agent-call.ts`, `lib/coordinator.ts`, `lib/db.ts` and `app/api/ops/` ([operations](docs/architecture/web-app.md#operations)). ([#26](https://github.com/cognisphere-sh/agentx/pull/26))

### Changed

- In what an agent's model sees, the opening tag of each event's block holds `n`, a random value that all blocks of one message share, so a block typed into an event's text is not taken for the harness's, and each run of white space, control or format characters in a metadata value, but for the zero-width non-joiner and joiner, becomes one space ([what the model sees](docs/architecture/agent-runtime/pi-package.md#what-the-model-sees)). ([#23](https://github.com/cognisphere-sh/agentx/pull/23))
- `agentx serve` writes `secret` to `agentx/storage/web/.api.json` too, new at each start, and writes the file without `token` when there is no API token, where it removed it ([the API server](docs/architecture/coordinator-runtime/runtime.md#the-api-server)). ([#26](https://github.com/cognisphere-sh/agentx/pull/26))
- The coordinator reads `ports.web` in `agentx.json`, so a wrong `ports` stops `agentx serve` with `--port` too ([ports](docs/architecture/cli.md#ports)). ([#26](https://github.com/cognisphere-sh/agentx/pull/26))

### Fixed

- An agent named after a key that every JavaScript object has, such as `constructor`: `agentx init-agent` lists it in `agentx.json`, where it did not; the `api` service's `list` shows it only the APIs it has, not every one; and its deleting an API or a webhook of a name such as `keys` no longer breaks `agentx serve`. ([#26](https://github.com/cognisphere-sh/agentx/pull/26))

## 0.1.6 - 2026-12-08

### Breaking Changes

- No agent may be named `web`, in any case, as `agentx/storage/web/` is the web app's: `agentx init-agent web` refuses, and `agentx serve` does not run an agent of that name and says why. Rename such an agent, its folder in `agentx/agents/` and in `agentx/storage/`, and its entries in `agentx.json`. ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- `agentx dev` runs `next dev` at `ports.web`, 3000 by default, and it stops when that port is taken, rather than move to the next free one: set `ports.web` to a free port. ([#18](https://github.com/cognisphere-sh/agentx/pull/18))

### Added

- A new project's web app has sign-in, an app launcher and a Settings app, where an admin adds users, puts them in groups and grants each group apps, on a SQLite database in `agentx/storage/web/.app.db`, which the backups take. Its own tables start with `web_`. `pnpm create-admin` makes the first admin ([web app](docs/architecture/web-app.md)). ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- The web app's pages are private, for signed-in users; one is public when `publicPaths` in `web/app.config.ts` matches its path ([web app](docs/architecture/web-app.md)). ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- The web app's server keeps files in the project's bucket, in its folder `web/`, through `agentx serve`, so it holds no S3 key: it uploads, lists and deletes its files, and gets links to its files and to an agent's ([web app](docs/architecture/web-app.md)). ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- The `pages` service lets an agent make a web page from one of the web app's templates and its own HTML, such as a form or a report, at `/pages/<id>` with no rebuild: public, for anyone with the link, or for the groups it names. A page's script calls a webhook of the agent's that the page lists, through `window.agentx.webhook`, with no URL in the page, and the agent gets that webhook's event, which says from which page and who had it open. The agent changes the page by its id and takes it down once done; the `pages` skill says how ([pages service](docs/architecture/coordinator-runtime/services/pages.md)). `services.pages.agents` in `agentx.json` names the agents that may make pages: a new project has `"pages": { "agents": {} }`, and `upgrade-project` adds it. ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- The `db` service runs an agent's SQL on the web app's database, on the tables `services.db` in `agentx.json` grants it to read or to write, and refuses any other table, the web app's own `web_` tables but `web_user` to read, and any schema change; the `db` skill says how ([db service](docs/architecture/coordinator-runtime/services/db.md)). Each call runs in a process of its own, stopped after 10 s, and the service's calls run one at a time, with a pause after a slow one, in which a write of the web app's that waits gets SQLite's lock. A new project has `"db": { "agents": {} }`, and `upgrade-project` adds it. ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- The `webhooks` service takes a call from one of the agent's pages, through the web app, to a webhook the page lists, as that webhook's event, with the data as its body; a webhook with `verify` takes none ([webhooks service](docs/architecture/coordinator-runtime/services/webhooks.md#a-call-from-a-page)). ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- The `bucket` service has private routes for the web app's server, with the API token: `web/put` uploads a file of `agentx/storage/web/files/` to the web app's folder `web/` in the bucket, `web/url` gives a link to one of its files or of an agent's, and `web/list` and `web/delete` ([bucket service](docs/architecture/coordinator-runtime/services/bucket.md#routes)). ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- `agentx serve` writes its address, the API token and the bucket's public address to `agentx/storage/web/.api.json` at each start, readable by its owner only, so the web app's server calls it without being told ([the API server](docs/architecture/coordinator-runtime/runtime.md#the-api-server)). ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- `ports` in `agentx.json` sets where the agents and the web app listen on `127.0.0.1`, 3100 and 3000 when left out, for `agentx serve`, `agentx dev` and `agentx server` ([ports](docs/architecture/cli.md#ports)). A new project has them, and `upgrade-project` adds them. ([#18](https://github.com/cognisphere-sh/agentx/pull/18))
- A Telegram event says `mentions-bot: true` when the message tags the bot by its `@username`, so an agent's router can tell a message to the bot from people's talk without knowing the bot's name. The service asks Telegram for the bot's username with `getMe` at start. ([#16](https://github.com/cognisphere-sh/agentx/pull/16))

### Changed

- The `webhooks` service runs without the project's `publicUrl`, as in `agentx dev` with no tunnel, where it was off: a webhook then has no URL, and only the agent's pages call it. It gets its URL, and the agent hears of it, at the first start with `publicUrl` ([webhooks service](docs/architecture/coordinator-runtime/services/webhooks.md#config)). ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- `agentx server restore` refuses while the web app runs too, as it holds its database open in the storage: stop the project with `agentx server stop` first. ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- `agentx serve` opens its API before it starts the services, so a port that is taken stops it before any service starts, such as before Telegram's webhook points at it. Until the services have started, their routes answer 503, so an outside service sends again. ([#18](https://github.com/cognisphere-sh/agentx/pull/18))
- A service that failed to start answers 503 with why on its `public` and `private` routes too, as while it starts, where they answered 404, so an outside service, such as Telegram for a bot's webhook, sends again. ([#19](https://github.com/cognisphere-sh/agentx/pull/19))
- The `bucket` skill says to use the service to share a file with a person or an outside service, by a link that expires, or to host a file, public at an address of its own. ([#17](https://github.com/cognisphere-sh/agentx/pull/17))
- The `bucket` service's routes, in every agent's prompt, give only each one's body and answer; its skill says the rest. ([#19](https://github.com/cognisphere-sh/agentx/pull/19))
- `agentx server setup` says how many backups the bucket holds; a bucket that does not open stops it with the store's answer. ([#19](https://github.com/cognisphere-sh/agentx/pull/19))

### Fixed

- `agentx dev` runs `next dev` on `127.0.0.1` only, as `agentx server` runs `next start`: it listened on every address, which opened the web app to the network. So do a new project's `pnpm dev` and `pnpm start` in `web/`. ([#20](https://github.com/cognisphere-sh/agentx/pull/20))
- `.env.example` and `.env` get a line for each `"$NAME"` in `backup` and `ports` too, such as a 0.1.4 project's own backup keys, which `upgrade-project` left out. ([#19](https://github.com/cognisphere-sh/agentx/pull/19))
- A backup's log names the snapshot without a doubled `/` when `backup.url` ends in one. ([#19](https://github.com/cognisphere-sh/agentx/pull/19))
- `pnpm install` in a project's root installs `agentx/` and `web/` after a pull that changes only them: pnpm 11 skipped the root's install script when the root itself had not changed, and printed "Already up to date". A project has a `pnpm-workspace.yaml` in its root that turns that check off, and one in `web/`, so pnpm in `web/` does not install the root; `upgrade-project` adds both to a project that lacks them. ([#15](https://github.com/cognisphere-sh/agentx/pull/15))

## 0.1.5 - 2026-12-03

### New Features

- The `bucket` service: each agent keeps files in a folder of its own in the project's S3 bucket, such as Contabo's, private or public, gets links that download a file until they expire, and lists and deletes its files, with keys it never holds; with the `bucket` skill. ([#13](https://github.com/cognisphere-sh/agentx/pull/13))

### Breaking Changes

- A backup is a snapshot, one `.tar.gz` of `agentx/storage/` named by its time, no longer a restic repository, and is not encrypted: keep the bucket private. `backup.password` is not used, and a 0.1.4 project's backup keeps its own `AGENTX_BACKUP_ACCESS_KEY` and `AGENTX_BACKUP_SECRET_KEY`, or names the shared `$AGENTX_S3_ACCESS_KEY` and `$AGENTX_S3_SECRET_KEY` in `agentx.json` instead. agentx neither lists nor restores a 0.1.4 backup, and leaves its repository at the same path: keep `AGENTX_BACKUP_PASSWORD` while you need those backups, which restic reads with `RESTIC_REPOSITORY=s3:<backup.url> AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… RESTIC_PASSWORD=… AWS_DEFAULT_REGION=us-east-1 restic restore <id>:/storage --target <dir>`, then `<id>:/.backup/databases` over it. Then remove the password from `agentx.json` and `agentx/.env`, and delete restic's `config`, `keys/`, `data/`, `index/`, `snapshots/` and `locks/` at the path. ([#13](https://github.com/cognisphere-sh/agentx/pull/13))

### Added

- `agentx/.env.example`, checked in, with the lines of `agentx/.env` and no values, for a new machine to copy. `init-project`, `init-agent` and `upgrade-project` keep it up to date, as they do `agentx/.env`. ([#12](https://github.com/cognisphere-sh/agentx/pull/12))
- `CHANGELOG.md`, and `pnpm run release patch|minor|major`, which publishes what it lists under Unreleased as the next version. ([#8](https://github.com/cognisphere-sh/agentx/pull/8))

### Changed

- Backups go to the bucket through the AWS SDK, set for Contabo: the region it needs, path-style requests, uploads in parts, and three tries of a stalled or failed request; and `agentx server setup` checks that the bucket opens, instead of installing restic, which hung on Contabo without a region. A new project's backups and bucket service share one pair of S3 keys, `AGENTX_S3_ACCESS_KEY` and `AGENTX_S3_SECRET_KEY`. ([#13](https://github.com/cognisphere-sh/agentx/pull/13))
- The docs are in `docs/`, and the old docs and tasks in `docs_archived/`, kept as they were. The quick start, the server guide with its Contabo steps, and how to work on agentx moved into `docs/`, simplified. ([#11](https://github.com/cognisphere-sh/agentx/pull/11))
- The changelog has a section for each kind of change, and every line links its pull request. ([#10](https://github.com/cognisphere-sh/agentx/pull/10))
- The server guide takes a new Contabo VPS to a running project step by step, with backups in Contabo's Object Storage. ([#9](https://github.com/cognisphere-sh/agentx/pull/9))

### Fixed

- A backup takes each database whole again on newer Node 26 releases, which refuse the SQLite copy's old setting, so the backup took the live file as it was, without what its WAL file held. ([#13](https://github.com/cognisphere-sh/agentx/pull/13))
- A new project's `agentx/.env` no longer says the API token's routes start and stop agents, and the example in its `deploy/check.sh` reads `agentx/.env`, as an agent has no `.env` of its own. ([#12](https://github.com/cognisphere-sh/agentx/pull/12))
- The server guide installs Node 26, which agentx needs, not Node 24. ([#9](https://github.com/cognisphere-sh/agentx/pull/9))
- The heartbeat tests no longer fail now and then: their stand-in processes write the heartbeat as an agent's process does. ([#7](https://github.com/cognisphere-sh/agentx/pull/7))

## 0.1.4 - 2026-12-03

### New Features

- `agentx server backup` and `agentx server restore`: a server backs up `agentx/storage/` with restic to an S3 bucket, such as Contabo's Object Storage, every `backup.everyHours`, and keeps the last `backup.keep`. ([#6](https://github.com/cognisphere-sh/agentx/pull/6))

### Breaking Changes

- A text in a list in `agentx.json` that is exactly `"$NAME"` is now read as a variable. Write an API path that starts with `$` with a `/` before it, such as `"/$metadata"`. ([#5](https://github.com/cognisphere-sh/agentx/pull/5))

### Fixed

- A `"$NAME"` inside a list in `agentx.json` takes its value, as one in an object does; one with no value is left out of the list and logged. ([#5](https://github.com/cognisphere-sh/agentx/pull/5))

## 0.1.3 - 2026-12-01

### New Features

- Every outside interaction of an agent goes through the coordinator's services: relay, scheduler, Composio, Telegram, webhooks and api. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))
- Agents make their own Composio triggers, and the Composio service points the project's webhook at itself at each start. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))
- The api and webhooks services keep their agents' secrets, which a person enters on a page the agent links. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))

### Breaking Changes

- agentx needs Node 26 or later, up from 24.12. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))
- A project's `agent-x/` folder is now `agentx/`, and all config is in `agentx/agentx.json`, with `"$NAME"` values from `agentx/.env`. `agentx upgrade-project` does not move them: move them by hand, then run it. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))
- Webhooks made with 0.1.2 lose their `token`, and a Composio user id kept in `.pi/settings.json` is not carried over: make the webhooks again, and set `services.composio.agents.<agent>.userId`. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))

### Changed

- A webhook can name a thread or leave its events to the router, check a provider's signature, and choose its answer. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))
- Composio triggers are on for every agent with a Composio entry, unless its entry turns them off. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))
- `agentx dev` and `agentx server` wait until every agent has its model login. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))
- The system prompt holds only what every turn needs; the how-tos are skills. ([#4](https://github.com/cognisphere-sh/agentx/pull/4))

## 0.1.2 - 2026-11-25

### Added

- CI tests every pull request, and publishes a merge to main that raises the version. ([#1](https://github.com/cognisphere-sh/agentx/pull/1))

### Fixed

- A SIGINT and a SIGTERM within a second of each other are one stop, in either order. ([#3](https://github.com/cognisphere-sh/agentx/pull/3))
- A Pi process that exits without closing its session no longer holds its thread until its lease runs out. ([#1](https://github.com/cognisphere-sh/agentx/pull/1))

## 0.1.1 - 2026-11-25

### Added

- A workflow's `ctx.send` can send a silent event, and a fold's summary of independent tasks has a part per task with its episodes' ids. (Before pull requests.)

## 0.1.0 - 2026-11-24

### New Features

- The first release on npm, as `@cognisphere-sh/agentx`, under the MIT license. (Before pull requests.)
