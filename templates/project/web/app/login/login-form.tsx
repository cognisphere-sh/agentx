"use client";
// The sign-in form. It posts to Better Auth's route rather than through a server action, as only the route applies its rate limit.
import { type FormEvent, useState } from "react";
import { Status } from "../../components/form.tsx";

const messages: Record<string, string> = {
	INVALID_EMAIL_OR_PASSWORD: "The email or the password is wrong.",
	BANNED_USER: "This account is deactivated. Ask an admin.",
};

/** Email and password; on success, the page goes to next. */
export function LoginForm({ next }: { next: string }) {
	const [error, setError] = useState("");
	const [pending, setPending] = useState(false);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		setPending(true);
		setError("");
		try {
			const response = await fetch("/api/auth/sign-in/email", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
			});
			if (response.ok) {
				// A full load, so every page starts from the new session.
				window.location.assign(next);
				return;
			}
			const body = (await response.json().catch(() => ({}))) as { code?: string; message?: string };
			setError(
				response.status === 429
					? "Too many tries. Wait a minute, then try again."
					: (messages[body.code ?? ""] ?? body.message ?? "Signing in failed. Try again."),
			);
		} catch {
			setError("The server could not be reached. Check your connection and try again.");
		}
		setPending(false);
	}

	return (
		<form className="form" onSubmit={submit}>
			<div className="field">
				<label htmlFor="email">Email</label>
				<input id="email" name="email" type="email" autoComplete="username" required autoFocus />
			</div>
			<div className="field">
				<label htmlFor="password">Password</label>
				<input id="password" name="password" type="password" autoComplete="current-password" required />
			</div>
			<Status state={{ error }} />
			<button type="submit" className="button primary wide" disabled={pending}>
				{pending ? "Signing in…" : "Sign in"}
			</button>
		</form>
	);
}
