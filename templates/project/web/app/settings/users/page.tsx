// Settings > Users: everyone who can sign in, their role, whether they are active, their groups and the apps given to them alone.
import type { Metadata } from "next";
import Link from "next/link";
import { apps } from "../../../app.config.ts";
import { Icon, icons } from "../../../components/icon.tsx";
import { requireAdmin } from "../../../lib/access.ts";
import { groupNames } from "../../../lib/groups.ts";
import { listUsers } from "./users.ts";

/** The tab's title. */
export const metadata: Metadata = { title: "Users" };

/** The list: a table on a wide screen, cards on a narrow one. */
export default async function UsersPage() {
	await requireAdmin();
	const users = await listUsers();
	const groups = await groupNames();
	const appNames = new Map(apps.map((app) => [app.id, app.name]));
	return (
		<>
			<div className="page-head">
				<div>
					<h1 className="title-lg">
						Users <span className="count">{users.length}</span>
					</h1>
					<p className="caption">Who can sign in, the groups each person is in, and the apps given to them alone.</p>
				</div>
				<Link href="/settings/users/new" className="button primary">
					<Icon d={icons.plus} size={18} />
					New user
				</Link>
			</div>
			<div className="table-card">
				<table className="data-table">
					<caption className="sr-only">Users</caption>
					<thead>
						<tr>
							<th scope="col">Name</th>
							<th scope="col">Role</th>
							<th scope="col">Status</th>
							<th scope="col">Groups</th>
							<th scope="col">Apps</th>
						</tr>
					</thead>
					<tbody>
						{users.map((user) => (
							<tr key={user.id}>
								<td>
									<Link href={`/settings/users/${user.id}`} className="row-link">
										<b>{user.name}</b>
										<span>{user.email}</span>
									</Link>
								</td>
								<td data-label="Role">
									<span className={user.isAdmin ? "pill accent" : "pill"}>{user.isAdmin ? "Admin" : "User"}</span>
								</td>
								<td data-label="Status">
									<span className={user.active ? "pill ok" : "pill danger"}>{user.active ? "Active" : "Deactivated"}</span>
								</td>
								<td data-label="Groups" className="muted">
									{user.groups.map((id) => groups.get(id)).filter(Boolean).join(", ") || "None"}
								</td>
								<td data-label="Apps" className="muted">
									{user.apps.map((id) => appNames.get(id)).filter(Boolean).join(", ") || "None"}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}
