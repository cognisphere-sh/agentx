// A first check on every request: without a session cookie, a page goes to the sign-in page and an API route answers 401, but an agent's call
// to an API route, with agentx's secret. It reads only that a cookie is there; pages, server actions and route handlers check the session, or
// the agent, themselves (lib/access.ts, lib/agent-call.ts). An agent's page that is not there or is turned off is the app's 404 from here.
import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { publicPaths } from "./app.config.ts";
import { agentCaller } from "./lib/agent-call.ts";
import { pageIsOn } from "./lib/pages.ts";

// Open whatever publicPaths says: without them no one could sign in. An agent's page and its calls check the viewer themselves,
// as a public page is for anyone with the link.
const open = ["/login", "/api/auth/*", "/api/health", "/pages/*", "/api/pages/*"];

// An exact path, or a prefix ending in "/*" that matches on whole segments: "/p/*" is /p and /p/x, not /private.
function matches(pathname: string, path: string): boolean {
	if (!path.endsWith("/*")) return pathname === path;
	const prefix = path.slice(0, -2);
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** Lets the request through, sends it to sign in, or answers an agent's page that is not there with the 404. */
export async function proxy(request: NextRequest): Promise<NextResponse> {
	const { pathname, search } = request.nextUrl;
	// notFound() in app/pages/[id]/page.tsx would answer it with Next's bare error document, painted by JavaScript; a path no
	// route has is the 404 page served whole, with the theme and the CSS, to a link followed in the app too. An id is URL-safe.
	const page = pathname.match(/^\/pages\/([^/]+)$/);
	if (page && !(await pageIsOn(page[1]))) {
		const notFound = request.nextUrl.clone();
		notFound.pathname = `${pathname}/not-found`;
		return NextResponse.rewrite(notFound);
	}
	if ([...open, ...publicPaths].some((path) => matches(pathname, path))) return NextResponse.next();
	if (getSessionCookie(request)) return NextResponse.next();
	// agentx's proxy service calls below /api/ only. A route an agent may call checks the caller itself, as the proxy skips a path ending in an extension.
	if (pathname.startsWith("/api/") && agentCaller(request)) return NextResponse.next();
	if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
	const login = new URL("/login", request.url);
	if (pathname !== "/") login.searchParams.set("next", pathname + search);
	return NextResponse.redirect(login);
}

/** Every path but Next's own files and files with an extension, such as those in public/. */
export const config = {
	matcher: ["/((?!_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)"],
};
