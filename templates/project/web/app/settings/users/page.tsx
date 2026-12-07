// Settings > Users: everyone who can sign in, their role, whether they are active and their groups.
import type { Metadata } from "next";
import Link from "next/link";
import { Icon, icons } from "../../../components/icon.tsx";
import { requireAdmin } from "../../../lib/access.ts";
import { groupNames } from "../../../lib/groups.ts";
import { listUsers } from "./users.ts";

/** The tab's title. */
export const metadata: Metadata = { title: "Users" };

/** The list: a table on a wide screen, cards on a narrow one. */
export default async function UsersPage() {
	await requireAdmin();
	const users = listUsers();
	const groups = groupNames();
	return (
		<>
			<div className="page-head">
				<div>
					<h1 className="title-lg">
						Users <span className="count">{users.length}</span>
					</h1>
					<p className="caption">Who can sign in, and the groups each person is in.</p>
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
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}
