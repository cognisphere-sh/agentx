# Bucket service

The `bucket` service keeps the agents' files in the project's S3 bucket, such as one of Contabo's Object Storage, with the project's keys, which no agent holds. Each agent has a folder of its own and reaches no other: it uploads a file there, private or public, gets a link that downloads a file until it expires, lists its files and deletes one. An agent uses it to share a file with a person or an outside service, or to host one. The [web app](../../web-app.md) keeps its files there too, in its folder `web/`, through private routes, so its server holds no key either.

The code is `src/coordinator-runtime/services/bucket/`, and the requests go through the [AWS SDK](services.md#the-s3-client). The model's instructions are the [`bucket` skill](../../../../src/agent-runtime/pi/pi-package/skills/bucket/SKILL.md). The model calls a route with its [`service` tool](../../agent-runtime/pi-package.md#services), and a workflow with [`ctx.service`](../../agent-runtime/workflows.md#the-script), such as `ctx.service("bucket", "url", { name: "reports/2026-12.pdf" })`.

## Set it up

1. Make a private bucket, and find its S3 keys and, for public files, the bucket's public address. On Contabo, the [server steps](../../cli.md#4-buckets-for-the-backups-and-the-agents-files) say where each is.
2. Set the variables `services.bucket` names in `agentx/.env`: `AGENTX_BUCKET_URL`, `AGENTX_S3_ACCESS_KEY`, `AGENTX_S3_SECRET_KEY`, and `AGENTX_BUCKET_PUBLIC_URL` for public files.
3. Start `agentx serve` again. When a value is missing or wrong, it logs `Service "bucket" is off` and why.

## Config

`services.bucket` in [`agentx.json`](../runtime.md#agentxjson), as a new project has it:

```json
"bucket": {
	"url": "$AGENTX_BUCKET_URL",
	"accessKey": "$AGENTX_S3_ACCESS_KEY",
	"secretKey": "$AGENTX_S3_SECRET_KEY",
	"publicUrl": "$AGENTX_BUCKET_PUBLIC_URL"
}
```

| Key | Is |
|---|---|
| `url` | The bucket, `https://<endpoint>/<bucket>`, with a path in it if you like, such as `https://eu2.contabostorage.com/agentx-data`. Each agent's folder is `<path>/<agent>/`, and the web app's `<path>/web/`. Not the backups' bucket: the agents could read and delete the backups there. Without it, the service is off |
| `accessKey`, `secretKey` | The bucket's S3 keys, the same variables as the [backups'](../../cli.md#backups) in a new project |
| `publicUrl` | Where anyone reads a public file, the file's key after it: on Contabo, `https://eu2.contabostorage.com/<tenant id>:<bucket>`, as Contabo serves no public file at the bucket's plain address. Without it, every file is private |

## Routes

Each is an `agent` route, under `/services/bucket/`, and acts only in the calling agent's folder. A file's `name` is its path there, such as `images/cat.png`: plain parts, with no empty, `.` or `..` part, 512 characters at most.

| Route | Body | Answers |
|---|---|---|
| `put` | `file`, a path in the agent's directory or storage; `name`, the file's own name when left out; `public`; `contentType`, from the name's extension when left out | `{ name, bytes, url? }`, `url` being the public file's address. A file of that name is replaced |
| `url` | `name`, `seconds`: 3600 when left out, 1 to 604800 (7 days) | `{ url, expiresAt }`, a link that GETs the file; 404 for a name with no file |
| `list` | `prefix`, the start of the names, when given | `{ files: [{ name, bytes, modified }] }` |
| `delete` | `name` | `{ deleted }` |

The web app's routes are `private`, with the API token, under `/services/bucket/web/`, and act in its folder `web/`. How the web app calls them: [the web app](../../web-app.md).

| Route | Body | Answers |
|---|---|---|
| `web/put` | As `put`, `file` being a path in `agentx/storage/web/files/`, from there or absolute. Its real path must be in that folder, so no path or link reaches the database, the auth secret or `.api.json` beside it | As `put` |
| `web/url` | As `url`, and `agent`, an agent the coordinator runs, for a link to a file of that agent's folder, such as for a preview | As `url` |
| `web/list` | As `list` | As `list` |
| `web/delete` | As `delete` | As `delete` |

A call the store fails answers 502 with why, and a call the service refuses 400.

## How it works

- **Private and public.** A file is uploaded with S3's `public-read` permission when it is public, and without, so private, otherwise; uploading it again sets it anew. Its address is `<publicUrl>/<key>`. A large file goes up in parts.
- **Links.** `url` signs a link with the project's keys for the time asked ([the S3 client](services.md#the-s3-client)). The link names one file of the agent's folder.
- **No link uploads.** A store that takes headers a link did not sign, as Ceph, which Contabo runs, did before [CVE-2026-54330](https://docs.ceph.com/en/latest/security/CVE-2026-54330/), lets the holder of an upload link make the upload a copy of any file the keys read, or public. An upload goes through `put`.
- **No secret leaves.** The keys are the coordinator's, as every value `agentx.json` names, and an agent's processes never get them ([values](../runtime.md#agentxjson)).

## Limits

- **Public files on Contabo are untried.** Contabo lists a file's own `public-read` permission as supported, but no source shows it working: try one public `put` on a new account, and open its `url`. A file made private again may stay readable for up to an hour, Contabo's cache.
- **A link cannot be taken back** before it expires, but by deleting the file, or by changing the keys, which ends every link.
- **The service changes no file's permission** but by uploading it again.
- **The web app's routes are reachable from the internet**, as every service's are: Caddy and `agentx dev`'s tunnel send `/services/*` to the coordinator ([ports](../../cli.md#ports)). The API token is their only guard: whoever holds it reads, links and deletes the web app's files, and links any agent's.
