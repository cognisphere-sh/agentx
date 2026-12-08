// Settings > Groups > a group: its name, members and apps, and deleting it.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireAdmin } from "../../../../lib/access.ts";
import { findGroup } from "../../../../lib/groups.ts";
import { updateGroup } from "../actions.ts";
import { appChoices, userChoices } from "../choices.ts";
import { DeleteGroup } from "../delete-group.tsx";
import { GroupForm } from "../group-form.tsx";

/** The tab's title. */
export const metadata: Metadata = { title: "Edit group" };

/** The forms for one group. */
export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
	await requireAdmin();
	const group = await findGroup((await params).id);
	if (!group) notFound();
	return (
		<>
			<div className="page-head">
				<div>
					<h1 className="title-lg">{group.name}</h1>
					<p className="caption">{group.id}</p>
				</div>
			</div>
			<div className="stack narrow">
				<GroupForm action={updateGroup} values={group} users={await userChoices()} apps={appChoices()} />
				<DeleteGroup groupId={group.id} name={group.name} />
			</div>
		</>
	);
}
