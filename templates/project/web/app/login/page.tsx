// The sign-in page. There is no sign-up: an admin adds people in Settings.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Brand } from "../../components/brand.tsx";
import { currentUser } from "../../lib/access.ts";
import { LoginForm } from "./login-form.tsx";

/** The tab's title. */
export const metadata: Metadata = { title: "Sign in" };

// A base no request has: next is kept only when it stays on it.
const base = "http://app.invalid";

// Only a path on this site, so a link cannot send someone elsewhere after they sign in. Read as the browser reads it, which drops
// tabs and line breaks and takes \ for /; a path that comes out as //host would name another site too.
function safeNext(next: string | string[] | undefined): string {
	const url = typeof next === "string" ? URL.parse(next, base) : null;
	return url?.origin === base && !url.pathname.startsWith("//") ? `${url.pathname}${url.search}${url.hash}` : "/";
}

/** The form, or where the person was going when they are signed in already. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
	const next = safeNext((await searchParams).next);
	// The session, not the cookie: a deactivated user still has a cookie, and would go round between here and the proxy.
	if (await currentUser()) redirect(next);
	return (
		<main className="login">
			<div className="login-card">
				<Brand />
				<div>
					<h1 className="title-lg">Sign in</h1>
					<p className="caption">Use the email and password an admin gave you.</p>
				</div>
				<LoginForm next={next} />
			</div>
		</main>
	);
}
