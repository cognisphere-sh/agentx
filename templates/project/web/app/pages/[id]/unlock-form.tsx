"use client";
// What a page with a password shows until the browser has its cookie: the password, and whether to remember it.
import { useActionState } from "react";
import { Status } from "../../../components/form.tsx";
import { unlockPage } from "./actions.ts";

/** The form for the page of this id. It names nothing of the page, not even its title. */
export function UnlockForm({ id }: { id: string }) {
	const [state, formAction, pending] = useActionState(unlockPage, {});
	return (
		<main className="notice-page">
			<form className="form card unlock-form" action={formAction}>
				<h1 className="title-lg">This page asks for a password</h1>
				<p className="caption">Whoever gave you the link has it: two words, such as kabeto mirasu.</p>
				<input type="hidden" name="id" value={id} />
				<div className="field">
					<label htmlFor="page-password">Password</label>
					<input id="page-password" name="password" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} required autoFocus />
				</div>
				<label className="check">
					<input type="checkbox" name="remember" />
					<span>Remember it on this device for 30 days</span>
				</label>
				<Status state={state} />
				<div className="actions">
					<button type="submit" className="button primary" disabled={pending}>
						{pending ? "Opening…" : "Open the page"}
					</button>
				</div>
			</form>
		</main>
	);
}
