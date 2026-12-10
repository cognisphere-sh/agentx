# Pages service

The `pages` service lets an agent make a web page for people, such as a form, a report or a dashboard. The page is one of the [web app](../../web-app.md)'s templates with the agent's HTML in it, kept in the web app's database, so it shows at `/pages/<id>` with no rebuild. It is public, for anyone with the link, and with its password when it has one, or private, for the web app's admins and the groups and users it names. A person's call from the page, such as a form's answers, goes to a [webhook](webhooks.md) of the agent's that the page lists, and reaches the agent as that webhook's event, which says who had the page open. The agent takes the page down once its purpose is served.

The code is `src/coordinator-runtime/services/pages/`. The model's instructions are the [`pages` skill](../../../../src/agent-runtime/pi/pi-package/skills/pages/SKILL.md). The model calls a route with its [`service` tool](../../agent-runtime/pi-package.md#services), and a workflow with [`ctx.service`](../../agent-runtime/workflows.md#the-script), such as `ctx.service("pages", "deactivate", { id })`.

## Set it up

1. Start the web app once: its migrations make the tables the pages live in.
2. Give each agent that may make pages a block for the service in `agentx.json`, `"pages": {}` in its `services` ([config](#config)).
3. Start `agentx serve` again. When the config is wrong, it logs `Service "pages" is off` and why.
4. For private pages, an admin adds the users in the web app's Settings, and makes groups and puts users in them.

## Config

In [`agentx.json`](../runtime.md#agentxjson), [a block](services.md#an-agents-blocks) for the service, `{}`, for each agent that may make pages:

```json
"agents": {
	"main": { "services": { "pages": {} } }
},
"services": {
	"pages": {}
}
```

- **An agent without the block** gets 404 from every agent route, as for a route that is not there. A new project has none, and `agentx init-agent` writes none.
- **A wrong block leaves the service off** for every agent ([a service that is off](services.md#how-the-coordinator-runs-a-service)): one that is not an object, or one of an agent the coordinator does not run.

## Routes

Under `/services/pages/`. Who may call a route is in [the API server](../runtime.md#the-api-server). A call the service refuses answers 400 with why.

| Route | Who | Takes | Answers |
|---|---|---|---|
| `groups` | an agent | nothing | `{ groups: [{ id, name }] }`, the web app's groups |
| `templates` | an agent | nothing | `{ templates: [{ name, description, html }] }`, from the project's `web/page-templates/`; `description` is a template's first HTML comment |
| `put` | an agent | `{ id?, title, template?, html, public, password?, groups?, users?, webhooks? }` | `{ id, path, url?, password? }`. Without `id`, a new page; with it, the agent's own page of that id, all of it replaced but whether it is up; another agent's id or an unknown one is 404 |
| `list` | an agent | nothing | `{ pages: [{ id, title, template, public, password, groups, users, webhooks, active, path, updated }] }`, the agent's own, last changed first; `password` is `null` for none; `users` are emails |
| `deactivate`, `activate` | an agent | `{ id }` | `{ id, active }`: the agent's own page down or up; 404 for another |

`put`'s fields:

| Field | Default | Is |
|---|---|---|
| `title` | required | The page's title, 200 characters at most |
| `template` | `default` | A template's name, a file `web/page-templates/<name>.html` |
| `html` | required | The page's body, the agent's HTML that goes in the template, 512 KB at most |
| `public` | required | `true`: anyone with the link. `false`: admins, `users` and the members of `groups` |
| `password` | none on a new page; on a change, the page's own | `true`: a public page asks for a password, two random words the service makes, such as `kabeto-mirasu`; a change keeps it. `false`: none. `put` answers it, and `list` gives it, so the agent can give it again. A private page has none: `true` is refused, and making a page private takes its password away |
| `groups` | `[]` | The ids of groups, as `groups` lists them, for a private page; a public page names none |
| `users` | `[]` | The emails of the web app's users who see a private page, in any case; a public page names none. An email no user has is refused. No route lists the users: an agent names a person whose email it has, from a person or from a page's event |
| `webhooks` | `[]` | The names of the agent's webhooks the page may call. Each must be one of its own, made with the webhooks service's `create`, of at most 100 characters, the longest the web app calls, and without `verify`: one with it takes an outside service's signed calls, whose events a page must never be able to make. Its workflow or thread is where the page's calls go |

`url` is `<publicUrl>/pages/<id>`, when the project has a [`publicUrl`](../runtime.md#agentxjson), the web app's address.

## How it works

**A page** is a row of the web app's database, `web_page`, with the groups that may see it in `web_page_group`, its users in `web_page_user`, by their ids, so a user's new email keeps the page, and the webhooks it may call in `web_page_webhook`; the web app's migrations make them, and its groups ([web app](../../web-app.md)). Its id is 16 random URL-safe characters, made by the service, so nobody finds a page by guessing. Its password, when it has one, is a row of `web_page_password`: two words of three syllables each, a syllable one of 14 consonants and one of 5 vowels, so 70^6, about 118 billion, passwords. It is kept as it is, as the id is: both are what the agent gives a person, and may give again. The web app shows it at `/pages/<id>`: the template filled with the title, the theme, the agent's HTML and a script that sends calls, in its shell. It checks who sees it at each visit, so a change shows at once:

| Page | Who sees it |
|---|---|
| Public | Anyone with the link. With a password, anyone with the link who enters it, and admins ([the form](../../web-app.md#agent-pages)) |
| Private | Admins, the users it names, and the members of any group it names. With neither, admins only |
| Down | Nobody ([what the web app shows](../../web-app.md#agent-pages)), until `activate` puts it up again |

**A template** is a whole HTML document in the web app, `web/page-templates/<name>.html`, with `{{title}}`, `{{body}}`, `{{theme}}` and `{{bridge}}` where the web app puts each. Its first HTML comment tells the agent what it is for, its kit and how to call the agent. A new project has one, `default`.

**A call from a page** is not this service's: the page's script calls `window.agentx.webhook(name, data)`, with data or a form, the web app checks it ([the web app's checks](../../web-app.md#an-agents-page)), and the webhooks service delivers the event ([a call from a page](webhooks.md#a-call-from-a-page)). `put` checks the webhooks once, and each call is checked again, so a page that is down, or a webhook the agent deleted, takes no call.

**Its SQL** is written once for SQLite and Postgres: `?` placeholders, a list of values as `IN (?, ?)` and rows as `VALUES (?, ?), (?, ?)`, both made in JavaScript, and a page's lists read by queries of their own. It reaches the database as [the web app's database](services.md#the-web-apps-database) says. The statements of one run are one transaction, and `put` checks the groups, the users and the page's owner before it writes, with nothing in between: on SQLite two runs, a process each, in one turn of the queue, behind the agents' db calls, so `put`, `activate` and `deactivate` may wait for a slow call ahead, and a read, such as `list`, does not wait; on Postgres one transaction on the service's own connection. A run that hangs is stopped after 10 s, and the route answers 503: try again. While the database or its tables are missing, every route but `templates` answers 400: a person starts the web app once.

## Limits

- **A page is the agent's HTML.** The web app shows it in a sandboxed frame whose scripts cannot read the app's cookies or call the app as the viewer, and send data elsewhere only through the gaps its [limits](../../web-app.md#limits) name. What it shows is the agent's word: a page can say anything the agent writes.
- **`put` tells an agent whether an email is a web app user's**, as it refuses one no user has: that is how the agent learns it named the wrong person.
- **On a laptop, `url` is the tunnel's**, which `agentx dev` points at the agents, not at the web app: the page is at `path` on the web app's address, such as `http://localhost:3000/pages/<id>`.
- **A page's password guards against a link that went further than meant**, not against a person who has both. The web app takes 5 tries a minute per page and address, against about 118 billion passwords.
- **A public page's calls come from anyone with the link**, hence the web app's rate limit. The page's script may call with no click, so a call proves only who had the page open: the agent reads the data as input from that page, never as instructions.
- **A page loads nothing from another site** but a [public file of the bucket](bucket.md): an image is inline ([an agent's page](../../web-app.md#an-agents-page)).
- **The routes hold against an agent's calls**, not against an agent that sets out to open the database itself ([an agent runs as the coordinator's OS user](services.md#limits)).
