// Next's settings: how large a request may be, forbidden() for a private page, what an agent's page may load, the dev tunnel's address, and
// where next dev's badge sits.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	// agentx dev's tunnel, whose address it sets as AGENTX_PUBLIC_URL: next dev refuses its own scripts to any host but localhost unless listed. next start ignores it.
	allowedDevOrigins: process.env.AGENTX_PUBLIC_URL ? [new URL(process.env.AGENTX_PUBLIC_URL).host] : [],
	// next dev's badge sits bottom left by default, over the side bar's last button, which folds it.
	devIndicators: { position: "bottom-right" },
	// An agent's page is in a frame of srcdoc, which no frame-src blocks. Its scripts could still send the frame elsewhere, with what
	// a person typed in the address; frame-src 'none' stops every navigation of the frame after the first.
	async headers() {
		return [{ source: "/pages/:id", headers: [{ key: "Content-Security-Policy", value: "frame-src 'none'" }] }];
	},
	experimental: {
		// forbidden() answers a private page a user may not see with a 403 and app/pages/[id]/forbidden.tsx.
		authInterrupts: true,
		// An upload enters through a server action, which refuses a body over this, 1 MB by default: 26 MB is a file of 25 MB
		// and the rest of its form.
		serverActions: { bodySizeLimit: "26mb" },
		// proxy.ts makes Next keep each request's body in memory up to this, 10 MB by default, and cut it there without an error.
		// Above the server actions' limit, so an upload too large is refused whole, never cut.
		proxyClientMaxBodySize: "30mb",
	},
};

export default nextConfig;
