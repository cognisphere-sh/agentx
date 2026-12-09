// The web app's way to and from the coordinator, in agentx/storage/web/.api.json, written at each start of agentx serve: the coordinator's address
// and the API token, with which the web app's server calls its private routes, such as the bucket's; and a secret, new at each start, with which the
// api service calls the web app for an agent. The web app reads it at each call, as the port and the secret change between starts. It holds the
// bucket's public address too, when it has one, so the web app lets an agent's page show the bucket's public files and no others.

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { webApp } from "./project/project-config.js";
import { writePrivate } from "./services/shared/secret-store.js";

/** Makes a new secret, writes it with `url`, any `token` and any `bucketPublicUrl` to .api.json in the web app's storage of `agentX`, readable by its owner only, and returns it. */
export function writeWebAppApi(agentX: string, url: string, token: string | undefined, bucketPublicUrl: string | undefined): string {
	const secret = randomBytes(32).toString("hex");
	writePrivate(webApp(join(agentX, "storage")).api, { url, token, secret, bucketPublicUrl });
	return secret;
}
