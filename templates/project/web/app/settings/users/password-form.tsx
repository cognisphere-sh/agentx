"use client";
// The form that gives a user a new password.
import { useActionState } from "react";
import { Status } from "../../../components/form.tsx";
import { minPasswordLength } from "../../../lib/password.ts";
import { setPassword } from "./actions.ts";

/** A new password for the user of this id. The field clears after each try. */
export function PasswordForm({ userId }: { userId: string }) {
	const [state, formAction, pending] = useActionState(setPassword, {});
	return (
		<form className="form card" action={formAction}>
			<h2 className="title">Password</h2>
			<input type="hidden" name="userId" value={userId} />
			<div className="field">
				<label htmlFor="new-password">New password</label>
				<input id="new-password" name="password" type="password" autoComplete="new-password" minLength={minPasswordLength} required />
			</div>
			<Status state={state} />
			<div className="actions">
				<button type="submit" className="button" disabled={pending}>
					{pending ? "Setting…" : "Set password"}
				</button>
			</div>
		</form>
	);
}
