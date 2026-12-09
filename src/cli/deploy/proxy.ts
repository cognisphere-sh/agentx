// agentx dev's stand-in for the server's Caddy, which its tunnel points at: `/agentx/*` to agentx serve without `/agentx`, the rest to the web app,
// so the tunnel's address is the project's, the web app's and agentx serve's alike, as publicUrl is on a server.

import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { agentxPath } from "../../coordinator-runtime/project/project-config.js";
import type { Ports } from "../../coordinator-runtime/project/ports.js";

/** Starts the proxy on 127.0.0.1 at a free port, for agentx serve at `ports.agents` and the web app at `ports.web`; resolves to its port. */
export function startProxy({ agents, web }: Ports): Promise<number> {
	const server = createServer((incoming, outgoing) => {
		const url = incoming.url ?? "/";
		const toAgents = url.startsWith(`${agentxPath}/`);
		// The Host and the X-Forwarded- headers pass as they are, so the web app signs in at the tunnel's address.
		const forwarded = request({ host: "127.0.0.1", port: toAgents ? agents : web, method: incoming.method, path: toAgents ? url.slice(agentxPath.length) : url, headers: incoming.headers }, (answer) => {
			outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
			answer.pipe(outgoing);
		});
		// Not running yet, or stopped: 502, as Caddy answers then.
		forwarded.on("error", () => {
			if (!outgoing.headersSent) outgoing.writeHead(502);
			outgoing.end();
		});
		incoming.pipe(forwarded);
	});
	// It alone does not keep agentx dev running once the agents have stopped.
	server.unref();
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
	});
}
