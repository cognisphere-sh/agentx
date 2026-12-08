---
name: bucket
description: How to keep files in the project's bucket through the bucket service, private or public, and how to give a link that downloads one until it expires. Read it before you store a file for later, share a file with a person or an outside service, or host a file, such as an image for a page.
metadata:
  version: 4
---

# Files in the bucket

The `bucket` service keeps your files in the project's S3 bucket, in a folder of your own, with keys you never see. No other agent sees your folder, and you see no other's.

Use it to share a file with a person or an outside service, by a link that expires, or to host a file, public at an address of its own.

- **Upload** with route `put`: `{"file": "storage/workspace/report.pdf", "name": "reports/2026-12.pdf"}`. `file` is in your directory or storage; `name` is its path in your folder, the file's own name when you leave it out. A file of that name is replaced. `contentType` comes from the name's extension when you leave it out.
- **Private or public.** A file is private unless you send `"public": true`. Anyone can read a public file, for good, at the `url` the answer gives, so make one public only when it is meant for anyone, such as an image on a page. When `put` says no file can be public, upload it private and give a link.
- **A link that downloads** a file: route `url`, `{"name": "reports/2026-12.pdf", "seconds": 86400}`. Anyone with the link downloads the file until `expiresAt`: an hour when you give no `seconds`, 7 days at most. A name with no file is refused. Give the shortest time the task needs, and tell the person when it expires.
- **Read a file back** with a short link from `url`, which you download yourself, such as `curl -fsSo storage/workspace/report.pdf '<url>'`.
- **List** your files with route `list`, `{"prefix": "reports/"}` for those whose names start so; **delete** one with route `delete`, `{"name": "reports/2026-12.pdf"}`.
- When a call says the service is off, tell your developer (see `agentx-core-developer`), who sets the bucket up.
