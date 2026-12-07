"use client";
// The form to make a group or change one: its name, from which a new group's id is made, its members and its apps.
import Link from "next/link";
import { useState } from "react";
import { type Choice, Choices, Status, useFormAction } from "../../../components/form.tsx";
import type { FormState } from "../../../lib/form.ts";
import { groupIdFor } from "../../../lib/group-id.ts";

/** The values the form starts with. */
export type GroupValues = { id?: string; name: string; members: string[]; apps: string[] };

/** Makes a group, or changes one when values has an id. */
export function GroupForm({
	action,
	values,
	users,
	apps,
}: {
	action: (state: FormState, form: FormData) => Promise<FormState>;
	values: GroupValues;
	users: Choice[];
	apps: Choice[];
}) {
	const [state, submit, pending] = useFormAction(action);
	const [name, setName] = useState(values.name);
	const id = values.id ?? groupIdFor(name);

	return (
		<form className="form card" onSubmit={submit}>
			{values.id && <input type="hidden" name="groupId" value={values.id} />}
			<div className="field">
				<label htmlFor="name">Name</label>
				<input id="name" name="name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" required aria-describedby="group-id" />
				<p className="hint" id="group-id">
					{values.id
						? `Its id is ${id}. Agents name the group by it, so it never changes.`
						: id
							? `Its id will be ${id}. Agents name the group by it, and it never changes.`
							: "Its id is made from the name's letters and digits."}
				</p>
			</div>
			<Choices legend="Members" name="members" choices={users} checked={values.members} empty="There are no users yet." />
			<Choices
				legend="Apps"
				name="apps"
				choices={apps}
				checked={values.apps}
				empty="There are no apps to give yet. A developer adds them in app.config.ts."
			/>
			<Status state={state} />
			<div className="actions">
				<button type="submit" className="button primary" disabled={pending}>
					{pending ? "Saving…" : values.id ? "Save" : "Make group"}
				</button>
				<Link href="/settings/groups" className="button">
					Cancel
				</Link>
			</div>
		</form>
	);
}
