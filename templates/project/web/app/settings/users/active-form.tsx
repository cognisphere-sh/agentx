"use client";
// Deactivating a user, who is signed out and cannot sign in, or reactivating them.
import { useActionState } from "react";
import { Status } from "../../../components/form.tsx";
import { setActive } from "./actions.ts";

/** The button that turns the user of this id off or on again. */
export function ActiveForm({ userId, active }: { userId: string; active: boolean }) {
	const [state, formAction, pending] = useActionState(setActive, {});
	return (
		<form className="form card" action={formAction}>
			<h2 className="title">{active ? "Deactivate" : "Deactivated"}</h2>
			<p className="caption">
				{active
					? "A deactivated user is signed out at once and cannot sign in. Their data stays."
					: "This user cannot sign in. Reactivate them to let them in again."}
			</p>
			<input type="hidden" name="userId" value={userId} />
			<input type="hidden" name="active" value={active ? "false" : "true"} />
			<Status state={state} />
			<div className="actions">
				<button type="submit" className={active ? "button danger" : "button"} disabled={pending}>
					{active ? "Deactivate" : "Reactivate"}
				</button>
			</div>
		</form>
	);
}
