// Settings > Users > New user.
import type { Metadata } from "next";
import { requireAdmin } from "../../../../lib/access.ts";
import { appChoices, groupChoices } from "../../groups/choices.ts";
import { createUser } from "../actions.ts";
import { UserForm } from "../user-form.tsx";

/** The tab's title. */
export const metadata: Metadata = { title: "New user" };

/** The form for a new user, with the groups to put them in and the apps to give them. */
export default async function NewUserPage() {
	await requireAdmin();
	return (
		<>
			<div className="page-head">
				<h1 className="title-lg">New user</h1>
			</div>
			<div className="stack narrow">
				<UserForm action={createUser} values={{ name: "", email: "", isAdmin: false, groups: [], apps: [] }} groups={await groupChoices()} apps={appChoices()} />
			</div>
		</>
	);
}
