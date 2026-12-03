---
name: restic-backups
title: Back up a server's storage with restic again, uploading only what changed and encrypted
description: Snapshots upload the whole storage, unencrypted, every time; restic would upload only what changed, encrypt it, and keep many more backups for the same space.
type: feature
priority: none
status: idea
modules: [cli]
created: 2026-12-03
updated: 2026-12-03
---

A backup is now one `.tar.gz` of `agentx/storage/` per snapshot ([backups](../../architecture/cli.md#backups)): simple, and readable with any S3 tool, but each one uploads and stores the whole storage, and nothing is encrypted. 0.1.4 made backups with restic instead ([#6](https://github.com/cognisphere-sh/agentx/pull/6), whose code is in git); [#13](https://github.com/cognisphere-sh/agentx/pull/13) replaced it.

What restic gave:

- **Only what changed is uploaded.** It splits files into pieces and uploads a piece once, so a backup of a storage that barely changed is small, and `keep` can be much larger for the same space.
- **Encryption.** A repository is encrypted with a password, so the bucket's keys alone read nothing.
- **Its own repository format**, which needs restic, and the password, to restore.

What #6 needed, and a return would again:

- restic installed on the server (`agentx server setup` took it from apt; Ubuntu 24.04 has 0.16.4), and `backup.password` with a copy kept off the server.
- `restic unlock` before each backup, as a killed run leaves a lock in the bucket that stops every later one.
- The same copies of the SQLite files, and the same excludes, as a snapshot takes now.
- The region named for Contabo: on a server, restic hung there without one, and answered at once with `AWS_DEFAULT_REGION=us-east-1`, which agentx would have to pass it itself, as `agentx/.env` never reaches restic's environment. And a check of a reported stale-lock error with Ceph's S3, which Contabo runs.

Restoring a snapshot made now would stay possible, or be dropped, as part of the plan.
