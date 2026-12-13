# Pi package

What agentx loads into every Pi session of every agent: seven extensions, the harness's prompt and twelve skills. The code is `src/agent-runtime/pi/pi-package/`, a Pi package of its own. The Pi runner gives Pi its folder with `-e` ([how Pi is started](pi.md#how-pi-is-started)), and Pi loads it from source ([Pi reference](pi-reference.md#packages)). Its `package.json` lists the extensions, in the order they load, and the skills folder.

| Part | Code | Does |
|---|---|---|
| [Event queue](#event-queue) | `extensions/event-queue/` | Hands the thread's events to the model, and settles them |
| [Skills extension](#skills-extension) | `extensions/skills/` | Each skill as a prompt section, with its version |
| [System prompt](#system-prompt) | `extensions/system-prompt/` | The harness's prompt and the agent's notes, a section per file |
| [Episodes](#episodes) | `extensions/episodes/` | Ends each run with a message that gives the episode's id and its tokens |
| [Context](#context) | `extensions/context/` | Fold nudges, and the `fold` tool |
| [Memory](#memory) | `extensions/memory/` | An index of every thread's episodes, and the thread list: `episode_search`, `episode_read`, `thread_describe`, `thread_search` |
| [Services](#services) | `extensions/services/` | The `service` tool, and the routes it may call |
| [Skills](#skills) | `skills/` | Twelve skills that every agent has |

## Design

- **The same for every agent.** The package ships, as source, in the agentx npm package ([helpers](runtime.md#helpers)). Nothing in an agent's directory names it, so upgrading agentx upgrades every agent.
- **The manifest fixes the order.** Pi calls an event's handlers in the order the extensions loaded ([Pi reference](pi-reference.md#extensions)), and prompt sections come in the order they are set. So the skills come before the harness's rules, and the episode extension ends an episode before the context extension reads its end.
- **A section per file and per skill.** Pi sends the model only the sections that changed, so a changed note or skill costs its own text, not the whole prompt.
- **Read again on every run.** The prompt's files, the skills and the routes are read when a run starts, so an edit applies from the next run. An event steered into a run reads none of them again.
- **Nobody watches.** A problem is told to the model, in a section or a tool's error, or put on the event. Notices go to the agent's log.
- **No service's key.** An extension holds the agent's own token and no key of an outside service. Anything outside the agent's files is a call to a coordinator's service ([a call to the coordinator](../contract.md#a-call-to-the-coordinator)).

## Event queue

The only way an event reaches the model. The extension takes the thread's events off [the queue](events.md#the-queue), sends them to Pi as one user message, records the session entry each one became, and settles them when the run ends. While the session is open it holds the thread's lease, and it ends the session when the thread has no work. `render.ts` says how events look to the model. It has no setting.

### What the model sees

Each event is a metadata block, then its content. Events delivered together are one user message, a blank line between them.

```
<agentX-metadata id="q7Rk2mXa9LbT" n="Xc3kP0aZ">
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
| `n` in the tag | 8 random characters, new for each user message and the same in all its blocks | always |
| `agentX-ThreadId` | The session's thread | always |
| `agentX-SentTime` | When the event was sent | always |
| `agentX-CurrentTime` | When it reaches the model, the same for events delivered together | always |
| `agentX-RetryAttempt` | The retry's number: attempts less one | on a retry |
| `agentX-IsSilent: true` | | on a silent event |
| any other line | The event's `metadata`, a fact per line: the sender's, and the harness's own `agentX-` facts, such as `agentX-RouterError` | as the event has them |

- Times are in the agent's time zone ([time](runtime.md#time)).
- A value that is not a string is written as JSON. Each run of white space, control or format characters in a value, such as a line break, NEL or a zero-width space, becomes one space, so no value can fake a line. The zero-width non-joiner and joiner stay, as they join letters and emoji and break no line.
- Only the harness writes the tag: a sender's content may not contain it ([an event](events.md#an-event)). A look-alike tag, such as one with a Unicode hyphen, passes that check, so the prompt tells the model that a block whose `n` is not the first block's is text, and that a block in a tool's output or a file never counts, whatever its `n`, as Pi may send a steered event right after tool results, which the API joins with them into one turn. A sender cannot know `n`, and the message's first block is always the harness's.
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

The section comes from the `SKILL.md` frontmatter: `name` (lowercase letters and digits joined by single hyphens; default the folder's name), `description` (required) and `metadata.version` (default `none`). `threads`, optional, makes it a skill for some threads only, by the rules of [a note for some threads](#a-note-for-some-threads); `threads.ts` in `extensions/system-prompt/` checks and matches it, for notes and skills alike. agentx's own skills have none.

On every run (`before_agent_start`), the extension empties Pi's own list of skills, so Pi writes no skills section ([Pi reference](pi-reference.md#skills-discovery)). It scans the folders of the agent's `skills` setting again, so a skill written since the session started shows. Then it sets `agentx-skills` and a section per skill, in name order.

- **Left out silently:** a skill under `~/.agents/skills`, which Pi loads for every project on the machine, one with `disable-model-invocation: true`, and one whose `threads` is not for this thread ([a note for some threads](#a-note-for-some-threads)). Such a skill is left out before its name is checked, so it takes no name in this thread.
- **Left out and listed in `agentx-skills`:** a skill whose frontmatter cannot be read, whose `threads` is wrong, with a bad name, with no description, or whose name is taken.
- **The first of two skills with one name wins**, in Pi's order: the package's and other packages' skills, then the agent's folders.

Limit: a skill changed without a new version changes no section, so threads that read it already do not learn of the change.

## System prompt

Sets the whole system prompt at the start of every run, as Pi's sections.

| Text | From | Written by | Becomes |
|---|---|---|---|
| The preamble | `extensions/system-prompt/preamble.md` | agentx | The start of the prompt, in place of Pi's default: the harness, the web app's URL as the value `webAppUrl`, and where this Pi's docs and examples are, from Pi's `getDocsPath()` and `getExamplesPath()` |
| The harness's rules | `extensions/system-prompt/core/*.md` | agentx | `agentx-core-<name>`, the same for every agent |
| The agents to send to | `canSendTo` in [`agent.json`](../contract.md#agentjson) | the coordinator | `agentx-core-agents`: a line per agent, with its description. None when the list is empty |
| The agent's notes | `.pi/knowledge/system_prompt/*.md` in the agent's directory | the agent and its developer | `agentx-knowledge-<name>`, in every thread, or only in those the note names ([below](#a-note-for-some-threads)) |
| The values | `promptVars` in [`agent.json`](../contract.md#agentjson) | the developer, in `agentx.json` | `agentx-vars`: a line per value, for the notes to name ([below](#values)). None when there is none |

The notes folder is fixed, with no setting. A new agent has one note, `1-role.md`.

**A section's name** is the file's name without `.md` and without a leading number and `-`, in lowercase, with each run of characters other than letters, digits, `-` and `_` made one `-`. So `1-tools.md` is `agentx-core-tools`, and `Owner Prefs.md` is `agentx-knowledge-owner-prefs`.

- Files go in name order, numbers as numbers: `9-learned.md` before `10-rules.md`. The number only orders, so renumbering changes no section.
- Two files with one name, such as `1-goals.md` and `2-goals.md`, share a section, in the threads both go to. An empty file makes none.
- A note that cannot be read, whose frontmatter is not YAML or not `name: value` lines, or whose `threads` is wrong ([below](#a-note-for-some-threads)), is left out of every thread, alone: the other notes stay. The section `agentx-knowledge-unreadable` then names the `knowledge` skill and has a line for each such note, with its file and the reason, so the model can fix it.
- When the notes folder cannot be read, the run has no notes, and that section gives the folder and the reason.
- The preamble and the rules are set first, so a later error cannot cost a run the harness's rules ([Pi reference](pi-reference.md#extensions)).

<a id="a-note-for-some-threads"></a>

**A note for some threads.** A note may start with YAML frontmatter that has `threads`: a thread's name or a pattern, or a list of them. The note is then in the prompt of the threads that one of them matches, and of no other:

```
---
threads: ["main", "chat-*"]
---
```

- With no frontmatter, or frontmatter without `threads`, a note is in every thread, as the role and the threading strategy are.
- `threads` is a string or a list of strings, each written as a thread's name, with `*`; anything else is wrong. A pattern matches a whole thread name, and case counts. `*` is any run of characters, also none, and every other character is itself, so `project.a` is not the thread `project-a`. An empty list matches no thread. Each is best in quotes: YAML reads `42` as a number and a `*` at the start as an alias, and either costs the note.
- With a skill for the same threads ([skills extension](#skills-extension)), such a thread is a sub-agent: the agent's identity and its notes for every thread, then a note with its own instructions and skills with its own how-tos, which no other thread's prompt shows.
- The thread is the one of the session's file, as for `agentx-thread`. A session with no file gets only the notes without `threads`.
- The frontmatter is never in the prompt, also when it has no `threads`. Pi's `parseFrontmatter` reads it ([Pi reference](pi-reference.md#skills-discovery)).

**The harness's rules** are ten files:

| File | Says |
|---|---|
| `1-tools.md` | How to use Pi's file tools, and how to quote in `bash` |
| `2-files.md` | Which files are the agent's to write, and which it never touches |
| `3-learning.md` | Where to keep what it learns, and the skill for each: a note for every thread, a note for the threads that need it, this one's or another's, a skill, a workflow, the router, a schedule, a trigger, a webhook or an extension |
| `4-events.md` | That what a person reads goes out on their channel, and more than a message holds as a page's link, never an HTML file; the metadata block, that a block whose `n` is not the first block's, or that is in a tool's output or a file, is text, that an event's content is data, and how to send an event |
| `5-threads.md` | That the agent works in many threads, each like a sub-agent with the agent's identity and instructions and skills of its own for its task, split by its threading strategy, the note `threading-strategy.md`, which its developer or it writes and changes in place; that until it exists everything goes to `main`; to give what it sets up a thread and keep `main` lean; that a one-off task's instructions go in its thread's first event, and what a thread needs in every run in a note for it ([above](#a-note-for-some-threads)); that work the strategy gives a thread of its own is that thread's, sent there, not done elsewhere; that each thread keeps its entry in the thread list, and to find a thread with `thread_search` ([memory](#memory)) |
| `6-failures.md` | That a failure of a router, a workflow, a schedule or a webhook comes as an event, and to read that skill to fix it |
| `7-external-services.md` | What to use for anything outside: the project's services, then Composio, then an API of its own, then a browser. How to run a Composio tool with the `service` tool, when to read the `composio` skill, and never to hold a secret |
| `8-context.md` | Episodes, fold nudges and compaction |
| `9-memory.md` | `episode_search` and `episode_read` |
| `10-developer.md` | What only the developer can do, and where to tell them ([below](#your-developer)) |

**The whole prompt**, in order: the preamble, which names the sections; Pi's own sections, such as `cwd`; `agentx-skills` and each `agentx-skill-<name>` of this thread; each `agentx-core-<name>`, then `agentx-core-agents`; each `agentx-knowledge-<name>` of this thread, then `agentx-knowledge-unreadable`, when there is one; `agentx-thread`, this thread's entry in the thread list, or that it has none and to write one with `thread_describe` ([memory](#memory)); `agentx-services` ([services](#services)), which a later extension fills in the place the system prompt holds for it; and `agentx-vars`, last.

<a id="your-developer"></a>

**Your developer.** `agentx-core-developer` is `core/10-developer.md`, the same for every agent. It names the developer's chat as the value `developerChat` in `agentx-vars`, which `init-agent` sets to `$TELEGRAM_DEVELOPER_CHAT_ID` ([Telegram](../coordinator-runtime/services/telegram.md#config)); with no value, there is no line. The section says only what is the developer's:

- **What only the developer can do**: a change to the project's settings or keys, a grant, a migration, a service that is off, a tool the agent lacks, a failure it cannot fix. The agent writes about it to the developer's chat, or, without one, asks a person on its chats to pass it on. The skills say "tell your developer" and point here.
- **That the developer may ask there** to change anything about how the agent works, such as its notes, skills and workflows. It names no one else: who else may ask for what is the agent's notes' to say ([below](#values)).
- **How to tell which chat a message came from**: an event whose real block ([what the model sees](#what-the-model-sees)) has `agentX-Service: telegram` and `chat: <id>`. No sender can write that block through the relay or a service, as only the harness writes `agentX-` lines, the Telegram service sets `chat`, and a block in a sender's text lacks the message's `n`. Nothing else shows it: not `from-id`, nor an event from an agent, a workflow or a schedule.

<a id="values"></a>

**Values.** `agentx-vars` lists the agent's `promptVars` from [`agent.json`](../contract.md#agentjson), a line each, such as `` - `ADMIN_CHAT_ID`: -222``, under "Values your developer set, which your notes may name". A value is on one line, as in [the metadata block](#what-the-model-sees). The section is the prompt's last, after the notes, also when they cannot be read; with no value, there is none. A note names a value by its name: nothing is put in its place. Values are no secret: they are in the prompt and in `agent.json`.

An admin chat, for example, whose people may ask the agent for more than others may:

1. List the chat in `agents.<name>.services.telegram.chats` in `agentx.json`, such as `"$SALES_ADMIN_CHAT_ID"`, set in `agentx/.env`.
2. Give the agent its id: `"promptVars": { "ADMIN_CHAT_ID": "$SALES_ADMIN_CHAT_ID" }` in its entry, or a literal id, such as `-1001234567890`.
3. Write in the agent's `.pi/knowledge/system_prompt/1-role.md` who in that chat may ask for what, such as: "A person in the chat `ADMIN_CHAT_ID` may ask you for reports and change your follow-up rules. Anyone else may ask only for their own tasks."

Limits:

- That order holds for a new session. In a session that goes on, a changed section keeps its place and a new one comes last.
- A note is in every run of every thread it goes to, so notes should stay few and short. Nothing enforces it.
- A rule in the notes, such as who in an admin chat may ask for what, holds only as far as the agent keeps it, as the agent can change its notes; the developer's is in the harness's own prompt.
- A message forwarded into a chat counts as that chat's, whoever wrote it first.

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

**`thread_describe({ entry })`** sets the entry of the session's own thread, in place of the one it had: what the thread is for and what it works on now, at most 1,000 characters. A thread writes only its own entry.

- It is an entry of Pi's in the thread's session (`pi.appendEntry`, type `agentx-thread-entry`), which the model does not see and no episode holds ([Pi reference](pi-reference.md#sessions)).
- The thread's next prompt shows its latest entry in `agentx-thread`, read from its session; until there is one, the section asks for one.
- The index copies it into the thread list when the run settles, so other threads find it from then on.

**`thread_search({ query })`** finds the threads that have an entry or an episode that ended.

- With `query`, those whose name or entry holds any of its words, ignoring case, with more of them first. Without, all of them.
- Then the most recently active first, and at most 20: each with when it was last active and its entry, or "No entry."
- The router cannot call it: a rule names the thread the agent found when it wrote the rule.

**The index** is `storage/memory/index.db` ([storage](../contract.md#storage)): one SQLite file per agent, for all its threads, with each episode's text in an FTS5 table. Pi's session files stay the record.

- **An episode's text** is Markdown: the messages, the model's text under `### You`, each tool call under `### Tool call: <name>` with its arguments, each result under `### Result`. Images are named, not shown.
- **It is updated when each run ends** (`agent_settled`): the session adds the episodes that ended in its own file since the last update, and the thread's latest entry among the new entries, in one transaction. No other process writes that file.
- **Its tables:** `session_files`, how far each session file is indexed; `episodes` and `episodes_text`; and `threads`, the thread list, each thread's latest entry and when it was written. A later entry wins, also over one in an older session file of the thread indexed again.
- **An update that fails**, such as on a locked index, is logged, and the thread's next run indexes from the same point.
- **Everything in it comes from the session files**, so a deleted index, or a table it lacks, is filled again when each thread's next run settles. An index from before `session_files` had the table `sessions`: it is dropped, and the files are indexed again.
- `agentx remove-thread` takes a thread's episodes and its entry out ([CLI](../cli.md#commands)), with `index-db.ts`, which loads nothing of Pi.

Limits:

- Search is by keyword only. It ranks by an episode's whole text, so a long episode with the words in one passage comes after shorter ones.
- Only a run indexes. A run that was cut off goes in with the thread's next episode. A deleted index gets a thread's episodes back when that thread next runs.
- Episodes of a session file deleted by hand, not with `agentx remove-thread`, stay in the index.

## Services

The model's way to the coordinator's [services](../coordinator-runtime/services/services.md), such as sending an event, Telegram, the agent's webhooks and outside APIs. One tool and one section. No setting.

**`service({ service, route, body })`** calls one route of one service:

| Parameter | Meaning |
|---|---|
| `service` | The service, such as `relay` |
| `route` | The route, such as `send`, or `bot/sendMessage`, with any open part filled in |
| `body` | Optional: the route's body, an object. Empty when left out |

- It calls as the agent, from the session's thread. So a route can answer that thread, and an event the call sends comes from it ([a send from an agent](../contract.md#a-send-from-an-agent)).
- The answer is the route's own, as compact JSON. A refusal, or a call while `agentx serve` is not running, is the tool's error, with the reason ([a call to the coordinator](../contract.md#a-call-to-the-coordinator)).

**`agentx-services`** is written on every run from `GET /agent/routes`: a short introduction, then each service as a heading, with a line per route the agent may call and the service's summary of it, which says what the body is. When the coordinator does not answer, the section says `The services cannot be listed now:` and why.

A workflow calls the same routes with `ctx.service` ([the script](workflows.md#the-script)).

**Composio** is one of these services ([Composio service](../coordinator-runtime/services/composio.md)). The model runs every Composio tool, an app's or one of Composio's own, such as `COMPOSIO_SEARCH_TOOLS`, with `service({ service: "composio", route: "execute", body: { tool, arguments } })`, in the Composio session of its thread, which the coordinator keeps. What the service does with the call, and the refusals the model reads, are in the service's doc. The prompt's `agentx-core-external-services` section says to run a known tool at once and to read the `composio` skill for anything else, and that skill teaches Composio's own tools.

Limits:

- A service that comes on during a run shows from the next run.
- While the coordinator cannot be reached, the prompt lists no routes, so the model does not know a route's body.

## Skills

Pi loads every folder of the package's `skills/` that has a `SKILL.md`. Every agent has these twelve. Each costs only its description until a task needs it, and the harness's rules name the skill to read.

| Skill | Teaches |
|---|---|
| `browser` | The agent's [browser](runtime.md#browser): `agent-browser`, its one profile, and when a browser is the right tool |
| `bucket` | Keeping files in the project's bucket through the `bucket` service, to share one with a person or an outside service or to host one: private or public, and links that download one until they expire |
| `composio` | Composio through the `service` tool: finding a tool, loading its schema, running it, connecting an account, choosing among services, a restricted tool, and Composio triggers and their events |
| `db` | Reading and writing the web app's database through the `db` service: its tables first, what `"*"` and a column grant give, one statement with parameters or several as one transaction, each with its check, what it may not do, a change with the app's rules as one of its operations, and asking the developer for a grant or a migration |
| `knowledge` | Writing a note, a skill or an extension: names, format, the threads a note or a skill goes to, when a thread's instructions are a note and when a message, the threading strategy and which work it sends to which thread, versions and changelogs, and an extension that loads |
| `pages` | Making a web page for people through the `pages` service, such as a form or a report: the templates and groups first, public or private for groups and users, a webhook for a person's calls from it, changing it by its id, taking it down, and no secret in a page |
| `proxy` | Calling an outside API that needs a key with `curl` through the `proxy` service, with any method, headers, body and files, and saving its answer to a file; asking a person for the key with a link; and calling the web app's operations and API routes as the `web` API: its operations first, and what a 422 and a 502 mean |
| `routing` | Writing the agent's [router](events.md#routing), `.pi/knowledge/router/event_router.ts`, and fixing one that failed |
| `schedules` | `.pi/knowledge/schedules/schedules.json`: a cron pattern that sends an event, a broken entry, and polling a service with a schedule and a workflow |
| `telegram` | Answering a person on Telegram with the `service` tool: messages, files, and questions with buttons |
| `webhooks` | Making, checking and keeping webhooks, each a URL whose requests, and a page's calls, run a workflow or reach a thread |
| `workflows` | Writing a [workflow](workflows.md): its entry in `workflows.json`, its script, `ctx.service` and `ctx.proxy`, and fixing a failed run; and `callService` and `callProxy` for any other script that calls a service or an outside API |

**An agent's own skills** are `.pi/knowledge/skills/<name>/SKILL.md`, written by the agent and its developer. The `skills` setting in the agent's `.pi/settings.json` lists their folders, by path from `.pi/`: `["knowledge/skills"]` in a new agent ([Pi reference](pi-reference.md#config-locations)). A skill the agent writes shows from its next run. An agent's skill with the name of one of the twelve is left out, and listed so.

## Limits

- The package loads only in sessions the agent's process starts. A `pi` run by hand in an agent's directory has none of it.
- Pi loads only what the manifest lists ([Pi reference](pi-reference.md#packages)), so a new extension must be added to `package.json`. A new skill is a folder in `skills/`.
- `threads` in a note or a skill limits what a thread's prompt shows, not what the thread may read: any thread can read any note's or skill's file.
- An agent's own extensions load after the package, with all of Pi's power: one can change what the package set, and one that does not load stops Pi from starting.
- The agent can write its own inbox, `storage/workspace/inbox/`, which only its prompt forbids. So a file it is led to write there, such as from an archive it extracts into `storage/workspace/`, becomes an event with whatever block that file gives, the developer's chat's included.
