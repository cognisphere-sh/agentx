// Settings > Groups > New group.
import type { Metadata } from "next";
import { requireAdmin } from "../../../../lib/access.ts";
import { createGroup } from "../actions.ts";
import { appChoices, userChoices } from "../choices.ts";
import { GroupForm } from "../group-form.tsx";

/** The tab's title. */
export const metadata: Metadata = { title: "New group" };

/** The form for a new group. */
export default async function NewGroupPage() {
	await requireAdmin();
	return (
		<>
			<div className="page-head">
				<h1 className="title-lg">New group</h1>
			</div>
			<div className="stack narrow">
				<GroupForm action={createGroup} values={{ name: "", members: [], apps: [] }} users={await userChoices()} apps={appChoices()} />
			</div>
		</>
	);
}
