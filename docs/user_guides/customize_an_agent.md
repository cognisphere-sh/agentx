# Customize an agent

Everything below is in `agentx/agents/<name>/.pi/` and is checked in. Its prompt, skills, extensions, router, workflows, schedules and webhooks are in `.pi/knowledge/`, which the agent edits too ([what the agent learns](#what-the-agent-learns)). The rest, its settings and MCP servers, is yours, and the agent treats it as read-only. agentx's own extensions and harness prompt come from the agentx package, not from here. Changes apply from the next session; system prompt changes from the next message the agent starts on.

## System prompt

Add or edit `.md` files in `.pi/knowledge/system_prompt/`. Each file is a section of the prompt of its own, `agentx-knowledge-<file name>`, after the harness's. Start each name with an index: the files go in its order, as numbers, so `1-role.md` comes before `2-style.md`, and `9-` before `10-`. The index only orders: `1-role.md` is the section `agentx-knowledge-role`, so renumbering a file changes nothing the agent is sent, and two files must not differ only in their index. When you change one file, the agent's conversations get only that section again, so keep one subject per file. Rewrite `1-role.md` to say what this agent is for, and add files such as `2-style.md`. The agent writes notes here too. Name files with lowercase letters, digits and hyphens: any other character becomes `-` in the section's name. Pi's working directory and the agent's skills come before these sections.

## Skills

Every agent has agentx's own skills too: its [browser](give_an_agent_a_browser.md), Telegram, and how to write its router, workflows, schedules and [webhooks](run_on_a_server.md#webhooks). Add one of the agent's own as `.pi/knowledge/skills/<skill-name>/SKILL.md`:

```markdown
---
name: release-notes
description: Write release notes from a list of changes.
metadata:
  version: 1
---

Steps the agent follows...
```

Each skill is a section of the agent's prompt of its own, with its name, description, version and file; the agent reads the file when a task needs it. A new skill, or a change to one, shows from the agent's next run. When you change a skill, raise its version and say what changed at the top of a `CHANGELOG.md` next to it: the agent's conversations see the new version, and read the changelog. The agent does the same with the skills it writes here. agentx's skills come first: one in the knowledge named `browser`, `telegram`, `routing`, `workflows`, `schedules` or `webhooks` is left out.

## Extensions

Add a `.ts` file to `.pi/knowledge/extensions/`. Pi loads it with no build step. The agent may write extensions too. One that fails to load stops every session of the agent until it is fixed or removed, so the agent's harness prompt tells it to check one against Pi's guide before it puts it there. Nothing tries an extension before a session loads it, so check yours with an event after you add it.

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	// A notice goes to the agent's process, which logs it.
	pi.on("session_start", (_event, ctx) => ctx.ui.notify("hello", "info"));
}
```

Common uses:

- **Tools:** `pi.registerTool`.
- **Hooks on what Pi does:** `pi.on`.

To answer events with a script, not the model, write a [workflow](#workflows).

Nobody watches a session, so nobody types a command into it, and a dialog such as `ctx.ui.confirm` gets no answer and counts as cancelled.

## MCP servers

Add servers to `.pi/mcp.json`:

```json
{
	"mcpServers": {
		"github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] }
	}
}
```

A server named `composio` would replace the agent's Composio tools; give yours another name.

## External services (Composio)

Every agent can use [Composio](https://docs.composio.dev)'s tools to work in external services, such as Gmail, Google Calendar and Drive, through accounts of its own. Create a Composio project and an API key with **Session management** (read, write) and **Session tool execution** (write), and give it to the project. Without it, the agents have no Composio tools and say so when a task needs them.

```sh
# agentx/.env, the coordinator's, which git ignores
COMPOSIO_API_KEY=...
```

It is the variable `services.composio.apiKey` names in `agentx/agentx.json`. The key is the project's, and no agent holds it: `agentx serve` makes each agent's sessions with it and adds it to the agents' calls. `agentx dev` and `agentx server` ask for it. On a server, you can set the key in the environment of the process that runs agentx instead; a variable there wins over the file.

Each agent's Composio is its entry under `services.composio.agents` in `agentx/agentx.json`, which `init-agent` writes:

```json
"composio": {
	"apiKey": "$COMPOSIO_API_KEY",
	"webhookSecret": "$COMPOSIO_WEBHOOK_SECRET",
	"agents": {
		"main": {
			"userId": "main@my-project",
			"triggers": false,
			"session": {
				"toolkits": { "enable": ["gmail", "github"] },
				"manage_connections": { "enable": false }
			}
		}
	}
}
```

- `userId` is its Composio user id, `<agent>@<project>`. Keep it as it is: the agent's connected accounts are kept under it. To connect an account, ask the agent on a channel it answers, such as its Telegram bot, for example "connect my Gmail"; it gives you a link to sign in.
- `triggers: true` lets the agent make Composio triggers, which send it an event when something happens in a service, such as a new email, when a person asks it to watch for one ([Composio's events](run_on_a_server.md#composios-events)). Each event Composio delivers is billed.
- `session` is the policy of its sessions, in Composio's [session options](https://docs.composio.dev/docs/configuring-sessions); what you give replaces agentx's default key by key. A new agent enables seven services: Gmail, Google Calendar, Drive, Sheets and Docs, Supabase and HubSpot. Telegram is not among them: an agent reaches its bot through the [Telegram service](run_on_a_server.md#telegram). `toolkits.enable` lists the services (Composio's slugs, such as `github` or `slack`), or `["*"]` for all of them; without `toolkits`, an agent may use every service Composio has. By default an agent may ask for connections; `manage_connections.enable: false` stops it.

A change applies once `agentx serve` starts again, from each thread's next start. Details: [Composio service](../architecture/coordinator-runtime/services/composio/README.md#each-agents-entry).

## Packages

Pi packages bundle extensions, skills, prompt templates and themes, from npm, git or a local path. List them in `.pi/settings.json`:

```json
"packages": ["npm:@example/pi-tools@1.0.0"]
```

A new agent lists two: `pi-web-access`, which searches and reads the web, and `pi-doc-reader`, which lets `read` open PDF and office files ([what each gives](../architecture/agent-runtime/agent/README.md#pisettingsjson)). Change a version, or remove a line to leave a package out. [`agentx upgrade-agent`](upgrade_agentx.md) moves these two to the versions a new agentx pins, and adds neither back once removed. Keys for more search providers go in `agentx/.pi/web-search.json`.

Pi installs missing packages on the next start, into `.pi/npm/` and `.pi/git/` (gitignored).

## Workflows

A workflow handles events with a script instead of the model, such as filing every invoice email. Workflows are listed in `.pi/knowledge/workflows/workflows.json`, with their scripts in the same folder; you and the agent both edit it. A new agent has it, empty:

```json
{
	"file-invoice": {
		"description": "Files an invoice email. For events from the billing mailbox.",
		"script": "file-invoice.ts",
		"timeoutSeconds": 600
	}
}
```

`script` is a path from `.pi/knowledge/workflows/` to a `.ts` module whose default export takes the event ([send events](send_events.md#workflows) shows one). The router decides which events go to a workflow: route them in `.pi/knowledge/router/event_router.ts` ([send events](send_events.md#routing)), or tell the agent in its system prompt when to use one. A failed run is not retried; the workflow's `babysitterThread` (`main` by default) hears about it.

## How an agent's process runs

The agent's process takes its limits from `agentx.runner` in the agent's `.pi/settings.json`. All are optional:

```json
"agentx": {
	"runner": { "maxThreads": 4, "stallSeconds": 600, "routerSeconds": 60 }
}
```

| Key | Default | Meaning |
|---|---|---|
| `maxThreads` | 4 | Pi threads that run at once. Each Pi process uses about 130 MB. |
| `stallSeconds` | 600 | A Pi process that writes nothing for this long is stopped. Set it above the longest time one of the agent's tools runs without output. |
| `routerSeconds` | 60 | How long the router may take for one event. |

## Schedules

A schedule sends the agent an event at the times a cron pattern names. Schedules are listed in `.pi/knowledge/schedules/schedules.json`, which you and the agent both edit; `"isActive": false` pauses one. A new agent has it, empty:

```json
{
	"daily-report": { "cron": "0 9 * * 1-5", "content": "Write the daily report.", "threadId": "reports" },
	"new-year": { "cron": "0 0 1 1 *", "content": "Say happy new year to the team.", "fireOnce": true },
	"monthly-invoices": { "cron": "0 8 1 * *", "threadId": "workflow.file-invoices", "metadata": { "month": "last" } }
}
```

A schedule can run a [workflow](send_events.md#workflows) instead of the model: its `threadId` is `workflow.<name>`. It then needs no `content`, and the workflow reads its `metadata` as `event.metadata`. `cron` is in the agent's time zone (below). Schedules fire only under `agentx serve`, and an edit applies within a second. All the keys, such as `catchUp` for fires missed while it was down: [coordinator](../architecture/coordinator-runtime/services/scheduler/README.md).

## Removing an agent

`agentx remove-agent <name>`, in the project root, `agentx/` or `agentx/agents/`, lists what it deletes: the agent's folder, with its knowledge, its state in `agentx/storage/<name>/` (its sessions and working files), and its entry in `agentx/agentx.json`. It deletes them when you answer `y`; anything else, or Ctrl-C, keeps them. `--yes` deletes without asking. The other agents' `canSendTo` lose its name. Stop `agentx serve` first: it refuses while the agent runs.

## Removing a thread

`agentx remove-thread <thread-id> --agent <name>` deletes a thread of that agent: its sessions in `storage/sessions/<thread-id>/` and its episodes in the agent's [memory](#memory). It says what it deletes and asks first; `--yes` deletes without asking. It refuses while the thread runs, and while events wait for it. The agent itself cannot run it. An event for the thread later starts it again, empty.

## Who the agent may send to

The project's agents are listed in `agentx/agentx.json`; `agentx init-agent` adds each with an empty `description`. `agentx serve` runs only the agents listed there. Under it, an agent may send events to every other agent of the project. To allow only some, list them in its `canSendTo`:

```json
{
	"agents": {
		"support": { "description": "Answers questions about orders.", "canSendTo": ["billing", "ops"] },
		"billing": { "description": "Files invoices." },
		"ops": { "description": "Watches the servers." }
	}
}
```

The agent's system prompt lists the agents it may send to, each with its `description`, so write one line in every agent's `description` that says what it does. An event to any other agent is not sent: the send fails, and says why. An empty list allows no agent. Events this agent sends to itself are not affected, nor are those a person delivers.

## Time zone

Every time the agent sees is in its time zone: when its events were sent and what time it is, when its past episodes ran, the times Composio gives, and what `date` says in its bash and `new Date()` in its workflows. Its schedules' crons are in it too. A new agent's `.pi/settings.json` has `"timezone": null`, the machine's time zone. Name a zone to fix it, for example so that an agent on a UTC server keeps your time:

```json
"agentx": {
	"timezone": "Asia/Kolkata"
}
```

## Context

The agent keeps its context small itself ([context](../architecture/agent-runtime/pi/pi-package/context/README.md)):

- An episode is the agent's work from an event to its last answer ([episodes](../architecture/agent-runtime/pi/pi-package/episodes/README.md)). When it ends, a message gives its id and how many tokens it added, from the model's usage.
- When an episode ends and the episodes since the last request added a tenth of the window, the agent is asked to fold earlier episodes it no longer needs into summaries it writes, and gets one turn for it. The request says how, and leaves its context with that turn. It can read any episode back.
- When the context nears the window's end anyway, Pi compacts it by itself, with its own `compaction` settings.

To change how often it is asked:

```json
"agentx": {
	"memory": {
		"compaction": { "foldNudgeEvery": 40000 }
	}
}
```

`foldNudgeEvery` is a count of tokens when it is a whole number, and a share of the window when it is a fraction, such as `0.2`.

`"enabled": false` turns folds off.

## Memory

The agent remembers the episodes of all its threads: it searches them by keywords with `episode_search`, and reads any of them back with `episode_read` ([memory](../architecture/agent-runtime/pi/pi-package/memory/README.md)). Their index, `storage/memory/index.db`, is built from the threads' session files, which stay the record. An episode is in it as soon as it ends. Each thread's session indexes its own file. To build the index again, stop the agent and delete `index.db` with its `index.db-wal` and `index.db-shm` files, or the whole `memory/` folder; each thread's episodes come back when the thread next runs.

## What the agent learns

The agent keeps what it learns in `.pi/knowledge/`, beside what you wrote there: notes for its system prompt, skills, extensions, its router, workflows, schedules and webhooks. What holds in every conversation becomes a note, what holds only for some task or situation a skill, with any data it needs in the skill's folder, and nothing else goes there. The folder is checked in, so `git diff` shows what the agent changed; commit what you keep. agentx commits nothing. A new agent's settings load the folders Pi and agentx read:

```json
"extensions": ["knowledge/extensions"],
"skills": ["knowledge/skills"],
"agentx": {
	"systemPrompt": ["knowledge/system_prompt"]
}
```

Know that:

- The agent writes there when it decides to, also when an event tells it to, and what it writes applies to every later session. That includes its router, workflows and extensions, which are code that runs, and its webhooks, URLs that anyone who has one can call once the webhooks service is on. Review its changes in git.
- Each webhook's token is in `.pi/knowledge/webhooks/webhooks.json`, checked in, so whoever can read the repository can call the webhook. Ask the agent to rotate one, and it gets a new URL.
- On a server, what the agent writes reaches git only when someone commits it there, and a deploy that replaces the agent directory drops what was not committed.
