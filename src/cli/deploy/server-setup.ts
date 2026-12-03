// `agentx server setup`: makes an Ubuntu server ready to run the project. Each step does only what is missing, so it runs again any time, such as
// after the domain changes: user services that outlive the login, Caddy with HTTPS for publicUrl, the system libraries of the agents' Chrome,
// restic and the backups' repository, the model logins, and the project's own deploy/setup.sh.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { publicUrl } from "../../coordinator-runtime/project/config-values.js";
import { Coordinator } from "../../coordinator-runtime/coordinator.js";
import { askSetup } from "./ask-setup.js";
import { backups, backupsOff, openRepository } from "./backup.js";
import { runProjectScript } from "./project-scripts.js";
import { caddyfile, serverDomain, writtenByAgentx } from "./server-files.js";
import { output, run, sudo, writeAsRoot } from "./system.js";

/** Caddy's config file, which agentx server setup owns on the server. */
export const caddyConfig = "/etc/caddy/Caddyfile";

/** Sets up this server for the project whose `agentx/` directory is `agentX`. */
export async function setUpServer(agentX: string): Promise<void> {
	const root = dirname(agentX);
	keepUserServices();
	const domain = ownDomain(agentX);
	await serveWithCaddy(root, domain);
	// The project's install downloads Chrome; its system libraries need apt, so root.
	if (!run(process.execPath, [fileURLToPath(import.meta.resolve("agent-browser/bin/agent-browser.js")), "install", "--with-deps"], true)) {
		console.error("Chrome's system libraries are not installed, so the agents' browser does not work; the rest goes on. Run this again to try once more.");
	}
	setUpBackups(agentX);
	await askSetup(agentX, new Coordinator(agentX));
	runProjectScript(root, "setup");
	console.log(`Set up: https://${domain}/services/* goes to the agents, the rest to the web app. Start them with agentx server start.`);
}

// Lingering starts the user's services at boot and keeps them running after the person logs out.
function keepUserServices(): void {
	const user = userInfo().username;
	if (output("loginctl", ["show-user", user, "--property=Linger", "--value"]) !== "yes") sudo(["loginctl", "enable-linger", user]);
	console.log(`User services: ${user}'s run at boot and after logout.`);
}

// restic, from apt, and the backups' repository in the bucket, when agentx.json's backup has a URL; agentx server start starts their timer.
function setUpBackups(agentX: string): void {
	const settings = backups(agentX);
	if (settings === undefined) return console.log(backupsOff);
	if (output("restic", ["version"]) === undefined) {
		console.log("Installing restic from apt...");
		sudo(["apt-get", "update", "-qq"]);
		sudo(["apt-get", "install", "-y", "-qq", "restic"]);
	}
	openRepository(agentX, settings);
}

// The domain of publicUrl, whose DNS must point at this server, as Let's Encrypt checks the domain by connecting to it.
function ownDomain(agentX: string): string {
	const url = publicUrl(agentX);
	const domain = serverDomain(url);
	if (domain === undefined) {
		throw new Error(`The project's publicUrl is ${JSON.stringify(url)}: set it to https://<your domain>, in agentx/.env as the variable agentx.json's publicUrl names, with the domain's DNS pointing at this server.`);
	}
	return domain;
}

// Caddy as the HTTPS proxy for `domain`, installed from its apt repository, with the firewall open for Let's Encrypt and HTTPS; waits for the certificate.
async function serveWithCaddy(root: string, domain: string): Promise<void> {
	if (output("caddy", ["version"]) === undefined) {
		console.log("Installing Caddy from its apt repository...");
		run("bash", [
			"-c",
			`set -euo pipefail
sudo apt-get update -qq
sudo apt-get install -y -qq curl gnupg > /dev/null
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | sudo tee /etc/apt/sources.list.d/caddy-stable.list > /dev/null
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update -qq
sudo apt-get install -y -qq caddy > /dev/null`,
		]);
	}
	const config = caddyfile(root, domain);
	const draft = mkdtempSync(join(tmpdir(), "agentx-"));
	writeFileSync(join(draft, "Caddyfile"), config);
	const valid = run("caddy", ["validate", "--adapter", "caddyfile", "--config", join(draft, "Caddyfile")], true);
	rmSync(draft, { recursive: true });
	if (!valid) throw new Error(`Caddy refused this config:\n${config}`);
	// A Caddyfile that agentx did not write, such as the package's sample, is kept beside it.
	if (existsSync(caddyConfig) && !readFileSync(caddyConfig, "utf8").includes(writtenByAgentx)) sudo(["cp", caddyConfig, `${caddyConfig}.before-agentx`]);
	writeAsRoot(caddyConfig, config);
	if (output("sudo", ["ufw", "status"])?.startsWith("Status: active")) {
		// 80 for Let's Encrypt's check and the redirect to HTTPS.
		sudo(["ufw", "allow", "80/tcp"]);
		sudo(["ufw", "allow", "443/tcp"]);
	}
	sudo(["systemctl", "enable", "--quiet", "caddy"]);
	sudo(["systemctl", "reload-or-restart", "caddy"]);

	console.log(`Getting the certificate for ${domain} from Let's Encrypt...`);
	for (const end = Date.now() + 120_000; Date.now() < end; ) {
		// Any answer means the certificate is valid: until the project runs, Caddy answers 502.
		const answered = await fetch(`https://${domain}/services/`, { signal: AbortSignal.timeout(10_000) }).then(
			() => true,
			() => false,
		);
		if (answered) return console.log(`HTTPS: https://${domain} has its certificate.`);
		await new Promise((resolve) => setTimeout(resolve, 4000));
	}
	run("sudo", ["journalctl", "--unit=caddy", "--lines=25", "--no-pager"], true);
	throw new Error(`No valid certificate for ${domain} after two minutes: Caddy's log is above. Check that the domain's DNS records point at this server only. Caddy keeps trying by itself; run this again to check.`);
}
