# Agent

An agent is a directory, `agentx/agents/<name>/`, which `agentx init-agent <name>` creates from `templates/agent/`. What an agent knows and can do comes from three places:

| Source | Where | Written by | To the agent |
|---|---|---|---|
| The harness | agentx's [Pi package](../pi/pi-package/README.md), in the pinned agentx | agentx | read-only |
| The definition | `.pi/` in the agent directory but its `knowledge/`, checked in ([D4](#d4)) | its developer | read-only |
| The knowledge | `.pi/knowledge/`, checked in ([D35](#d35)) | its developer, and the agent while it runs | its own |

```
agentx/agents/<name>/
  .pi/                  the definition (D2)
    settings.json       Pi project settings; agentx's own are under `agentx`
    mcp.json            MCP servers
    knowledge/          the knowledge (D35), a folder for each kind
      system_prompt/    *.md, a section each after the harness's, in the order of the index before each name; 1-role.md says what the agent is for
      skills/  extensions/
      router/           event_router.ts, the router; the template's sends every event to main
      workflows/        workflows.json and the workflows' scripts
      schedules/        schedules.json
      webhooks/         webhooks.json, with each webhook's token, kept through the webhooks service
  .env                  variables of its own processes, such as a bucket's name; no secret (D43), gitignored
  storage               a link to agentx/storage/<name>/ (D65), gitignored
    sessions/<thread>/  the thread's Pi sessions
    memory/index.db     the index of its episodes
    workspace/          the agent's files; workflow-logs/, router-logs/, webhook-logs/, inbox/, browser/ (its browser profiles)
    event_queue.db      the event queue
    heartbeat           the time the agent's process last saw all its loops working
    coordinator.json    the coordinator's address and the agent's token for it, written at each start of agentx serve
    schedule-state.json what the coordinator fired of each schedule
```

## Storage

An agent's runtime state is in `agentx/storage/<name>/`, and the agent reaches it as `storage/`: a link now, a mount in a sandbox later ([D65](#d65)). Everything inside the agent says `storage/`: the harness prompt, the paths in events, the routers and workflows.

- `init-agent` makes the folder and the link (`ensureStorage` in `src/agent-runtime/storage.ts`). `agentx serve` and `agentx event deliver` make them again when missing, as after a fresh clone.
- A `storage` that is already there, a link or a folder of its own, is used as it is; agentx never moves or deletes one. But `agentx serve` does not run an agent whose `storage` is not its central folder, and `agentx event deliver` refuses one, since both reach the agent through the central folder.
- `agentx remove-agent <name>` deletes an agent with its state, after asking ([CLI](../../cli/README.md#commands)).
- `agentx remove-thread <thread-id> --agent <name>` deletes a thread's sessions and its episodes in the memory index, after asking ([CLI](../../cli/README.md#commands)).

## .pi/settings.json

The file belongs to the developer. What agentx needs from Pi, the Pi runner passes as flags ([Pi](../pi/README.md#how-agentx-starts-pi)). The template:

```json
{
	"extensions": ["knowledge/extensions"],
	"skills": ["knowledge/skills"],
	"prompts": [],
	"packages": ["npm:pi-web-access@0.48.0", "npm:pi-doc-reader@0.3.2"],
	"agentx": {
		"timezone": null,
		"systemPrompt": ["knowledge/system_prompt"],
		"runner": { "maxThreads": 4, "stallSeconds": 600, "routerSeconds": 60 },
		"memory": {
			"compaction": { "enabled": true, "foldNudgeEvery": 0.1 }
		}
	}
}
```

- `extensions` and `skills` name the knowledge's folders, resolved from `.pi/`. Pi also loads `.pi/extensions/`, `.pi/skills/` and `.pi/prompts/` by itself when they exist ([Pi](../pi/pi-reference/README.md#config-locations)); the template has none of them.
- `packages` takes Pi packages. Pi installs missing ones on start, into `.pi/npm/` and `.pi/git/`, which are gitignored. The template lists two, each at an exact version ([D83](#d83)):

| Package | What it gives the agent |
|---|---|
| [`pi-web-access`](https://github.com/nicobailon/pi-web-access) | Web search and reading pages, PDFs and videos without a browser, with no key needed. Tools: `web_search`, `fetch_content`, `get_search_content`, `source_check` |
| [`pi-doc-reader`](https://www.npmjs.com/package/pi-doc-reader) | `read` opens PDF, DOCX, XLSX and PPTX files |

- `agentx` holds agentx's own settings for the agent ([D36](#d36)). The template lists each with its default value, so a developer sees what there is to change. The agent's `description` and `canSendTo` are in the project's [`agentx.json`](../../coordinator-runtime/README.md#d63), and so is all a coordinator service gives it, such as its [Composio](../../coordinator-runtime/services/composio/README.md#each-agents-entry) user id, triggers and toolkits.

| Key | Meaning |
|---|---|
| `systemPrompt` | Folders whose `*.md` files follow the harness's sections in the system prompt, each a section `agentx-knowledge-<file name>`, resolved from `.pi/`. The template lists the knowledge's `system_prompt/`. |
| `runner` | The limits of the agent's process ([supervisor](../supervisor/README.md#settings)). |
| `timezone` | The agent's time zone: its processes run in it, every time the harness shows the agent is in it, and so are its schedules ([D98](#d98)). `null` means the machine's; an IANA name such as `Asia/Kolkata` fixes it. |
| `memory` | `compaction`: folds, fold nudges and summaries ([context](../pi/pi-package/context/README.md#settings)). |

- A later agentx may add settings. `agentx upgrade-agent` adds each `agentx` setting the agent lacks, with the template's value, and moves the packages the template pins to their new versions ([D100](../../cli/README.md#d100)). It brings back a setting that was deleted, so turn one off by its value, such as `"systemPrompt": []`.

## System prompt

The system prompt extension builds the prompt: the harness's preamble, then, after Pi's own sections and a section per skill, a section per file: the harness's, the agents this one can send to, then the `agentx.systemPrompt` folders, `.pi/knowledge/system_prompt/` in the template, in the order of the index before each name ([Pi package](../pi/pi-package/README.md#the-system-prompt-extension), [D5](#d5)).

## Knowledge

`.pi/knowledge/` is what the agent and its developer keep for every later session ([D35](#d35)). Both write it, and it is checked in, so git shows what the agent changed and a clone has it. The harness prompt tells the agent so, that no secret goes in it, and that the harness and the rest of `.pi/` are read-only.

| In `.pi/knowledge/` | Loaded |
|---|---|
| `system_prompt/*.md` | at the end of the system prompt, a section per file, at the start of every run, through `agentx.systemPrompt` |
| `skills/<name>/SKILL.md` | a section per skill, at the start of every run, through `skills` ([skills](../pi/pi-package/README.md#the-skills-extension)) |
| `extensions/` | when a session starts, through `extensions`, as Pi loads `.pi/extensions/` |
| `router/event_router.ts` | for every event without a thread ([routing](../events/README.md#routing)) |
| `workflows/workflows.json` and its scripts | when routing and running ([workflows](../workflows/README.md)) |
| `schedules/schedules.json` | by the coordinator, when it changes ([schedules](../../coordinator-runtime/services/scheduler/README.md)) |
| `webhooks/webhooks.json` | by the coordinator, on every request to one of the agent's webhooks; written by its webhooks service for the agent ([webhooks](../../coordinator-runtime/services/webhooks/README.md)) |

Nothing else goes in it. The harness prompt tells the agent to keep what holds in every conversation as a note in `system_prompt/`, and what holds only for some task or situation as a skill, with any data the skill needs in its folder. All threads of the agent share it. agentx commits nothing: the developer commits what the agent wrote.

## Threads

A thread is one conversation: a folder of Pi sessions, `storage/sessions/<thread>/`, whose latest session goes on ([D21](../pi/README.md#d21)). A workflow's thread, `workflow.<name>`, has no Pi session.

- Only the [Pi runner](../pi/README.md#the-pi-runner) of the agent's process opens a thread's session, when the thread has events, and the session ends when it has none. No command opens one for a person ([D124](#d124)).
- A person reaches a thread with an event: `agentx event deliver --agent <name> --thread-id <thread>`, a message to the agent's Telegram bot, the web app, a webhook.
- One process at a time holds a thread ([D22](../events/README.md#d22)).

## Pi's agent directory

`agentx/.pi/` is gitignored state that Pi writes, shared by all agents of the project ([D17](#d17)):

- `auth.json`: one login per model provider for all agents, which `agentx login` makes ([CLI](../../cli/README.md#commands)). The harness prompt forbids reading it.
- `settings.json`: Pi's user settings, such as the model last chosen. An agent's `.pi/settings.json` overrides it key by key.
- Packages installed with `pi install` without `-l`, which load in every agent.

## Known limits

- The model Pi last chose in `agentx/.pi/` is the default of every agent that sets none.
- What the agent writes into its knowledge on a server reaches git only when someone commits it there, and a deploy that replaces the agent directory drops what was not.
- Whatever makes the agent write into its knowledge, an event included, lasts for every later session: its prompt text is read at the start of every run, and its router, workflows and extensions are code that runs.
- An extension that fails to load stops Pi from starting, so every later session fails until a person fixes or removes it, also one the agent wrote. The harness prompt tells the agent to write one outside `extensions/` and check it against Pi's guide first. Nothing loads it before its first session does.
- Each webhook's token is in git with its webhook, so whoever can read the repository can call it ([D101](../../coordinator-runtime/services/webhooks/README.md#d101)). The webhooks service's `rotate` replaces a token that leaked.
- The first session of an agent, and the first after a clone, installs the template's packages from npm: up to half a minute. Without the network, or with `PI_OFFLINE` set, Pi starts without them.
- pi-web-access reads its search providers' keys from `agentx/.pi/web-search.json`, shared by every agent of the project.

## Decisions

<a id="d1"></a>
### D1. Run the Pi CLI from agentx's own dependency

- **Decision.** agentx runs `dist/bundle/cli.js` from `@earendil-works/pi-coding-agent`, an exact-version dependency, with `process.execPath`.
- **Why.** A global `pi` can be any version. This way each agentx version runs one Pi version.

<a id="d2"></a>
### D2. The agent directory is Pi's working directory, and the definition is in its `.pi/`

- **Decision.** Pi runs with `cwd` = the agent directory, and the agent's settings, MCP servers, prompt, skills and extensions are in its `.pi/`.
- **Why.** Pi reads project config only from `<cwd>/.pi/`, so the whole definition is one folder.
- **Rejected.** `cwd` = `storage/workspace`: config would have to be copied there at start, against [D4](#d4).

<a id="d4"></a>
### D4. Starting an agent changes nothing that is checked in

- **Decision.** The agent's process only starts processes; everything they and Pi write is gitignored: `storage/`, `agentx/.pi/`, and Pi's `.pi/npm/` and `.pi/git/`. Only the agent writes what is checked in, into its knowledge ([D35](#d35)).
- **Why.** Otherwise the config in effect would differ from what is checked in.

<a id="d5"></a>
### D5. The system prompt comes from an extension

- **Decision.** agentx's system prompt extension sets the prompt in `before_agent_start`, from the harness prompt and the `agentx.systemPrompt` folders, a section per file ([D73](../pi/pi-package/README.md#d73)).
- **Why.** The files are read at the start of every run, so an edit applies from the next run, without a restart.
- **Rejected.** `.pi/SYSTEM.md`, one file only; `--system-prompt`, which joins the files once, at start.

<a id="d6"></a>
### D6. Every Pi session starts with `-nc` and `--approve`

- **Decision.** The Pi runner starts each session with `-nc --approve`.
- **Why.** Otherwise `AGENTS.md` and `CLAUDE.md` leak into the prompt, and Pi without a terminal silently skips an untrusted `.pi/`.

<a id="d17"></a>
### D17. One Pi agent directory per project, `agentx/.pi`

- **Decision.** Every agent runs with `PI_CODING_AGENT_DIR=<project>/agentx/.pi`, which is gitignored.
- **Why.** The agents share one login, and nothing comes in from the user's `~/.pi/agent`. Pi locks the files it writes there, so agents can run at the same time.
- **Rejected.** A checked-in `agentx/.pi/settings.json` that lists agentx's Pi package: Pi writes machine state to that file.

<a id="d35"></a>
### D35. The agent's knowledge is `.pi/knowledge/`, one checked-in source that the agent and its developer both write

- **Problem.** An agent learns while it runs, and its developer shapes it. Both need the result in every later session, on every machine, and the developer needs to see what the agent learned.
- **Decision.** Everything that lasts, other than settings and MCP servers, is in `.pi/knowledge/`, a folder for each kind: `system_prompt/`, `skills/`, `extensions/`, `router/`, `workflows/`, `schedules/` and `webhooks/`. Each kind has one source, which the agent and its developer both edit, and the folder is checked in. The settings list its `skills/`, `extensions/` and `system_prompt/`. The rest of `.pi/` is the developer's and read-only to the agent, and `storage/` holds only state and working files ([D65](#d65)).
- **Why.** The developer reviews what the agent learned in git, as their own changes, and a clone or a deploy has it. With one source, no rule says whose entry of a name wins. Listing the folders in the settings keeps them the developer's choice.
- **Rejected.** Passing the folders as flags: they would load in every agent, whatever its developer wants.
- **Consequence.** The agent can write extensions, which run with all of Pi's power, and a webhook's token is in git ([Known limits](#known-limits)).

<a id="d36"></a>
### D36. agentx's own settings for an agent are under `agentx` in its `.pi/settings.json`

- **Decision.** An `agentx` object in the agent's `.pi/settings.json` holds what the agent's own process reads: `timezone`, `systemPrompt`, `runner` and `memory`. agentx's extensions read it with `pi.getSettings()`; code outside Pi reads the file as JSON. What a coordinator service gives the agent is in that service's config in `agentx.json`.
- **Why.** One settings file per agent. Pi keeps keys it does not know and hands them to extensions. A service reads its config once, at its start, and checks it there.
- **Consequence.** Outside Pi, `agentx` keys in the shared `agentx/.pi/settings.json` do not apply.

<a id="d43"></a>
### D43. Each agent's own variables go in its gitignored `.env`, which holds no secret; the environment wins

- **Decision.** Every process of the agent gets the environment of `agent-env.ts`: the process's own, plus the variables of the agent's `.env` it does not have, and `AGENTX_AGENT`, the agent's name. `init-agent` writes the file, with no variable in it. The agent can read it, so no secret belongs there: a service's key is the coordinator's, in `agentx/.env`, which no agent reads ([D68](../../coordinator-runtime/README.md#d68)), or one a person submits when the agent asks ([D118](../../coordinator-runtime/README.md#d118)), and the agent calls the service through the coordinator. The coordinator leaves every variable `agentx.json` names out of the environment of the agent processes it starts.
- **Why.** An agent's processes get what is theirs alone, such as a bucket's name or a cloud profile, and no other agent's or the coordinator's. A deployment sets the same variables in the environment and needs no file.
- **Rejected.** `web/.env.local`, which belongs to the app; one file for every agent and the coordinator, which would put the coordinator's keys, such as a Telegram bot's token, into every agent's processes.
- **Consequence.** A variable set in the environment of `agentx serve` reaches every agent, unless `agentx.json` names it, as it names the API token and every secret of the services.

<a id="d65"></a>
### D65. An agent's state lives in `agentx/storage/<agent>/`, reached as `storage/` through a link

- **Decision.** Every agent's runtime state is in `agentx/storage/<agent>/`. The agent directory reaches it through `storage`, a relative link that agentx makes when it is missing, and in a sandbox a mount. The coordinator uses the central folder.
- **Why.** Definition and state are apart: a deploy replaces one and keeps the other, and a server backs up one folder. Inside the agent nothing changes, in or out of a sandbox. The folder is inside `agentx/`, so scripts in the agent's working files find the project's packages.
- **Rejected.** Paths that name `agentx/storage/<agent>/` everywhere, which would differ inside a sandbox; a central folder outside `agentx/`, which would lose the project's packages.
- **Consequence.** Until sandboxes, `storage/..` holds every agent's state, one step up.

<a id="d83"></a>
### D83. A new agent lists Pi packages, at exact versions, in its own settings

- **Problem.** Every agent needs to search and read the web, and read office documents and PDFs. A developer should still be able to change or drop each package.
- **Decision.** The template's `.pi/settings.json` lists `pi-web-access` and `pi-doc-reader` in `packages`, each at an exact version. Pi installs them on the agent's first start.
- **Why.** The settings file is the developer's ([D4](#d4)), so changing the versions or removing a line is enough to override them. Pi never updates an exact version, and on start installs it again when the installed one differs, so each session starts on the versions the settings name.
- **Rejected.** Adding them to agentx's Pi package, which loads in every agent and which a developer cannot leave out. Listing them in the shared `agentx/.pi/settings.json`, which is gitignored and written by Pi ([D17](#d17)).

<a id="d98"></a>
### D98. Every time the agent sees is in its time zone: its processes run with `TZ`, and the harness writes its times in it

- **Problem.** The agent reasons about when things happened and when to act. Times in other zones mislead it: UTC from services, and the machine's from `date` or a workflow's `new Date()`, which on a server is often UTC.
- **Decision.** The agent's time zone is `agentx.timezone`, or the machine's when it is `null`. `agent-env.ts` sets `TZ` to it for every process of the agent: Pi, the commands its bash runs, its routers and its workflows. The harness writes every time it shows the agent in it too, read from the agent's settings (`time-zone.ts`): the times on events, the times of episodes in memory, Composio's `event-time`, and the time in Composio's search answers.
- **Why.** One variable reaches everything the agent runs, commands and scripts agentx does not write included. The coordinator runs every agent in one process, so what it writes for an agent, such as a Composio event, takes the zone from that agent's settings.
- **Consequence.** A changed time zone applies to each process from its next start. A zone Node does not know is the machine's, and the event queue extension says so in the log of the agent's process.

<a id="d124"></a>
### D124. A person reaches an agent only through events; no command opens a Pi session for a person

- **Problem.** An agent's processes are meant for a sandbox, with no secret in them, and everything that goes in or out passes the coordinator. A Pi session a person starts in a terminal is a second way in: it runs outside `agentx serve`, so it lacks what the coordinator gives a session, and what works there says little about the agent on a server.
- **Decision.** Only the Pi runner of the agent's process starts a Pi session, for a thread with events. A person gives an agent an event: `agentx event deliver`, the agent's Telegram bot, the web app, a webhook. A developer tries a project with `agentx dev`, which runs it as a server does. `agentx login` is the one command that starts Pi for a person, and it opens no session.
- **Why.** One way into an agent, the same on a laptop and on a server, so what is tried is what runs. Every session has the coordinator's services, and the event queue extension has one kind of session to serve: one nobody watches.
- **Consequence.** The agent's plain text reaches nobody: it answers on the event's channel. Pi's own commands that need a session or a terminal, such as `/new`, `/resume`, `/login` and `/trust`, and its subcommands `install`, `mcp` and `config`, are not used: a developer edits `.pi/settings.json` and `.pi/mcp.json`.
