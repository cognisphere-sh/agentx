# Develop agentx

For people who work on agentx itself. The rules for code, docs and changes are in [CLAUDE.md](../CLAUDE.md): read them first.

## Build and check

You need what a project needs: the [quick start](README.md#quick-start) names it.

```sh
pnpm install
pnpm run check    # type check
pnpm run build    # writes dist/, which the agentx command runs
pnpm test         # builds, then runs test/*.test.mjs
```

## Tests

The tests run against the built `dist/`, with no login and no network. Most make a scratch project in the temp directory, with this checkout linked in as its agentx, and run the built CLI, the agent's process and real Pi processes against a fake model on localhost. To run one file: `pnpm run build && node --test test/queue.test.mjs`.

| File | Tests |
|---|---|
| `queue.test.mjs` | The queue alone: event states, thread leases, and several processes on one file |
| `runner.test.mjs` | Pi threads: delivery, steering, retries, threads side by side, a process that dies, and the model a thread runs on. Also the CLI's project commands, the files the npm package ships, and that the two runtimes import nothing of each other |
| `agentx-run.test.mjs` | The rest of the agent's process: the router, workflows and their failure reports, stopping, and a loop that crashes |
| `coordinator.test.mjs` | The services and the API's address they are given, the `AgentManager` with stand-in processes, and `agentx serve` with two agents: its port, delivery between them, refusals, restarts and stopping. The db and pages services on SQLite, and [on Postgres](#tests) when there is one. The routes of Settings › Models, with a sign-in by key |
| `composio.test.mjs` | Composio against a fake Composio: the tools the model and workflows run, sessions, triggers and the webhook |
| `context.test.mjs` | The skills, episode and context extensions |
| `memory.test.mjs` | The memory extension, on two threads |
| `browser.test.mjs` | The agent's browser, without starting Chrome |
| `dev.test.mjs` | `agentx dev`, the model logins it reports, the API token and its ports, with a fake ngrok and a stand-in `next`. One test is skipped while port 3100 is in use |
| `server.test.mjs` | The ports in `agentx.json`, what `agentx server` writes, the deploy scripts' variables, and backups, against a fake S3 |
| `s3.test.mjs` | agentx's way to an S3 store: a file up and back, in parts when large, links, leftover parts, and tries again |
| `upgrade.test.mjs` | `agentx upgrade-project`, without reaching the registry |

The helpers: `project.mjs` makes the scratch project and runs the CLI in it, `fake-model.mjs` is the model, `fake-composio.mjs` is Composio, `fake-s3.mjs` is an S3 store, for the backups and the bucket service, and `queue-process.mjs` is a second process on a queue.

**On Postgres.** The tests of the db and pages services on Postgres, in `coordinator.test.mjs`, run against the database `AGENTX_TEST_DATABASE_URL` names, whose user may make databases and roles (`CREATEDB`, `CREATEROLE`) and need not be a superuser, on a server that checks passwords, as one test logs in with a wrong one. Each test makes a database of its own there, and drops it and the roles agentx made after. Without the URL they are skipped, and say so, but for the one that needs no database; CI runs them on a Postgres service, and fails when the URL is missing. On this machine, with Docker:

```sh
docker run -d --name agentx-test-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:17.6
docker exec agentx-test-pg psql -U postgres -c "CREATE ROLE agentx LOGIN CREATEDB CREATEROLE PASSWORD 'agentx'"   # once it has started
AGENTX_TEST_DATABASE_URL=postgres://agentx:agentx@localhost:5432/postgres pnpm test
docker rm -f agentx-test-pg
```

Supabase's own image, `public.ecr.aws/supabase/postgres`, takes the same, as its user `postgres`, which is no superuser there either.

## A local build

To run this checkout's `agentx` outside a project, such as for `init-project`, after `pnpm run build`:

```sh
pnpm add -g .                          # in the checkout
agentx init-project my-project         # anywhere
```

`pnpm remove -g @cognisphere-sh/agentx` undoes it.

To run a local build in a project, link it in place of [the copy the project pins](architecture/cli.md#design):

```sh
cd my-project/agentx
pnpm link <path-to-agentx>
cd .. && pnpm install
```

`pnpm link` writes the checkout's path into `agentx/package.json` as `link:`, into `agentx/pnpm-workspace.yaml` as an override, and into the lockfile. Do not commit them.

After a change to agentx:

| Changed | Do |
|---|---|
| Most code | `pnpm run build`, then start the project again. It runs `dist/` through the link. |
| The Pi package, `src/agent-runtime/pi/pi-package/` | Nothing: [Pi loads it as source](architecture/agent-runtime/runtime.md#helpers). |
| What the Pi package imports from the rest of agentx ([the list](architecture/agent-runtime/runtime.md#helpers)) | `pnpm run build` too: the rest of agentx runs it from `dist/`. |

## Branches, pull requests and releases

To make a pull request:

```sh
git switch -c feat/<name> main    # or fix/, docs/, chore/
pnpm run check && pnpm test
git push -u origin feat/<name>
gh pr create                      # fills in .github/pull_request_template.md
```

- The [template](../.github/pull_request_template.md) asks what changes and why, how it was tested, whether the docs match, and for its lines under Unreleased in [CHANGELOG.md](../CHANGELOG.md), and says what the title holds.
- CI, [`ci.yml`](../.github/workflows/ci.yml), runs `pnpm run check` and `pnpm test` on Ubuntu with Node 26, for every pull request and every push to `main`. `main` takes a pull request only squashed, once its `test` check passes; the repo allows auto-merge, which a release uses.

**A release** is `pnpm run release patch|minor|major`, once the pull requests it releases are merged, in a checkout with no changes. It works from `origin/main`, whatever is checked out, and stops when Unreleased lists nothing.

1. It opens a pull request, `release/<version>`, that raises `version` in `package.json` and moves the lines under Unreleased to `## <version> - <date>`, in the sections that have any.
2. It turns on auto-merge, so GitHub squashes it into `main` once its `test` check passes. When the check fails, nothing is released: close the pull request, delete its branch and start again.
3. On that push to `main`, CI tests it again, builds `dist/` from nothing, publishes it to npm, and makes the tag `v<version>` and a GitHub release whose notes are the version's lines in `CHANGELOG.md`.

CI releases a push to `main` only when its `version` has no tag yet, so no other pull request raises `version`.

- CI publishes with npm's [trusted publishing](https://docs.npmjs.com/trusted-publishers/), which needs no npm token and adds provenance. The trusted publisher on npmjs.com names `ci.yml` and the GitHub environment `npm`, which deploys only from `main`. Renaming either stops releases until the trusted publisher names the new ones.
- A release that failed runs again from the Actions tab: it skips npm when the version is there already.
- When CI cannot publish, publish the merged release by hand from `main`, in a terminal of your own, where npm can open the browser for 2FA: `rm -r dist && pnpm test && npm publish` (tsc leaves the output of deleted sources, so build from nothing). Then tag the commit `v<version>` and push the tag.
