// The coordinator's address and API token for the web app's server, in agentx/storage/web/.api.json, written at each start of agentx serve. The web
// app reads it at each call, as the port may change between starts, and calls the coordinator's private routes with the token, such as the bucket's.
// It holds the bucket's public address too, when it has one, so the web app lets an agent's page show the bucket's public files and no others.

import { rmSync } from "node:fs";
import { join } from "node:path";
import { webApp } from "./project/project-config.js";
import { writePrivate } from "./services/shared/secret-store.js";

/** Writes `url`, `token` and any `bucketPublicUrl` to .api.json in the web app's storage of `agentX`, readable by its owner only; without a token, removes it. */
export function writeWebAppApi(agentX: string, url: string, token: string | undefined, bucketPublicUrl: string | undefined): void {
	const { api } = webApp(join(agentX, "storage"));
	if (token === undefined) rmSync(api, { force: true });
	else writePrivate(api, { url, token, bucketPublicUrl });
}
