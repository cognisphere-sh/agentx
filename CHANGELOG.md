# Changelog

What changes in each release of `@cognisphere-sh/agentx`, newest first. Each pull request that changes what a user of the package sees adds its lines under Unreleased, each ending with a link to the pull request, in one of these sections; one that changes nothing a user sees, such as tests, CI or this file, adds none:

- **Breaking Changes**: what stops working as it did, and what to do about it.
- **Added**: what a user can do that they could not, such as a command, a service or an option.
- **Changed**: changes to what is there.
- **Fixed**: what did not work as it should, and now does.

A release keeps the sections that have lines. How it is made: [develop agentx](docs/develop.md#branches-pull-requests-and-releases).

## Unreleased

### Breaking Changes

- `agentx dev` runs `next dev` at `ports.web`, 3000 by default, and it stops when that port is taken, rather than move to the next free one: set `ports.web` to a free port. ([#18](https://github.com/cognisphere-sh/agentx/pull/18))

### Added

- `ports` in `agentx.json` sets where the agents and the web app listen on `127.0.0.1`, 3100 and 3000 when left out, for `agentx serve`, `agentx dev` and `agentx server` ([ports](docs/architecture/cli.md#ports)). A new project has them, and `upgrade-project` adds them. ([#18](https://github.com/cognisphere-sh/agentx/pull/18))
- A Telegram event says `mentions-bot: true` when the message tags the bot by its `@username`, so an agent's router can tell a message to the bot from people's talk without knowing the bot's name. The service asks Telegram for the bot's username with `getMe` at start. ([#16](https://github.com/cognisphere-sh/agentx/pull/16))

### Changed

- `agentx serve` opens its API before it starts the services, so a port that is taken stops it before any service starts, such as before Telegram's webhook points at it. Until the services have started, their routes answer 503, so an outside service sends again. ([#18](https://github.com/cognisphere-sh/agentx/pull/18))
- A service that failed to start answers 503 with why on its `public` and `private` routes too, as while it starts, where they answered 404, so an outside service, such as Telegram for a bot's webhook, sends again. ([#PR](https://github.com/cognisphere-sh/agentx/pull/PR))
- The `bucket` skill says to use the service to share a file with a person or an outside service, by a link that expires, or to host a file, public at an address of its own. ([#17](https://github.com/cognisphere-sh/agentx/pull/17))
- The `bucket` service's routes, in every agent's prompt, give only each one's body and answer; its skill says the rest. ([#PR](https://github.com/cognisphere-sh/agentx/pull/PR))
- `agentx server setup` says how many backups the bucket holds; a bucket that does not open stops it with the store's answer. ([#PR](https://github.com/cognisphere-sh/agentx/pull/PR))

### Fixed

- `.env.example` and `.env` get a line for each `"$NAME"` in `backup` and `ports` too, such as a 0.1.4 project's own backup keys, which `upgrade-project` left out. ([#PR](https://github.com/cognisphere-sh/agentx/pull/PR))
- A backup's log names the snapshot without a doubled `/` when `backup.url` ends in one. ([#PR](https://github.com/cognisphere-sh/agentx/pull/PR))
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
