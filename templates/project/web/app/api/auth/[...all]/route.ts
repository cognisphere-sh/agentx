// Better Auth's HTTP routes under /api/auth/: only the two the browser calls. Its rate limit and origin check apply here only.
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "../../../../lib/auth.ts";

const handler = toNextJsHandler(auth);

// Sign-in posts here from app/login/login-form.tsx, sign-out from components/account-menu.tsx. Every other route of Better Auth's,
// such as a user changing their own name or password, or the admin plugin's, is not one: who a user is, as an agent hears it from
// a page, is the admin's word, and Settings changes users through auth.api on the server, after its own checks.
const routes = new Set(["/api/auth/sign-in/email", "/api/auth/sign-out"]);

function notFound(): Response {
	return new Response(null, { status: 404 });
}

/** Signing in and out; any other path answers 404. */
export function POST(request: Request): Promise<Response> | Response {
	return routes.has(new URL(request.url).pathname) ? handler.POST(request) : notFound();
}

/** 404: no route of Better Auth's is reached with these methods. */
export { notFound as DELETE, notFound as GET, notFound as OPTIONS, notFound as PATCH, notFound as PUT };
