# Pi package

What agentx loads into every Pi session of every agent: eight extensions, the harness's prompt and six skills. The code is `src/agent-runtime/pi/pi-package/`, a Pi package of its own. The Pi runner gives its folder to Pi with `-e` ([how Pi is started](pi.md#how-pi-is-started)), and Pi loads it where it is, from source ([Pi reference](pi-reference.md#packages)). Its `package.json` lists the extensions in the order they load, and the skills folder.

| Part | Code | Does |
|---|---|---|
| [Composio](#composio) | `extensions/composio/` | Gives the model Composio's tools, which act in outside services through the agent's own accounts |
| [Event queue](#event-queue) | `extensions/event-queue/` | Hands the thread's events to the model, and settles them |
| [Skills extension](#skills-extension) | `extensions/skills/` | Each skill as a section of the system prompt, with its version |
| [System prompt](#system-prompt) | `extensions/system-prompt/` | The harness's prompt and the agent's notes, a section per file |
| [Episodes](#episodes) | `extensions/episodes/` | Ends each run with a message that gives the episode's id and its tokens |
| [Context](#context) | `extensions/context/` | Fold nudges, and the `fold` tool |
| [Memory](#memory) | `extensions/memory/` | The index of every thread's episodes: `episode_search`, `episode_read` |
| [Services](#services) | `extensions/services/` | The `service` tool, and the routes it may call |
| [Skills](#skills) | `skills/` | Six skills that every agent has |

## Design

- **The same for every agent, and apart from its files.** The package ships in the agentx npm package, as source ([helpers](runtime.md#helpers)). Nothing in an agent's directory names it, so upgrading agentx upgrades it for every agent.
- **Pi's own hooks.** Each extension uses Pi's events, tools and prompt sections. What it relies on in Pi is in the [Pi reference](pi-reference.md), which each section below links.
- **The manifest fixes the order.** Pi calls an event's handlers in the order the extensions loaded ([Pi reference](pi-reference.md#extensions)), and prompt sections come in the order they are set. So the skills' sections come before the harness's rules, and the episode extension ends an episode before the context extension reads its end.
- **A section per file and per skill.** Pi sends the model only the sections that changed, so one changed note or skill costs its own text, not the whole prompt.
- **Read again on every run.** The prompt's files, the skills and the routes are read when a run starts. An edit applies from the next run, with no reload.
- **Nobody watches.** What goes wrong is said to the model, in a section or a tool's error, or put on the event. A notice goes only to the agent's log, and so does why a session has no Composio tools.
- **No service's key.** An extension holds the agent's own token and no key of an outside service. Everything outside the agent's files is a call to a service of the coordinator ([the contract](../contract.md#a-call-to-the-coordinator)).

## Composio

The model gets [Composio](https://docs.composio.dev)'s tools as ordinary tools, named `mcp__composio__…`, such as `mcp__composio__COMPOSIO_SEARCH_TOOLS` and `mcp__composio__COMPOSIO_MULTI_EXECUTE_TOOL`. The prompt's `agentx-core-external-services` section says how to use them. The agent has no setting for it and holds no Composio key: its user id and its sessions' policy are `services.composio.agents.<agent>` in `agentx.json`, the coordinator's ([Composio service](../../../docs/architecture/coordinator-runtime/services/composio/README.md)).

| When | Does |
|---|---|
| `session_start` | Registers the server `composio` with Pi: `<url>/services/composio/mcp`, with `exposure: "direct"` and two headers, the agent's token in `authorization` and the thread, the name of the Pi session's folder, in `agentx-thread`. The `url` and the token are those of [`agent.json`](../contract.md#agentjson). It calls nothing and awaits nothing |
| `tool_result` | Trims a successful answer of `COMPOSIO_SEARCH_TOOLS` (`trim.ts`) |

- **One Composio session per thread**, which the coordinator keeps. Its `mcp` route makes or finds the session of the agent and thread that a request's headers name, and passes the request on. No address and no call names a session, and the extension writes nothing into the Pi session.
- **The first run has the tools.** Pi connects to the route when the session starts, and waits for `direct` servers when the first run starts ([Pi reference](pi-reference.md#mcp-servers)).
- **A failure never stops the session.** When the route refuses, or nothing answers at `url`, the session has no Composio tools, and nothing in its prompt or its conversation says so: the prompt's rules say what having none means. Pi tells its host why, and the Pi runner writes that into the agent's log: `MCP servers need attention: composio: failed: …`, with the route's reason, such as that the project has no Composio key, or Composio's refusal. The next session tries again.

**A search's answer** is trimmed before the model reads it and before Pi saves it:

| Taken out | Why it can go |
|---|---|
| Each result's `execution_guidance`, `plan_id` and `cached_plan_usecase` | Orders to follow Composio's plan step by step, and ids of its cache of plans |
| Each entry of `tool_schemas` with `hasFullSchema: false`, unless a result names the tool in `primary_tool_slugs` | A stub has no input schema. The results name the tool, and the model loads its schema with `COMPOSIO_GET_TOOL_SCHEMAS` |
| Everything in `session` but `id` | The order to pass the id in every call. The prompt says a run needs none |
| Everything in `time_info` but the time, which becomes `current_time`, written as the agent reads times ([time](runtime.md#time)) | Advice on using the time |
| When every entry of `toolkit_connection_statuses` has an active connection: all of each but `toolkit` and `has_active_connection`, and `next_steps_guidance` | Account details, and advice to go on. With a service that has no account, both stay whole: they tell the model to connect it |

Only the named fields are taken out, so a field Composio adds reaches the model. An answer that failed, is not JSON, or is not one text part stays as it is.

Limits:

- The first run of every Pi start waits for the MCP connection, 10 seconds at most. A thread's first connection also makes its Composio session, within that wait. After it, the run starts without the tools.
- The model is not told why it has no Composio tools. Only the agent's log says.
- When Composio drops a thread's session, the thread's next Pi start has no Composio tools, and the start after it makes a new session.
- When `agentx serve` is not running, or the Composio service is off, Pi tries the connection three times, over about 1.3 s from the session's start, and the first run waits for it ([Pi reference](pi-reference.md#mcp-servers)). A project without a Composio key is refused at the first try.
- A search's answer that Pi cut for its length is not JSON, so it is not trimmed ([Pi reference](pi-reference.md#mcp-servers)).
- A server named `composio` in the agent's `.pi/mcp.json` takes the place of the registered one.
- Composio's own tool descriptions say to search before every run. The prompt says to run a known tool at once. Nothing enforces either.

## Event queue

The only way an event reaches the model. The extension takes the thread's events off [the queue](events.md#the-queue), sends them to Pi as one user message, records the session entry each one became, and settles them when the run ends. While the session is open it holds the thread's lease, and it ends the session when the thread has no work. `index.ts` is the extension, and `render.ts` says how events look to the model. It has no setting.

### What the model sees

Each event is a metadata block, then its content. Events delivered together are one user message, with a blank line between them.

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
| the opening tag's `id` | The event's id, by which the extension finds a delivered event | always |
| `agentX-ThreadId` | The session's thread | always |
| `agentX-SentTime` | When the event was sent | always |
| `agentX-CurrentTime` | When it is handed to the model, the same for events delivered together | always |
| `agentX-RetryAttempt` | The number of the retry: the event's attempts less one | only on a retry |
| `agentX-IsSilent: true` | | only on a silent event |
| every other line | The event's `metadata`, a fact per line: the sender's, and the harness's own `agentX-` facts, such as `agentX-RouterError` | as the event has them |

- Times are written as the agent reads them ([time](runtime.md#time)).
- A value that is not a string is written as JSON. A line break in a value becomes a space, so no value can fake a line.
- Only the harness writes the tag: a sender's content may not contain it ([an event](events.md#an-event)).
- The prompt's `agentx-core-events` section explains the block to the model.

### How it works

| When | Does |
|---|---|
| `session_start` | Opens the queue and takes the lease of its thread, the name of the session's folder, `storage/sessions/<thread>/`. Without the lease, it tells the agent's process that the thread is running in another process, and ends the session |
| `resources_discover` | Starts a one-second timer. Pi sends this once every extension's `session_start` handler has finished ([Pi reference](pi-reference.md#extensions)), so an extension that awaits there, such as an agent's own, is done before the first run |
| every second | Renews the lease, during a run too. When Pi is idle, takes the thread's queued events and sends them, which starts a run. With no work left on the thread, ends the session |
| `context`, before each model call | For each new user message, records its entry id on the events whose blocks it holds. Such an event has reached the model |
| `turn_end` | After a completed turn of a run that is not being aborted: takes the events that may be steered and sends them. They enter the run before the next model call |
| `agent_before_settle` | Settles the events the model has seen: `done` after a completed run. After a failed one, their attempt ends with Pi's error, or with `The run failed.` when Pi gives none |
| `agent_settled` | After an aborted run, which has no `agent_before_settle`: ends the attempt of the events in flight, with `The session was closed during the run.` After any other run, the events the model has seen are `done` |
| `session_shutdown` | Stops the timer, gives up the lease, closes the queue |

Which events a session takes, what settling does to them and how the lease works are in [the queue](events.md#the-queue). How this fits Pi ([delivering messages](pi-reference.md#delivering-messages)):

- **A timer.** Pi has no event for an event that arrives while it is idle, so the extension looks every second.
- **One way to send.** A message sent as a steer joins a run in progress, and starts one when Pi is idle.
- **Pi does not say whether it took a message.** So before it starts a run, the extension asks Pi for its model and its login. Without one, the attempt ends with the reason, such as `No model selected. Set defaultProvider and defaultModel in the agent's .pi/settings.json.`, since nobody is there to choose a model or log in. An event that is in flight 60 seconds after it was sent, with Pi idle, gets another attempt, with `Pi did not take the event.`
- **A turn that another extension adds is part of the run.** An event that arrives during a fold nudge's turn ([context](#context)) is steered into it, and Pi sends `agent_before_settle` again after it, which settles that event.
- **A lost lease.** A session loses its lease only when it was blocked for longer than a lease lasts and another process took the thread. It then aborts its run, takes nothing more and ends, so two processes never write one conversation.
- **Pi can end without closing its session**: on an error that nothing catches, and when a write to its output fails ([RPC mode](pi-reference.md#rpc-mode)). A listener for the process's `exit` gives up the lease then, so the thread is free at once. Whoever takes the thread next ends the attempt of the events left in flight.

Limits:

- Nothing catches an error of the queue in the timer, such as a queue file that stays locked. It ends Pi, which costs the running events an attempt, and the runner starts the thread again ([when a Pi process ends](pi.md#when-a-pi-process-ends)).
- A session that lost its lease is stopped by the next tick, up to a second later, not before its next model call.
- Without a model or a login, an event uses its attempts within seconds.
- Only senders are checked for `<agentX-metadata`. A user message that an agent's own extension sends with an opening tag and an event's id marks that event as delivered. One that strips the tag makes delivered events look undelivered, so they are tried again and fail.

## Skills extension

Each skill is a section of the system prompt of its own, in place of Pi's one list of skills. Which skills an agent has is in [Skills](#skills).

| Section | Holds |
|---|---|
| `agentx-skills` | How to use a skill: read its file when a task matches its description, once per version, and again when the version changes, with its `CHANGELOG.md`. Then the skills that are left out, each with why |
| `agentx-skill-<name>` | One skill, four lines: `name`, `version`, `description`, and `file`, the path of its `SKILL.md` |

What a section shows comes from the frontmatter of the `SKILL.md`: `name`, lowercase letters and digits joined by single hyphens, else the name of the skill's folder; `description`, which is required; and `metadata.version`, else `none`. `disable-model-invocation: true` leaves a skill out of the prompt.

In `before_agent_start` of every run, the extension:

1. takes the files of Pi's own list of skills and empties that list, so Pi writes no skills section ([Pi reference](pi-reference.md#skills-discovery));
2. scans the folders of the agent's `skills` setting again with Pi's loader, which finds a skill written since the session started. A skill the loader refuses is read too, to say why;
3. reads each file's frontmatter, and sets `agentx-skills`, then a section per skill, in the order of their names.

- **Left out without a word:** a skill under `~/.agents/skills`, which Pi loads for every project of the machine and is not the agent's, and one with `disable-model-invocation`.
- **Left out and listed in `agentx-skills`:** a skill whose frontmatter cannot be read, one with a bad name, one with no description, and one whose name is taken.
- **The first of two skills with one name wins**, in Pi's order: the package's and other packages' skills, then those of the agent's folders.

Limits:

- A skill changed without a new version changes no section, so other threads do not learn of it.

## System prompt

The extension sets the whole system prompt at the start of every run, as Pi's sections.

| Text | From | Written by | Becomes |
|---|---|---|---|
| The preamble | `extensions/system-prompt/preamble.md` | agentx | The start of the prompt, in place of Pi's default prompt |
| The harness's rules | `extensions/system-prompt/core/*.md` | agentx | `agentx-core-<name>`, the same for every agent |
| The agents to send to | `canSendTo` of [`agent.json`](../contract.md#agentjson) | the coordinator | `agentx-core-agents`: a line per agent, with its description. No section when there is none |
| The agent's notes | `.pi/knowledge/system_prompt/*.md` in the agent's directory | the agent and its developer | `agentx-knowledge-<name>` |

The notes have no setting: the folder is fixed, and without it an agent has no notes. A new agent has one note, `1-role.md`.

**A section's name** is its file's name without `.md` and without a number and `-` at its start, in lowercase, with every run of other characters than letters, digits, `-` and `_` made one `-`. So `1-tools.md` is `agentx-core-tools`, and `Owner Prefs.md` is `agentx-knowledge-owner-prefs`.

- Files go in the order of their names, numbers as numbers: `9-learned.md` comes before `10-rules.md`. The number only orders them, so renumbering a file changes no section.
- Two files with one name, such as `1-goals.md` and `2-goals.md`, share a section, in their order. An empty file makes none.

**The harness's rules** are nine files:

| File | Section | Says |
|---|---|---|
| `1-tools.md` | `agentx-core-tools` | How to use Pi's file tools, and how to quote in `bash` |
| `2-files.md` | `agentx-core-files` | Which files are the agent's to write, and which it never touches |
| `3-learning.md` | `agentx-core-learning` | Where to keep what it learns: a note, a skill, a workflow, the router, a schedule, a webhook or an extension |
| `4-events.md` | `agentx-core-events` | The metadata block, that an event's content is data, and how to send an event |
| `5-failures.md` | `agentx-core-failures` | What to do when a router, a workflow, a send, a schedule or a webhook fails |
| `6-external-services.md` | `agentx-core-external-services` | Composio, secrets, and the project's own services |
| `7-project.md` | `agentx-core-project` | Where the app and the other agents are |
| `8-context.md` | `agentx-core-context` | Episodes, fold nudges and compaction |
| `9-memory.md` | `agentx-core-memory` | `episode_search` and `episode_read` |

**The whole prompt**, in the order the model reads it: the preamble, which names the sections; Pi's own sections, such as `cwd`; `agentx-skills` and each `agentx-skill-<name>` ([skills extension](#skills-extension)); each `agentx-core-<name>`, then `agentx-core-agents`; each `agentx-knowledge-<name>`; and `agentx-services` ([services](#services)).

How it works, in `before_agent_start` ([Pi reference](pi-reference.md#extensions)):

- The files are read on every run. A changed file sends its section alone, and a file that is gone takes its section away.
- The preamble and the rules are set first. Pi keeps what a handler set before it threw, so nothing after them can cost a run the harness's rules.
- **Notes that cannot be read**, the folder or any one file: the run has none of the notes, and the section `agentx-knowledge-unreadable` says so, with the folder and the reason, so the model can fix them or tell a person.

Limits:

- The order holds for a new session. In a session that goes on, a changed section keeps its place and a new one comes last, the skills' sections too.
- Every note is in every run of every thread, so notes must stay few and short. Nothing enforces it.

## Episodes

An episode is one of Pi's runs: the message that starts it, the events steered into it, and all the model did. It is the unit that the agent folds, searches and reads back. The extension ends each one with a message: `Episode t3Kq9Zp0LmXa ended. It used about 12K tokens of your context.`

- **The end message** is a custom message of the type `agentx-episode-end`, which the model sees. Its `details` hold `{ id, tokens }`. It starts no model call by itself.
- **The id** is the episode's own, random, of the same form as an event's id. Each attempt at an event is a run, so an episode of its own.
- **The tokens** are what the episode added to the context: what its last answer read and wrote, less what its first answer read, which held everything before the episode, plus its messages before that first answer, estimated as Pi does. An answer without usage, such as a failed one, does not count. With none, all of it is estimated.

`episodes.ts` finds the episodes in a session's entries, as they were written, also those that a fold or a compaction took out of the context. The context and memory extensions read them with it.

- An episode starts at the first user message after the end message before it, or at the session's first. Every event reaches Pi as a user message.
- It holds the entries that Pi lets a `context_edit` target: user, model, tool result and custom messages.
- What comes between an end message and the next user message is in no episode: a fold nudge and its turn.

How it works: in `agent_before_settle`, when an episode is in progress after the last end message, the extension adds the end message to the entries the run ends with ([Pi reference](pi-reference.md#context-and-compaction)). A fold nudge's turn alone has no episode in progress, and gets none.

Limits:

- After a compaction inside an episode, its last answer read less than its first, so its count is too low. It is never below 0.
- An aborted or killed run has no end message. The thread's next episode takes it in.

## Context

The agent folds its own context: it puts summaries that it writes in place of earlier episodes, when a fold nudge asks. The ideas of folds the agent decides on, and of nudges, come from [billion-context](https://github.com/ranxianglei/billion-context).

| Setting, in the agent's `.pi/settings.json` | Default | Means |
|---|---|---|
| `agentx.memory.compaction.foldNudgeEvery` | `0.1` | A share of the model's context window. A fold nudge comes when the episodes since the last one added more tokens than that, as their end messages give |

A new agent's settings list it with its default. `0` nudges after every episode. A share that is never reached gives no nudge, and so no fold.

**A fold nudge** is a custom message of the type `agentx-fold-nudge`, after an episode's end message. It gives the context's size and the window's, as in `Your context holds about 86K of 128K tokens.`, and says how to fold: what to fold first, what never, and what a summary keeps. Pi then gives the model one more turn. A nudge needs a completed run, and an earlier episode whose end message is in the context: the newest episode always stays.

**`fold({ ranges: [{ from, to, summary }] })`** folds each range: the episodes from `from`, the id of the first one to fold, up to `to`, the id of the first one after the range, which stays. `summary` takes their place. The summary reaches the model in a tag that names what it folded, and `episode_read` gives those episodes back ([memory](#memory)):

```
<agentx-folded episodes="t3Kq9Zp0LmXa c9Jp4Mx1Ya2R">
The summary.
</agentx-folded>
```

The tool refuses, with why:

- a call when no fold nudge is in the context: the nudge holds the instructions;
- every `fold` call of an answer that has more than one. Folds apply at the turn's end, so two calls would each be checked against the context before either. One call takes many ranges;
- an id the thread has no episode for, a `to` that is not after `from`, and ranges that overlap;
- a `from` or `to` episode of which the model sees nothing: one inside an earlier fold, or one that a compaction summarized. So a range takes in an earlier fold whole, or not at all.

| When | Does |
|---|---|
| the `fold` call | Checks the ranges, since Pi drops every edit of a turn for one bad target, and answers with the edits in its `details` |
| `turn_end` | After a completed turn: adds the edits of the turn's `fold` results as Pi's `context_edit` entries ([Pi reference](pi-reference.md#context-and-compaction)). Each summary replaces the content of the first message the model sees of its range. Every other message it sees of the folded episodes is omitted |
| `agent_before_settle` | Omits a fold nudge that is in the context, with all that follows it up to the next user message. Then, after the end message that the episode extension added, adds a fold nudge when one is due, with `continue: true` |

- The session file keeps everything. A fold changes only what the model sees.
- The nudge, the `fold` call and its result stay for the nudge's turn, so the model sees what it did. Then they leave, so the instructions cost tokens only in that turn.
- When the context nears the window's end anyway, Pi compacts it by itself, with its own settings. Its cut can fall inside an episode: a fold of that episode puts its summary on the first message the model still sees of it.

Limits:

- Nothing makes the agent fold. Pi's compaction is what is left then.
- A fold changes the context from its first folded message on, so the provider reads it again from there, once.
- A nudge's turn that was cut off leaves the nudge in the context until the thread's next run ends.
- An event that arrives during a nudge's turn joins it ([event queue](#how-it-works)), and is answered with the nudge in the context.
- Pi checks each edit against the whole branch, so a fold costs its edits times the thread's entries.

## Memory

The agent searches the episodes of all its threads by keyword, and reads them back.

**`episode_search({ query, thread })`**

| Parameter | Meaning |
|---|---|
| `query` | Words to find. Any of them counts, each in any of its forms, such as fix, fixed, fixing |
| `thread` | Optional: only this thread's episodes |

- It gives the 10 best episodes at most, one hit each: its id, its thread, when it ran, and the lines around the match.
- Episodes with more of the words, and with rarer ones, come first (BM25).
- Each word is a phrase of its own, so no character is query syntax: `auth.ts` finds "auth" followed by "ts".
- Only an episode that ended is in the index, so the one in progress is not found.

**`episode_read({ episode, before, after, page })`**

| Parameter | Meaning |
|---|---|
| `episode` | The episode's id, as its end message, a fold's tag or a search gives it |
| `before`, `after` | Optional: how many episodes of its thread before and after it to add. At least 0 |
| `page` | Optional: which page of a long answer, from 1 |

It gives back an episode of any thread as Markdown, also one that was folded or compacted, each under the heading a search shows. A long answer comes in pages of 32,000 characters, about 8K tokens: each but the last names the next, and a page that does not exist is refused.

**The index** is `storage/memory/index.db` ([storage](../contract.md#storage)), one per agent for all its threads, a SQLite file opened as the queue's is ([helpers](runtime.md#helpers)). Pi's session files stay the record. `index.ts` is the extension and its tools, `episode-index.ts` the index, `transcript.ts` an episode as Markdown, and `index-db.ts` the file's tables. The last loads nothing of Pi, so `agentx remove-thread` uses it to take a thread's episodes out ([CLI](../cli.md#commands)).

- **An episode** is a row: its id, its thread, and when its first and last messages were written.
- **Its text** is Markdown: each message as it was written, the model's text under `### You`, each tool call under `### Tool call: <name>` with its arguments, each result under `### Result`. Images are named, not shown. The end message is left out.
- **The text is kept whole**, in `episodes_text`, an FTS5 table with a row per episode, under the episode's rowid. FTS5 indexes it with Porter stemming, and picks the lines that a hit shows.
- **An update** runs in `agent_settled`, so an episode is in the index once it ends. It takes the session's entries from Pi ([Pi reference](pi-reference.md#sessions)), those after the last end message it indexed of that session file, and puts every episode that ended into the index in one transaction.
- **Each session indexes its own file only**, which no other process writes.
- **An update that fails**, as on an index that stays locked, is an error of the handler, which the agent's process logs. The thread's next run indexes from the same point. `session_shutdown` closes the index.

Limits:

- Search is by keyword only.
- A search ranks an episode by its whole text, so a long episode with the words in one passage comes after shorter ones.
- Only a run indexes. A run that was cut off goes in with the thread's next episode, and an index that was deleted gets the episodes of a thread's session back when that thread next runs.
- The episodes of a session file deleted by hand, not with `agentx remove-thread`, stay in the index.

## Services

The model's way to the coordinator's [services](../../../docs/architecture/coordinator-runtime/README.md#services), such as sending an event, Telegram, the agent's webhooks and outside APIs. The extension adds one tool and one section. It has no setting.

**`service({ service, route, body })`** calls one route of one service:

| Parameter | Meaning |
|---|---|
| `service` | The service, such as `relay` |
| `route` | The route, such as `send`, or `bot/sendMessage`, with the part a route leaves open filled in |
| `body` | Optional: the route's body, an object. Empty when left out |

- It calls as the agent, from the session's thread, the name of the session's folder. So a route can answer that thread, and an event the call sends comes from it ([a send from an agent](../contract.md#a-send-from-an-agent)).
- The answer is the route's own, as JSON. A refusal is the tool's error, with the route's reason; so is a call made while `agentx serve` is not running ([a call to the coordinator](../contract.md#a-call-to-the-coordinator)).

**`agentx-services`** is written in `before_agent_start` of every run, from `GET /agent/routes`: a short introduction, then each service as a heading, with a line per route that the agent may call: the route and its summary. The summary is the service's own, and says what the body is. When the coordinator does not answer, the section says `The services cannot be listed now:` and why.

A workflow calls the same routes with `ctx.service` ([the script](workflows.md#the-script)).

Limits:

- The list is as the run's start found it. A service that comes on during a run shows from the next one.
- Every run starts with a call to the coordinator. While it cannot be reached, the prompt has no route's summary, so the model does not know a route's body.

## Skills

Pi loads every folder of the package's `skills/` that has a `SKILL.md`. Every agent has these six, and each costs its description until a task needs it. The harness's rules name the skill to read.

| Skill | Teaches |
|---|---|
| `browser` | The agent's [browser](runtime.md#browser): `agent-browser`, its one profile, and when a browser is the right tool |
| `routing` | Writing the agent's [router](events.md#routing), `.pi/knowledge/router/event_router.ts` |
| `schedules` | `.pi/knowledge/schedules/schedules.json`: a cron pattern that sends an event, and polling a service with a schedule and a workflow |
| `telegram` | Answering a person on Telegram with the `service` tool: messages, files, and questions with buttons |
| `webhooks` | Making, checking and keeping webhooks, each a URL that runs a workflow |
| `workflows` | Writing a [workflow](workflows.md): its entry in `workflows.json`, its script, and `ctx.service` |

**An agent's own skills** are in `.pi/knowledge/skills/<name>/SKILL.md`, which the agent and its developer both write. They are found through `skills` in the agent's `.pi/settings.json`, which lists folders by their path from `.pi/`: `knowledge/skills` in a new agent. Pi loads them when a session starts ([Pi reference](pi-reference.md#config-locations)), and the [skills extension](#skills-extension) scans the folders again on every run, so a skill the agent writes shows from its next run. A skill of an agent with the name of one of the six is left out, and listed so.

## Limits

- The package loads only in the sessions that the agent's process starts. A `pi` run by hand in an agent's directory has none of it.
- Pi loads only what the manifest lists ([Pi reference](pi-reference.md#packages)), so a new extension must be listed in `package.json`. A new skill is a folder in `skills/`.
- The prompt's files, the skills and the routes are read when a run starts. An event steered into a run reads none of them again.
- An agent's own extensions load after the package, with all of Pi's power: one can change what the package set, and one that does not load stops Pi from starting.
