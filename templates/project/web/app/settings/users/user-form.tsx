"use client";
// The form to add a user or change one: name, email, a first password for a new one, admin, groups and their own apps.
import Link from "next/link";
import { useState } from "react";
import { type Choice, Choices, Status, useFormAction } from "../../../components/form.tsx";
import type { FormState } from "../../../lib/form.ts";
import { minPasswordLength } from "../../../lib/password.ts";

/** The values the form starts with. */
export type UserValues = { id?: string; name: string; email: string; isAdmin: boolean; groups: string[]; apps: string[] };

/** Adds a user, or changes one when values has an id. */
export function UserForm({
	action,
	values,
	groups,
	apps,
	self,
}: {
	action: (state: FormState, form: FormData) => Promise<FormState>;
	values: UserValues;
	groups: Choice[];
	apps: Choice[];
	/** The admin is editing themselves, so the admin role stays. */
	self?: boolean;
}) {
	const [state, submit, pending] = useFormAction(action);
	const [admin, setAdmin] = useState(values.isAdmin);

	return (
		<form className="form card" onSubmit={submit}>
			{values.id && <input type="hidden" name="userId" value={values.id} />}
			<div className="field">
				<label htmlFor="name">Name</label>
				<input id="name" name="name" defaultValue={values.name} autoComplete="off" required />
			</div>
			<div className="field">
				<label htmlFor="email">Email</label>
				<input id="email" name="email" type="email" defaultValue={values.email} autoComplete="off" required />
			</div>
			{!values.id && (
				<div className="field">
					<label htmlFor="password">Password</label>
					<input
						id="password"
						name="password"
						type="password"
						autoComplete="new-password"
						minLength={minPasswordLength}
						required
						aria-describedby="password-hint"
					/>
					<p className="hint" id="password-hint">
						{minPasswordLength} characters or more. Give it to them yourself; they cannot change it yet.
					</p>
				</div>
			)}
			<label className="check">
				<input
					type="checkbox"
					name="admin"
					checked={admin}
					onChange={(event) => setAdmin(event.target.checked)}
					disabled={self}
				/>
				<span>
					<b>Admin</b>
					<span className="hint">{self ? "You cannot remove your own admin role." : "Opens every app, and Settings."}</span>
				</span>
			</label>
			{/* A disabled checkbox is not sent, so the admin's own role is sent here. */}
			{self && <input type="hidden" name="admin" value="on" />}
			<Choices
				legend="Groups"
				name="groups"
				choices={groups}
				checked={values.groups}
				hint={admin ? "Admins open every app and see every page, whatever their groups." : "They open the apps of each group they are in."}
				empty={
					<>
						There are no groups yet. Make them in <Link href="/settings/groups">Groups</Link>.
					</>
				}
			/>
			<Choices
				legend="Apps"
				name="apps"
				choices={apps}
				checked={values.apps}
				hint={admin ? "Admins open every app." : "They open these too, besides their groups' apps."}
				empty="There are no apps to give yet. A developer adds them in app.config.ts."
			/>
			<Status state={state} />
			<div className="actions">
				<button type="submit" className="button primary" disabled={pending}>
					{pending ? "Saving…" : values.id ? "Save" : "Add user"}
				</button>
				<Link href="/settings/users" className="button">
					Cancel
				</Link>
			</div>
		</form>
	);
}
