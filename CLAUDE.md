# CLAUDE.md

## Project

agentx is a meta harness around the [pi coding agent](https://github.com/earendil-works/pi): the npm package `@cognisphere-sh/agentx`, with the command `agentx`. What it is, its design goals and how it works are in [docs/README.md](docs/README.md), and nowhere else.

### Where things are

Each module's doc is the only place its facts are written. This table only points.

| Code | Is | Doc |
|---|---|---|
| `src/cli/` | The developer's commands | [cli.md](docs/architecture/cli.md) |
| `templates/` | The project and the agent that the CLI creates | [cli.md](docs/architecture/cli.md#the-project) |
| `templates/project/web/` | The web app a project starts with: sign-in, the app launcher, Settings | [web-app.md](docs/architecture/web-app.md) |
| `src/contract/` | What the coordinator and an agent agree on: the files in an agent's storage, and an event with its inbox. Both runtimes import it; they import nothing of each other. Read it first | [contract.md](docs/architecture/contract.md) |
| `src/agent-runtime/` | What runs one agent | [runtime.md](docs/architecture/agent-runtime/runtime.md) |
| `src/agent-runtime/events/` | The inbox, the queue, the router loop | [events.md](docs/architecture/agent-runtime/events.md) |
| `src/agent-runtime/workflows/` | Events handled by a script | [workflows.md](docs/architecture/agent-runtime/workflows.md) |
| `src/agent-runtime/pi/` | The Pi runner: a Pi process per thread | [pi.md](docs/architecture/agent-runtime/pi.md) |
| `src/agent-runtime/pi/pi-package/` | What Pi loads into every agent: the prompt, extensions and skills | [pi-package.md](docs/architecture/agent-runtime/pi-package.md) |
| `src/coordinator-runtime/` | `agentx serve`: the agents, the API server, the services | [runtime.md](docs/architecture/coordinator-runtime/runtime.md) |
| `src/coordinator-runtime/agents/` | Keeps the agents running and writes into their storage | [agents.md](docs/architecture/coordinator-runtime/agents.md) |
| `src/coordinator-runtime/services/` | A service's contract, what services share, and agentx's nine | [services.md](docs/architecture/coordinator-runtime/services/services.md), and a file for each service beside it |
| `test/` | Tests, against the built `dist/`, with a fake model | [develop.md](docs/develop.md#tests) |

### Documentation

Docs are part of every change. A change is not done until the docs match the code.

The docs are in `docs/`: one `README.md` (what agentx is, the quick start, the design, links), `develop.md` (working on agentx itself), `tasks/`, and `architecture/`, with a file per module: `cli.md`, and a folder for a module that has independent modules of its own, such as `agent-runtime/`, with a file for each, named after it (`runtime.md` for what they share). A file says what a person uses first, then how it works.

- **One source of truth.** Each fact is written in one file. Every other file, this one included, names the thing or links to it. A change to a module changes that module's file and no other.
- **Few files.** A new part of a module is a section in the module's file, not a new file.
- **No decision log and no history.** A file says its design in a few lines, as it is; git keeps how it got there.
- **This file holds rules and pointers**, no design: the table above gets a row or a link when a module's doc moves, and nothing more.
- **The archive**, `docs_archived/`, holds the old docs and the tasks before `docs/tasks/`, as they were. Never edit it. A fact that is only there moves into `docs/`, simplified, when its module is reviewed.
- **Tasks** are in `docs/tasks/`, one file per task with YAML frontmatter, format in its README: not done yet in `backlog/`, finished in `done/`, which do not change. Make a task only when the developer asks for one; for a major change or a new feature, propose one first.

### Working on this repo

- Read [docs/README.md](docs/README.md) first, then the doc of the module you change; for a module not moved yet, its old doc in `docs_archived/architecture/`.
- Check Pi's behavior in its source or docs (`node_modules/@earendil-works/pi-coding-agent`) before relying on it, and record what we rely on in the [Pi reference](docs/architecture/agent-runtime/pi-reference.md).
- Code: TypeScript, ESM, Node >= 26, tabs. One concept per file, a first-line comment saying what the file is for, a one-line doc comment on every export. Comments explain why, not what. No `any`, no inline imports. Exact dependency versions.
- After code changes: `pnpm run check`, and `pnpm test` when the queue, the agent's process, `agentx serve` or the Pi package changed. `pnpm run build` writes `dist/`, which the CLI runs from.
- Instructions, the CLI's hints and the docs use pnpm, and name the command itself (`agentx dev`), not a package script.
- Every change reaches `main` through a pull request from a branch of its own, with its lines under Unreleased in [CHANGELOG.md](CHANGELOG.md) when a user sees the change, as its top says. `pnpm run release` publishes them as a version ([develop agentx](docs/develop.md#branches-pull-requests-and-releases)).
- Never commit unless asked.

---

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.
