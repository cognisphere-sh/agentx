# Changelog

What changes for a user of `@cognisphere-sh/agentx` in each release, newest first, one line each. How a line gets here and is released: [develop agentx](docs/user_guides/develop_agentx.md#branches-pull-requests-and-releases).

## Unreleased

## 0.1.4 - 2026-12-03

- `agentx server backup` and `agentx server restore`: a server backs up `agentx/storage/` with restic to an S3 bucket, such as Contabo's Object Storage, every `backup.everyHours`, and keeps the last `backup.keep`. (#6)
- A `"$NAME"` inside a list in `agentx.json` takes its value, as one in an object does. (#5)

## 0.1.3 - 2026-12-01

- Every outside interaction of an agent goes through the coordinator's services, and all config is in `agentx.json`. (#4)

## 0.1.2 - 2026-11-25

- A SIGINT and a SIGTERM within a second of each other are one stop, in either order. (#3)
- Pi sessions that exit without closing are handled. (#1)

## 0.1.1 - 2026-11-25

- A workflow's `ctx.send` can send a silent event, and a fold's summary of independent tasks has a part per task with its episodes' ids.

## 0.1.0 - 2026-11-24

- The first release on npm, as `@cognisphere-sh/agentx`, under the MIT license.
