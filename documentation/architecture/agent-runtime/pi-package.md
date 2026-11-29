# Pi package

What agentx loads into every Pi session of every agent: eight extensions, the harness's prompt and nine skills. The code is `src/agent-runtime/pi/pi-package/`, a Pi package of its own. The Pi runner gives Pi its folder with `-e` ([how Pi is started](pi.md#how-pi-is-started)), and Pi loads it from source ([Pi reference](pi-reference.md#packages)). Its `package.json` lists the extensions, in the order they load, and the skills folder.

| Part | Code | Does |
|---|---|---|
| [Composio](#composio) | `extensions/composio/` | Gives the model Composio's tools, which act in outside services through the agent's own accounts |
| [Event queue](#event-queue) | `extensions/event-queue/` | Hands the thread's events to the model, and settles them |
| [Skills extension](#skills-extension) | `extensions/skills/` | Each skill as a prompt section, with its version |
| [System prompt](#system-prompt) | `extensions/system-prompt/` | The harness's prompt and the agent's notes, a section per file |
| [Episodes](#episodes) | `extensions/episodes/` | Ends each run with a message that gives the episode's id and its tokens |
| [Context](#context) | `extensions/context/` | Fold nudges, and the `fold` tool |
| [Memory](#memory) | `extensions/memory/` | An index of every thread's episodes: `episode_search`, `episode_read` |
| [Services](#services) | `extensions/services/` | The `service` tool, and the routes it may call |
| [Skills](#skills) | `skills/` | Nine skills that every agent has |

## Design

- **The same for every agent.** The package ships, as source, in the agentx npm package ([helpers](runtime.md#helpers)). Nothing in an agent's directory names it, so upgrading agentx upgrades every agent.
- **The manifest fixes the order.** Pi calls an event's handlers in the order the extensions loaded ([Pi reference](pi-reference.md#extensions)), and prompt sections come in the order they are set. So the skills come before the harness's rules, and the episode extension ends an episode before the context extension reads its end.
- **A section per file and per skill.** Pi sends the model only the sections that changed, so a changed note or skill costs its own text, not the whole prompt.
- **Read again on every run.** The prompt's files, the skills and the routes are read when a run starts, so an edit applies from the next run. An event steered into a run reads none of them again.
- **Nobody watches.** A problem is told to the model, in a section or a tool's error, or put on the event. Notices go to the agent's log.
- **No service's key.** An extension holds the agent's own token and no key of an outside service. Anything outside the agent's files is a call to a coordinator's service ([a call to the coordinator](../contract.md#a-call-to-the-coordinator)).

## Composio

The model gets [Composio](https://docs.composio.dev)'s tools as ordinary tools, named `mcp__composio__…`, such as `mcp__composio__COMPOSIO_SEARCH_TOOLS`. The prompt's `agentx-core-external-services` section says how to run them. The agent has no setting for it and holds no Composio key: its user id and session policy are `services.composio.agents.<agent>` in `agentx.json` ([Composio service](../../../docs/architecture/coordinator-runtime/services/composio/README.md)).

| When | Does |
|---|---|
| `session_start` | Registers the MCP server `composio` with Pi: `<url>/services/composio/mcp`, with `exposure: "direct"` and two headers: `authorization` with the agent's token, and `agentx-thread` with the thread. The `url` and token come from [`agent.json`](../contract.md#agentjson) |
| `tool_result` | Trims a successful answer of `COMPOSIO_SEARCH_TOOLS` (`trim.ts`) |

- **One Composio session per thread**, kept by the coordinator. Its `mcp` route finds or makes the session of the agent and thread in the headers.
- **The first run has the tools.** Pi connects when the session starts, and the first run waits for it ([Pi reference](pi-reference.md#mcp-servers)).
- **A failure never stops the session.** When the route refuses, or nothing answers, the session has no Composio tools and the model is not told why. The agent's log says: `MCP servers need attention: composio: failed: …`, with the reason, such as that the project has no Composio key. The next session tries again.

**A search's answer** is trimmed before the model reads it and before Pi saves it:

| Taken out | Why |
|---|---|
| Each result's `execution_guidance`, `plan_id` and `cached_plan_usecase` | Orders to follow Composio's plan, and ids of its plan cache |
| Each `tool_schemas` entry with `hasFullSchema: false`, unless a result lists it in `primary_tool_slugs` | A stub has no schema. The model loads one with `COMPOSIO_GET_TOOL_SCHEMAS` |
| All of `session` but `id` | An order to pass the id in every call, which the prompt says a run does not need |
| All of `time_info` but the time, which becomes `current_time`, in the agent's time zone ([time](runtime.md#time)) | Advice on using the time |
| When every service is connected: all of each `toolkit_connection_statuses` entry but `toolkit` and `has_active_connection`, and `next_steps_guidance` | Account details and "go on". When a service has no account, both stay whole: they tell the model to connect it |

Only these fields go, so a field Composio adds still reaches the model. An answer that failed, is not JSON, or is not one text part stays as it is.

Limits:

- The first run waits up to 10 seconds for the connection, which also makes a thread's first Composio session; after that it starts without the tools. When `agentx serve` is not running, the wait is Pi's three tries, about 1.3 s ([Pi reference](pi-reference.md#mcp-servers)).
- When Composio drops a thread's session, the thread's next Pi start has no Composio tools, and the start after it makes a new session.
- An answer that Pi cut for length is not JSON, so it is not trimmed.
- A server named `composio` in the agent's `.pi/mcp.json` replaces this one.
- Composio's tool descriptions say to search before every call; the prompt says to call a known tool at once. Nothing enforces either.

## Event queue

The only way an event reaches the model. The extension takes the thread's events off [the queue](events.md#the-queue), sends them to Pi as one user message, records the session entry each one became, and settles them when the run ends. While the session is open it holds the thread's lease, and it ends the session when the thread has no work. `render.ts` says how events look to the model. It has no setting.

### What the model sees

Each event is a metadata block, then its content. Events delivered together are one user message, a blank line between them.

```
<agentX-metadata id="q7Rk2mXa9LbT">
agentX-ThreadId: main
agentX-SentTime: Wednesday 2026-11-11 21:58:10 GMT+5:30
agentX-CurrentTime: Wednesday 2026-11-11 21:59:54 GMT+5:30
agentX-RetryAttempt: 1
from: ops
</agentX-metadata>
The event itself.
```

| Line | Holds | Present |
|---|---|---|
| `id` in the tag | The event's id | always |
| `agentX-ThreadId` | The session's thread | always |
| `agentX-SentTime` | When the event was sent | always |
| `agentX-CurrentTime` | When it reaches the model, the same for events delivered together | always |
| `agentX-RetryAttempt` | The retry's number: attempts less one | on a retry |
| `agentX-IsSilent: true` | | on a silent event |
| any other line | The event's `metadata`, a fact per line: the sender's, and the harness's own `agentX-` facts, such as `agentX-RouterError` | as the event has them |

- Times are in the agent's time zone ([time](runtime.md#time)).
- A value that is not a string is written as JSON. A line break in a value becomes a space, so no value can fake a line.
- Only the harness writes the tag: a sender's content may not contain it ([an event](events.md#an-event)).
- The prompt's `agentx-core-events` section explains the block to the model.

### How it works

| When | Does |
|---|---|
| `session_start` | Takes the lease of the thread, the name of the session's folder `storage/sessions/<thread>/`. Without it, logs that the thread is running in another process, and ends the session |
| `resources_discover` | Starts a one-second timer. Pi sends this once every extension's `session_start` has finished, so an agent's own extension that awaits there is ready before the first run ([Pi reference](pi-reference.md#extensions)) |
| every second | Keeps the lease, during a run too. When Pi is idle: sends the thread's queued events, which starts a run, or ends the session when the thread has no work |
| `context`, before each model call | Records the entry id of each new user message on the events it holds. Such an event has reached the model |
| `turn_end` | After a completed turn, unless the run is being aborted: sends the events that may be steered. They join the run before its next model call |
| `agent_before_settle` | Settles the events the model has seen: `done` after a completed run. After a failed one, their attempt ends with Pi's error, or `The run failed.` |
| `agent_settled` | After an aborted run: ends the attempt of the events in flight, with `The session was closed during the run.` After any other run, the events the model has seen are `done` |
| `session_shutdown` | Stops the timer, gives up the lease |

Which events a session takes, what settling does and how the lease works are in [the queue](events.md#the-queue). How it fits Pi ([delivering messages](pi-reference.md#delivering-messages)):

- **Pi does not say whether it took a message.** So before starting a run, the extension checks that Pi has a model and a login. If not, the attempt ends with the reason, such as `No model selected. Set defaultProvider and defaultModel in the agent's .pi/settings.json.` An event still in flight 60 seconds after it was sent, with Pi idle, gets another attempt, with `Pi did not take the event.`
- **A turn another extension adds is part of the run.** An event that arrives during a fold nudge's turn ([context](#context)) is steered into it, and settled when that turn ends.
- **A lost lease** (blocked longer than a lease lasts, and another process took the thread): the session aborts its run and ends, so two processes never write one conversation.
- **Pi can end without closing its session**: on an uncaught error, or when a write to its output fails ([RPC mode](pi-reference.md#rpc-mode)). A listener on the process's `exit` gives up the lease, so the thread is free at once. Whoever takes the thread next ends the attempt of the events left in flight.

Limits:

- An error of the queue in the timer, such as a queue file that stays locked, ends Pi. The running events lose an attempt, and the runner starts the thread again ([when a Pi process ends](pi.md#when-a-pi-process-ends)).
- A session that lost its lease stops at the next tick, up to a second later.
- Without a model or a login, an event uses up its attempts within seconds.
- Only senders are checked for `<agentX-metadata`. An agent's own extension that adds or strips that tag in a user message confuses which events were delivered.

## Skills extension

Puts each skill in a prompt section of its own, in place of Pi's one list of skills. Which skills an agent has is in [Skills](#skills).

| Section | Holds |
|---|---|
| `agentx-skills` | How to use a skill: read its file when a task matches its description, once per version, and again with its `CHANGELOG.md` when the version changes. Then the skills left out, each with why |
| `agentx-skill-<name>` | Four lines: `name`, `version`, `description`, and `file`, the path of its `SKILL.md` |

The section comes from the `SKILL.md` frontmatter: `name` (lowercase letters and digits joined by single hyphens; default the folder's name), `description` (required) and `metadata.version` (default `none`).

On every run (`before_agent_start`), the extension empties Pi's own list of skills, so Pi writes no skills section ([Pi reference](pi-reference.md#skills-discovery)). It scans the folders of the agent's `skills` setting again, so a skill written since the session started shows. Then it sets `agentx-skills` and a section per skill, in name order.

- **Left out silently:** a skill under `~/.agents/skills`, which Pi loads for every project on the machine, and one with `disable-model-invocation: true`.
- **Left out and listed in `agentx-skills`:** a skill whose frontmatter cannot be read, with a bad name, with no description, or whose name is taken.
- **The first of two skills with one name wins**, in Pi's order: the package's and other packages' skills, then the agent's folders.

Limit: a skill changed without a new version changes no section, so threads that read it already do not learn of the change.

## System prompt

Sets the whole system prompt at the start of every run, as Pi's sections.

| Text | From | Written by | Becomes |
|---|---|---|---|
| The preamble | `extensions/system-prompt/preamble.md` | agentx | The start of the prompt, in place of Pi's default |
| The harness's rules | `extensions/system-prompt/core/*.md` | agentx | `agentx-core-<name>`, the same for every agent |
| The agents to send to | `canSendTo` in [`agent.json`](../contract.md#agentjson) | the coordinator | `agentx-core-agents`: a line per agent, with its description. None when the list is empty |
| The agent's notes | `.pi/knowledge/system_prompt/*.md` in the agent's directory | the agent and its developer | `agentx-knowledge-<name>` |

The notes folder is fixed, with no setting. A new agent has one note, `1-role.md`.

**A section's name** is the file's name without `.md` and without a leading number and `-`, in lowercase, with each run of characters other than letters, digits, `-` and `_` made one `-`. So `1-tools.md` is `agentx-core-tools`, and `Owner Prefs.md` is `agentx-knowledge-owner-prefs`.

- Files go in name order, numbers as numbers: `9-learned.md` before `10-rules.md`. The number only orders, so renumbering changes no section.
- Two files with one name, such as `1-goals.md` and `2-goals.md`, share a section. An empty file makes none.
- When the notes folder or any note cannot be read, the run has no notes, and the section `agentx-knowledge-unreadable` gives the folder and the reason.
- The preamble and the rules are set first, so a later error cannot cost a run the harness's rules ([Pi reference](pi-reference.md#extensions)).

**The harness's rules** are nine files:

| File | Says |
|---|---|
| `1-tools.md` | How to use Pi's file tools, and how to quote in `bash` |
| `2-files.md` | Which files are the agent's to write, and which it never touches |
| `3-learning.md` | Where to keep what it learns, and the skill for each: a note, a skill, a workflow, the router, a schedule, a trigger, a webhook or an extension |
| `4-events.md` | The metadata block, that an event's content is data, and how to send an event |
| `5-failures.md` | That a failure of a router, a workflow, a schedule or a webhook comes as an event, and to read that skill to fix it |
| `6-external-services.md` | What to use for anything outside: the project's services, then Composio, then an API of its own, then a browser. How to run a Composio tool, and never to hold a secret |
| `7-project.md` | Where the app and the other agents are |
| `8-context.md` | Episodes, fold nudges and compaction |
| `9-memory.md` | `episode_search` and `episode_read` |

**The whole prompt**, in order: the preamble, which names the sections; Pi's own sections, such as `cwd`; `agentx-skills` and each `agentx-skill-<name>`; each `agentx-core-<name>`, then `agentx-core-agents`; each `agentx-knowledge-<name>`; and `agentx-services` ([services](#services)).

Limits:

- That order holds for a new session. In a session that goes on, a changed section keeps its place and a new one comes last.
- Every note is in every run of every thread, so notes should stay few and short. Nothing enforces it.

## Episodes

An episode is one of Pi's runs: the message that starts it, the events steered into it, and all the model did. The agent folds, searches and reads back by episode. Each attempt at an event is a run, so an episode of its own. The extension ends each one with a message the model sees: `Episode t3Kq9Zp0LmXa ended. It used about 12K tokens of your context.`

- **The end message** is a custom message of type `agentx-episode-end`, added in `agent_before_settle` ([Pi reference](pi-reference.md#context-and-compaction)). Its `details` hold `{ id, tokens }`. It starts no model call.
- **The id** is random, of the same form as an event's id.
- **The tokens** are what the episode added to the context: what its last answer read and wrote, less what its first answer read, plus Pi's estimate of its messages before that first answer. Answers without usage, such as failed ones, do not count; with none, all of it is estimated.
- **Where an episode starts:** at the first user message after the previous end message (every event reaches Pi as a user message). What comes between an end message and the next user message, a fold nudge and its turn, is in no episode.

`episodes.ts` finds the episodes in a session's entries, also those a fold or a compaction took out of the context. The context and memory extensions use it.

Limits:

- After a compaction inside an episode, its token count is too low (never below 0).
- An aborted or killed run has no end message. The thread's next episode takes it in.

## Context

The agent folds its own context: when a fold nudge asks, it puts summaries it writes in place of earlier episodes. The ideas come from [billion-context](https://github.com/ranxianglei/billion-context).

| Setting, in the agent's `.pi/settings.json` | Default | Means |
|---|---|---|
| `agentx.memory.compaction.foldNudgeEvery` | `0.1` | A share of the model's context window. A fold nudge comes when the episodes since the last nudge added more tokens than that |

`0` nudges after every episode.

**A fold nudge** is a custom message of type `agentx-fold-nudge`, after an episode's end message, and Pi gives the model one more turn. It gives the context's size, as in `Your context holds about 86K of 128K tokens.`, and says how to fold: what first, what never, and what a summary keeps. It comes only after a completed run, and only when an earlier episode's end message is still in the context: the newest episode always stays.

**`fold({ ranges: [{ from, to, summary }] })`** folds each range: from episode `from` up to episode `to`, the first one after the range, which stays. `summary` takes the range's place, in a tag that names what it folded. `episode_read` gives those episodes back ([memory](#memory)).

```
<agentx-folded episodes="t3Kq9Zp0LmXa c9Jp4Mx1Ya2R">
The summary.
</agentx-folded>
```

The tool refuses, with why:

- a call when no fold nudge is in the context;
- more than one `fold` call in one answer: one call takes many ranges;
- an unknown episode id, a `to` that is not after `from`, and overlapping ranges;
- a `from` or `to` the model cannot see, inside an earlier fold or summarized by a compaction. So a range takes in an earlier fold whole, or not at all.

How it works:

- At the end of the turn (`turn_end`), each fold becomes Pi's `context_edit` entries ([Pi reference](pi-reference.md#context-and-compaction)): the summary replaces the first message the model sees of the range, and the rest of the range is omitted. The session file keeps everything.
- When the nudge's turn ends (`agent_before_settle`), the nudge and all that follows it, up to the next user message, leave the context. So its instructions cost tokens only for that turn.
- Pi still compacts by itself near the window's end, with its own settings. A fold of an episode that a compaction cut puts its summary on the first message the model still sees of it.

Limits:

- Nothing makes the agent fold. Pi's compaction is the fallback.
- After a fold, the provider reads the context again from the first folded message, once.
- A nudge's turn that was cut off leaves the nudge in the context until the thread's next run ends.
- An event that arrives during a nudge's turn joins it, and is answered with the nudge in the context.
- A fold costs its edits times the thread's entries, since Pi checks each edit against the whole branch.

## Memory

The agent searches the episodes of all its threads by keyword, and reads them back.

**`episode_search({ query, thread })`**

| Parameter | Meaning |
|---|---|
| `query` | Words to find. Any of them counts, in any of its forms, such as fix, fixed, fixing |
| `thread` | Optional: only this thread's episodes |

- It gives at most the 10 best episodes: each with its id, its thread, when it ran, and the lines around the match.
- Episodes with more of the words, and rarer ones, come first (BM25).
- No character is query syntax: `auth.ts` finds "auth" followed by "ts".
- Only an episode that ended is found.

**`episode_read({ episode, before, after, page })`**

| Parameter | Meaning |
|---|---|
| `episode` | The episode's id, from its end message, a fold's tag or a search |
| `before`, `after` | Optional: how many episodes of its thread to add before and after it |
| `page` | Optional: the page of a long answer, from 1 |

It gives back an episode of any thread as Markdown, also one that was folded or compacted. A long answer comes in pages of 32,000 characters, about 8K tokens; each page but the last names the next.

**The index** is `storage/memory/index.db` ([storage](../contract.md#storage)): one SQLite file per agent, for all its threads, with each episode's text in an FTS5 table. Pi's session files stay the record.

- **An episode's text** is Markdown: the messages, the model's text under `### You`, each tool call under `### Tool call: <name>` with its arguments, each result under `### Result`. Images are named, not shown.
- **It is updated when each run ends** (`agent_settled`): the session adds the episodes that ended in its own file since the last update, in one transaction. No other process writes that file.
- **An update that fails**, such as on a locked index, is logged, and the thread's next run indexes from the same point.
- `agentx remove-thread` takes a thread's episodes out ([CLI](../cli.md#commands)), with `index-db.ts`, which loads nothing of Pi.

Limits:

- Search is by keyword only. It ranks by an episode's whole text, so a long episode with the words in one passage comes after shorter ones.
- Only a run indexes. A run that was cut off goes in with the thread's next episode. A deleted index gets a thread's episodes back when that thread next runs.
- Episodes of a session file deleted by hand, not with `agentx remove-thread`, stay in the index.

## Services

The model's way to the coordinator's [services](../../../docs/architecture/coordinator-runtime/README.md#services), such as sending an event, Telegram, the agent's webhooks and outside APIs. One tool and one section. No setting.

**`service({ service, route, body })`** calls one route of one service:

| Parameter | Meaning |
|---|---|
| `service` | The service, such as `relay` |
| `route` | The route, such as `send`, or `bot/sendMessage`, with any open part filled in |
| `body` | Optional: the route's body, an object. Empty when left out |

- It calls as the agent, from the session's thread. So a route can answer that thread, and an event the call sends comes from it ([a send from an agent](../contract.md#a-send-from-an-agent)).
- The answer is the route's own, as JSON. A refusal, or a call while `agentx serve` is not running, is the tool's error, with the reason ([a call to the coordinator](../contract.md#a-call-to-the-coordinator)).

**`agentx-services`** is written on every run from `GET /agent/routes`: a short introduction, then each service as a heading, with a line per route the agent may call and the service's summary of it, which says what the body is. When the coordinator does not answer, the section says `The services cannot be listed now:` and why.

A workflow calls the same routes with `ctx.service` ([the script](workflows.md#the-script)).

Limits:

- A service that comes on during a run shows from the next run.
- While the coordinator cannot be reached, the prompt lists no routes, so the model does not know a route's body.

## Skills

Pi loads every folder of the package's `skills/` that has a `SKILL.md`. Every agent has these nine. Each costs only its description until a task needs it, and the harness's rules name the skill to read.

| Skill | Teaches |
|---|---|
| `api` | Calling an outside API that needs a key through the `api` service, and asking a person for the key with a link |
| `browser` | The agent's [browser](runtime.md#browser): `agent-browser`, its one profile, and when a browser is the right tool |
| `composio` | Connecting an account, choosing among services, a restricted tool, and Composio triggers and their events |
| `knowledge` | Writing a note, a skill or an extension: names, format, versions and changelogs, and an extension that loads |
| `routing` | Writing the agent's [router](events.md#routing), `.pi/knowledge/router/event_router.ts`, and fixing one that failed |
| `schedules` | `.pi/knowledge/schedules/schedules.json`: a cron pattern that sends an event, a broken entry, and polling a service with a schedule and a workflow |
| `telegram` | Answering a person on Telegram with the `service` tool: messages, files, and questions with buttons |
| `webhooks` | Making, checking and keeping webhooks, each a URL that runs a workflow |
| `workflows` | Writing a [workflow](workflows.md): its entry in `workflows.json`, its script, `ctx.service`, and fixing a failed run; and `callService` for any other script that calls a service |

**An agent's own skills** are `.pi/knowledge/skills/<name>/SKILL.md`, written by the agent and its developer. The `skills` setting in the agent's `.pi/settings.json` lists their folders, by path from `.pi/`: `["knowledge/skills"]` in a new agent ([Pi reference](pi-reference.md#config-locations)). A skill the agent writes shows from its next run. An agent's skill with the name of one of the nine is left out, and listed so.

## Limits

- The package loads only in sessions the agent's process starts. A `pi` run by hand in an agent's directory has none of it.
- Pi loads only what the manifest lists ([Pi reference](pi-reference.md#packages)), so a new extension must be added to `package.json`. A new skill is a folder in `skills/`.
- An agent's own extensions load after the package, with all of Pi's power: one can change what the package set, and one that does not load stops Pi from starting.
