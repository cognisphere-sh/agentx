# Pi reference

What agentx relies on in `@earendil-works/pi-coding-agent`, pinned at 1.6.0, and the code that relies on it. Source paths are in the [Pi repo](https://github.com/earendil-works/pi), under `packages/coding-agent/`; `dist/` paths are in the installed package. Pi's docs are its [`docs/` folder](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs), also in `node_modules/@earendil-works/pi-coding-agent/docs/`. Check this list again when upgrading Pi.

## Config locations

- Pi reads config from its agent directory (`PI_CODING_AGENT_DIR`, default `~/.pi/agent`) and from `<cwd>/.pi/`. It does not look for `.pi/` in parent folders (`src/core/settings-manager.ts`). So an agent reads its own `.pi/`, and `agentx/.pi/`, the agent directory that `agent-env.ts` and `model-login.ts` set, holds the project's Pi state.
- The agent directory holds `settings.json` (such as `defaultProvider`) and `auth.json`, the logins. A key in the project's `.pi/settings.json`, the agent's, wins over the same key in the agent directory's (`deepMergeSettings` in `src/core/settings-manager.ts`).
- Pi starts with the settings' `defaultProvider` and `defaultModel` when both are set and that provider has a login. Otherwise it takes a model of a provider it has a login for: that provider's default model, else the first one; with none, no model (`findInitialModel` in `src/core/model-resolver.ts`). So an agent that names no provider runs on any login of the project, and `agentx serve` says when there is none (`hasModelLogin` in `src/cli/model-login.ts`). The model Pi itself takes for `openai` is `gpt-6.2-sol` (`defaultModelPerProvider`), the one the [agent template](../cli.md#the-project) names.
- In `.pi/settings.json`, `extensions` and `skills` list more folders, by their path from `.pi/`. Pi loads them when a session starts. An extension is a `.ts` or `.js` file, or a folder with an `index.ts` or a `package.json`, one level deep. A folder that does not exist is skipped with no warning (`collectFilesFromPaths` in `src/core/package-manager.ts`). The agent template lists `knowledge/extensions` and `knowledge/skills`.
- An agent's own MCP servers are in its `.pi/mcp.json`, read only in a trusted project (`docs/mcp.md`). The agent template has an empty one.
- Pi keeps settings keys it does not know, with no warning. `pi.getSettings()` gives an extension the user and project settings merged (`docs/extensions.md`). The `agentx` key and the skills extension's scan depend on this.

## CLI

- The CLI is `dist/bundle/cli.js` in the package (`piCli` in `pi-runner.ts`).
- `.pi/` resources load only in a trusted project. Pi asks in a terminal; with no terminal it skips them. `--approve` trusts the project for one run (`src/core/project-trust.ts`).
- `-nc` skips `AGENTS.md` and `CLAUDE.md`.
- `auth login <provider>` writes `auth.json` in the agent directory without starting a session. It needs a terminal. `--api-key` saves a key instead; `--no-browser` signs in another way, such as over SSH (`agentx login`).
- `auth check --provider <provider>` exits 0 when the provider has credentials (a login, an environment key, or a key in `models.json`), 1 when it has none, 2 when they are invalid. It refreshes an expired login unless given `--no-refresh` (`docs/cli.md`; `hasModelLogin`). It needs a provider or a model: nothing checks for any login.
- `--list-models` prints a table of the models whose provider has credentials, on stdout. With none, the first line there starts with `No models available`. It exits 0 either way and starts no session (`src/cli/list-models.ts`). `hasModelLogin` reads it as the check for any login.
- The `bash` tool runs commands in Pi's own environment (`getShellEnv` in `src/utils/shell.ts`), so `AGENTX_AGENT` reaches them, and `agentx` refuses to run inside an agent, and so do `AGENTX_PROXY`, `AGENTX_TOKEN` and `AGENTX_THREAD`, with which `curl` calls through the proxy.

## Logins and models

What `src/coordinator-runtime/models/` uses for [Settings › Models](../coordinator-runtime/runtime.md#models-and-logins), and `pi-runner.ts` to pick an agent's model.

- `ModelRuntime.create({ authPath, modelsPath })` is Pi's own logins and models over those two files, as `auth login` uses (`src/core/model-runtime.ts`). `getProviders()` gives each provider's `auth`: `oauth`, with its `name`, for a sign-in with an account; `apiKey.login` for one that takes a key. `getModels(provider)` its models, `listCredentials()` the logins stored, `logout(provider)` removes one.
- `login(provider, "oauth" | "api_key", interaction, { getDeviceId })` runs a sign-in through `interaction`: `notify` shows a step (`info`, `auth_url`, `device_code`, `progress`), `prompt` asks and waits (`text`, `secret`, `select`, `manual_code`), and `signal` cancels. Pi does not export these types; agentx takes them from `login`'s parameters.
- ChatGPT's sign-in needs a device id: `SettingsManager.getOrCreateDeviceId()` keeps it in the agent directory's `settings.json`.
- A sign-in with an account opens a page that comes back to a server on this machine, such as `localhost:1455` for OpenAI and Codex, or a random port for OpenRouter. When the browser is on another machine, it ends on a page that does not load, and Pi takes its address as the `manual_code` answer. OpenAI's fails at once when another program holds port 1455. Codex also offers a device code.
- In `models.json`, `{ "id" }` alone under a built-in provider's `models` adds a model with Pi's defaults: a 128,000-token window, text only.
- `--provider <p> --model <id>` wins over the model a continued session saved, which Pi otherwise goes on with, ignoring `defaultModel`. It matches the id loosely (`resolveCliModel`), and works for a provider an extension adds.
- `enabledModels` in settings would put its first model above `defaultModel` in every new session (`findInitialModel`), so agentx keeps its own list in `agentx.json` instead.

## Sessions

- `--session-dir <dir>` sets the one folder where sessions are stored and looked up, not its subfolders. `--continue` takes the newest `.jsonl` in it, by modified time, whose header `cwd` is Pi's working directory, compared as resolved text with no symlinks followed. With none, it starts a new session there (`continueRecent`, `findMostRecentSession` in `src/core/session-manager.ts`). Pi's working directory is the agent's real path, so every process of a thread finds the same session.
- The file is JSON lines: a header, then one entry per line, each written whole when it is added (`_persist`). Pi skips a line it cannot parse. `ctx.sessionManager.getEntries()` gives the entries, without the header, in the order written; the [memory index](pi-package.md#memory) takes them from there.
- `pi.appendEntry(customType, data)` writes an entry of type `custom` into the session file at once, with its time; the model never sees it, and `getEntries()` gives it like any other (`appendCustomEntry` in `src/core/session-manager.ts`).
- Nothing locks a session file. Two processes on one session each append from their own last entry, which forks the conversation. The event queue extension's lease prevents this.
- Closing a session sends `session_shutdown`. After it, the old `ctx` and `pi` throw when used, yet a timer an extension started keeps the process alive, and a throw from it ends the process. So the event queue extension stops its timer on `session_shutdown`.

## Delivering messages

What the event queue extension relies on.

- `pi.sendUserMessage(text, { deliverAs: "steer" })` queues the text as a steer during a run, and starts a run when Pi is idle. It returns nothing. A failure (no model, no login, compaction in progress) goes to the host as an extension error, not to the caller (`src/core/agent-session.ts`).
- A steer goes in before the next model call: after the current turn's tool calls, and also after a final turn with no tool calls, which then is not the last. A steer sent from a `turn_end` handler joins the same run.
- `pi.sendUserMessage()` runs no extension commands and expands no templates or skills. Its text goes through `input` handlers, and one that returns `handled` drops it with no run.
- Before a run starts, Pi prepares the prompt: `input` handlers, templates, the model and login check. Meanwhile `ctx.isIdle()` is true and nothing is pending (`_preparePrompt`).
- With no usable model, `ctx.model` is a placeholder whose provider Pi does not know, so `ctx.modelRegistry.getProvider(ctx.model.provider)` is undefined. `ctx.modelRegistry.getApiKeyAndHeaders(model)` says whether Pi can log in for a model, and why not. Pi refuses to start a run with no model or no login (`_preparePrompt`).
- Pi adds a user message to the session after its `message_end` event, so the entry exists by the next `context` event, which comes before every model call. No event carries a user message's entry id.
- When a run is aborted during a tool call, the turn still ends with `turn_end` and outcome `completed`, and `ctx.signal.aborted` is true. A steer sent then is saved to the session, and the model call that would read it is aborted.
- `ctx.abort()`, from any handler or timer, stops the tool call in progress and makes no further model call (`src/core/extensions/types.ts`).
- `agent_before_settle` carries `outcome`, `completed` or `error`, after Pi's own retries. It is not sent for an aborted run. `agent_settled` carries `aborted` and comes last, after the entries `agent_before_settle` handlers returned are written. Pi awaits each handler (`_emitAgentSettled`).
- Closing or replacing a session first aborts a run in progress, so extensions see `agent_settled` with `aborted: true` before `session_shutdown` (`src/core/agent-session-runtime.ts`).

## Packages

- `-e <folder>` loads a package folder where it is, from source, with all its resources, in temporary scope. A missing path is an error (`resolveExtensionSources` in `src/core/package-manager.ts`). The Pi runner loads agentx's Pi package this way.
- A `pi` manifest in a package's `package.json` lists its resources (`extensions`, `skills`, `prompts`, `themes`). Pi loads only what it lists, in the listed order (`collectPackageResources`).
- Pi warns when a package lists a host package, such as `@earendil-works/pi-coding-agent`, in `dependencies` (`src/core/resource-loader.ts`). agentx's Pi package lists it in `peerDependencies`.
- Project npm and git packages install into `<cwd>/.pi/npm` and `<cwd>/.pi/git` (`getNpmInstallRoot`, `getGitInstallRoot`), which the project's `.gitignore` leaves out.
- On start, Pi installs an npm package that is missing, or whose installed version differs from an exact version in the settings. A package it cannot install is skipped, and the session starts without it (`resolvePackageSources`). An exact version is never updated (`docs/packages.md`). The agent template pins exact versions.
- A package source ends with its version or ref after its last `@`: `npm:@scope/name@1.2.3`, `git:github.com/user/repo@v1` (`docs/packages.md`). `agentx upgrade-project` matches the template's packages by the source without it.

## Extensions

What the system prompt, skills, services, event queue and context extensions rely on.

- Pi calls an event's handlers one after another, awaiting each, in the order the extensions loaded (`emit` in `src/core/extensions/runner.ts`). It loads the `-e` package first, then the agent's extensions, then its built-in ones, such as MCP support (`mergePaths` in `src/core/resource-loader.ts`).
- Each session start emits `session_start`, then, once all its handlers have finished, `resources_discover`. Then Pi waits for input (`bindExtensions` in `src/core/agent-session.ts`). The event queue extension starts taking events at `resources_discover`.
- An extension adds an MCP server with `pi.registerMcpServer(name, config)`, in the shape of an `mcpServers` entry of `.pi/mcp.json`. Registered during `session_start`, it connects at once, and the first run waits up to 10 seconds for `direct` servers registered by then, so their tools, named `mcp__<server>__<tool>`, are in its first request (`docs/mcp.md`, `dist/extensions/mcp/index.js`). So a developer's extension that awaits in `session_start` before it registers one still gives the first event its tools.
- `before_agent_start` runs once per run, when a prompt starts one; a steered message does not run it (`_prepareRun`).
- A `before_agent_start` handler gets the session's context, as other events do: `ctx.sessionManager.getSessionFile()` gives the session's file (`emitBeforeAgentStart` in `src/core/extensions/runner.ts`).
- A `before_agent_start` handler that throws does not stop the run. Pi reports the error and goes on with the options as the handler left them (`emitBeforeAgentStart` in `src/core/extensions/runner.ts`).
- `event.systemPromptOptions.customPrompt` replaces Pi's preamble, and drops its tool list, rules and docs sections. Pi still adds the skills list and `cwd`, and tool schemas still reach the model (`buildSystemPromptSections` in `src/core/system-prompt.ts`).
- `getDocsPath()` and `getExamplesPath()`, exported by `@earendil-works/pi-coding-agent`, give the folders of the running Pi's docs and examples, wherever it is installed. The system prompt extension imports them at runtime and puts both paths in the preamble, as Pi's own docs section is dropped.
- `event.systemPromptOptions.sections` holds custom sections, each wrapped in `<name>` tags. They stay when `customPrompt` is set. A name must match `^[a-z][a-z0-9_-]*$` and not be `preamble`, or building the prompt throws. They come after Pi's own sections, in the order set, and an empty one is left out. Each run's handlers get fresh options, so a section no handler sets again is gone (`normalizeBuildSystemPromptOptions`). A session keeps its sections in the order they first came: a changed one keeps its place, a new one goes last (`getCurrentSystemMessage` in pi-ai's `src/utils/transcript.ts`). When a section changes, Pi sends the model only that section's new text (`diffSystemPromptSections`).
- `pi.registerTool` takes `parameters` as any JSON Schema. `execute(id, params, signal, onUpdate, ctx)` gets the extension context. A thrown error reaches the model as an error result.

## Skills discovery

- `~/.agents/skills` loads for every project; only user settings can exclude it. The skills extension leaves it out.
- In a trusted project, `.agents/skills` in `cwd` and in each folder above it, up to the git root, loads too (`collectAncestorAgentsSkillDirs` in `src/core/package-manager.ts`). So `agentx init-project` runs `git init`, and a project's own `.agents/skills` reaches every agent.
- In `before_agent_start`, `event.systemPromptOptions.skills` is the list of skills Pi writes into the prompt, each with its `filePath`. With an empty list Pi writes no `skills` section (`buildSystemPromptSections` in `src/core/system-prompt.ts`).
- Pi reads the skills once, when the session starts, and again only on `/reload` (`src/core/agent-session.ts`). The skills extension scans the settings' folders again on every run.
- Pi exports its loader, `loadSkillsFromDir({ dir, source })`, and `parseFrontmatter`. The loader skips a `SKILL.md` with no description, with a diagnostic naming its path, and only warns about a bad name. Of the frontmatter it reads only `name`, `description` and `disable-model-invocation`, so another key, such as `threads`, changes nothing it does (`src/core/skills.ts`).
- `parseFrontmatter(text)` gives `{ frontmatter, body }` (`src/utils/frontmatter.ts`): the YAML between a `---` at the text's very start and the next line that starts with `---`, whatever it is, a string or a list too, or `{}` when empty, and the text below, trimmed. Without both, `frontmatter` is `{}` and `body` the whole text. It throws on YAML it cannot parse.

## Context and compaction

What the episode, context and memory extensions rely on. Sources: `docs/extensions.md`, `docs/compaction.md`, `docs/session-format.md`, `src/core/agent-session.ts`, `src/core/compaction/compaction.ts`.

- Pi saves the model's answer to the session before it runs the answer's tool calls (`processEvents` in pi-agent-core's `src/agent.ts`). So while a tool runs, the branch's last assistant message is the answer that called it, with all its tool calls.
- A `turn_end` handler gets the entries proposed so far in `event.entries` and returns the whole list: `custom`, `custom_message`, `context_edit` and `compaction` drafts. Pi checks them together once every handler has run, and appends them in order; one bad draft drops them all. `event.toolResults` holds the turn's tool results, with their `details`.
- A `context_edit` entry with `replacement: null` omits its target from the model's context from then on; one with `replacement: { content }` replaces the target's content. A target is a user, assistant, tool result or custom message entry. The session file keeps the target. A string replacement on an assistant or tool result message becomes one text part. Pi checks each edit against the whole branch, so applying edits costs their number times the branch's length.
- `ctx.sessionManager.buildSessionProjection()` gives the entries as the model sees them: each with its source entry and its messages, none for an omitted one. `sessionEntryToContextMessages(entry)` gives an entry's messages as written.
- A `custom_message` draft becomes a user-role message for the model. It runs no `input` handlers.
- `agent_before_settle` comes once a run is over and takes the same drafts as `turn_end`. Each handler gets the drafts of the handlers before it and returns the whole list (`emitBoundary` in `src/core/extensions/runner.ts`). Drafts alone start no model call; `continue: true` does, when the context does not end with an assistant message. That continuation runs without `before_agent_start`, and `agent_before_settle` comes again after it.
- `ctx.getContextUsage()` is the last model response's token count plus Pi's estimate of the messages after it, a quarter of their length (`estimateTokens`). After a compaction it is `null` until the next response.
- Each assistant message keeps the provider's `usage`: `input`, `output`, `cacheRead` and `cacheWrite` tokens, each counted once; a failed answer's are zero (`calculateContextTokens`).
- Pi compacts by itself when the context passes the window less `compaction.reserveTokens` (default 16384): before a prompt, between turns, after the model refused a context as too long, and on `/compact`. It keeps the last `compaction.keepRecentTokens` (default 20000), never splits a tool call from its result, and can cut inside a run.

## RPC mode

What the Pi runner ([a thread's run](pi.md#a-threads-run)) and the event queue extension rely on. Sources: `docs/rpc.md`, `docs/rpc-extension-ui.md`, `src/modes/rpc/rpc-mode.ts`.

- `--mode rpc` keeps Pi running with no terminal, with the other flags as usual. It reads commands from its input and writes records to its output, one JSON object per line, each ended by a line feed. Pi waits when nobody reads its output. Diagnostics go to its error output.
- A session works with no command sent: its extensions start and their timers run.
- Pi closes the session and exits when its input closes (exit code 0), on `SIGTERM` (143) and on `SIGHUP` (129). It does not handle `SIGINT`, which ends it at once.
- A failed write to its output, other than on a full buffer, ends Pi at once with exit code 1, without closing the session (`writeRawStdout` in `src/core/output-guard.ts`). Once its reader is gone, its next write fails with `EPIPE`. Node still runs the process's `exit` listeners.
- `ctx.shutdown()` ends Pi with exit code 0: at once when the session is idle and no command is being handled, also during `session_start`; during a run, once the run has settled.
- An extension's dialog (`ctx.ui.select`, `confirm`, `input`, `editor`) is written to the output as an `extension_ui_request`. It waits, with no time limit unless the extension set one, for an `extension_ui_response` with the same id. With `cancelled: true`, `confirm` returns false and the others return nothing. Pi ignores an answer whose id it is not waiting for (`handleInputLine`).
- `ctx.ui.notify` is written the same way and expects no answer. An error in an extension's handler is written as an `extension_error` record.
- When Pi cannot start a session, for example because an extension does not load, it writes a line starting with `Error:` to its error output and exits with code 1 (`src/main.ts`). A missing model does not stop it: the session starts with the placeholder model.
