---
name: bucket
description: How to keep files in the project's bucket through the bucket service, private or public, and how to give a link that downloads one or lets someone upload one, until it expires. Read it before you store a file for later or for a person, or share a file by a link.
metadata:
  version: 1
---

# Files in the bucket

The `bucket` service keeps your files in the project's S3 bucket, in a folder of your own, with keys you never see. No other agent sees your folder, and you see no other's.

- **Upload** with route `put`: `{"file": "storage/workspace/report.pdf", "name": "reports/2026-12.pdf"}`. `file` is in your directory or storage; `name` is its path in your folder, the file's own name when you leave it out. A file of that name is replaced.
- **Private or public.** A file is private unless you send `"public": true`. Anyone can read a public file, for good, at the `url` the answer gives, so make one public only when it is meant for anyone, such as an image on a page. When `put` says no file can be public, upload it private and give a link.
- **A link that downloads** a file: route `url`, `{"name": "reports/2026-12.pdf", "seconds": 86400}`. Anyone with the link downloads the file until `expiresAt`: an hour when you give no `seconds`, 7 days at most. Give the shortest time the task needs, and tell the person when it expires.
- **A link that uploads**: route `upload-url`, `{"name": "inbox/contract.pdf"}`. Whoever has it puts one file there, with an HTTP PUT of its bytes, until it expires, and the file is private. Find it afterwards with `list`.
- **List** your files with route `list`, `{"prefix": "reports/"}` for those whose names start so; **delete** one with route `delete`, `{"name": "reports/2026-12.pdf"}`.
- When a call says the service is off, tell a person: the project's developer sets the bucket up.
