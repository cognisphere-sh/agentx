// Settings > Groups: each group, its members and the apps it opens.
import type { Metadata } from "next";
import Link from "next/link";
import { apps } from "../../../app.config.ts";
import { Icon, icons } from "../../../components/icon.tsx";
import { requireAdmin } from "../../../lib/access.ts";
import { listGroups } from "../../../lib/groups.ts";
import { userNames } from "../users/users.ts";

/** The tab's title. */
export const metadata: Metadata = { title: "Groups" };

/** The list: a table on a wide screen, cards on a narrow one. */
export default async function GroupsPage() {
	await requireAdmin();
	const groups = await listGroups();
	const users = await userNames();
	const appNames = new Map(apps.map((app) => [app.id, app.name]));
	return (
		<>
			<div className="page-head">
				<div>
					<h1 className="title-lg">
						Groups <span className="count">{groups.length}</span>
					</h1>
					<p className="caption">A user opens the apps of their groups and those given to them alone. Admins open every app.</p>
				</div>
				<Link href="/settings/groups/new" className="button primary">
					<Icon d={icons.plus} size={18} />
					New group
				</Link>
			</div>
			{groups.length === 0 ? (
				<div className="empty">
					<p className="empty-title">No groups yet</p>
					<p className="caption">Make a group, put people in it, and give it apps.</p>
				</div>
			) : (
				<div className="table-card">
					<table className="data-table">
						<caption className="sr-only">Groups</caption>
						<thead>
							<tr>
								<th scope="col">Name</th>
								<th scope="col">Members</th>
								<th scope="col">Apps</th>
							</tr>
						</thead>
						<tbody>
							{groups.map((group) => (
								<tr key={group.id}>
									<td>
										<Link href={`/settings/groups/${group.id}`} className="row-link">
											<b>{group.name}</b>
											<span>{group.id}</span>
										</Link>
									</td>
									<td data-label="Members" className="muted">
										{group.members.map((id) => users.get(id)).filter(Boolean).join(", ") || "None"}
									</td>
									<td data-label="Apps" className="muted">
										{group.apps.map((id) => appNames.get(id)).filter(Boolean).join(", ") || "None"}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</>
	);
}
