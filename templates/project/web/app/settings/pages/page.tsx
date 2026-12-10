// Settings > Pages: every page the agents made, who sees it, the webhooks it calls, and turning one off or on.
import type { Metadata } from "next";
import { requireAdmin } from "../../../lib/access.ts";
import { groupNames } from "../../../lib/groups.ts";
import { type Page, listPages } from "../../../lib/pages.ts";
import { userNames } from "../users/users.ts";
import { setActive } from "./actions.ts";

/** The tab's title. */
export const metadata: Metadata = { title: "Pages" };

const when = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

// Who sees a page: anyone, with its password when it has one, or its groups and its people, each named as such, or admins alone.
function viewers(page: Page, groups: Map<string, string>, users: Map<string, string>): string {
	if (page.public) return page.password ? "Anyone with the link and its password" : "Anyone with the link";
	const parts: string[] = [];
	if (page.groups.length > 0) parts.push(`Groups: ${page.groups.map((id) => groups.get(id) ?? id).join(", ")}`);
	if (page.users.length > 0) parts.push(`People: ${page.users.map((id) => users.get(id) ?? id).join(", ")}`);
	return parts.join(" · ") || "Admins only";
}

/** The list: a table on a wide screen, cards on a narrow one. */
export default async function PagesPage() {
	await requireAdmin();
	const pages = await listPages();
	const groups = await groupNames();
	const users = await userNames();
	return (
		<>
			<div className="page-head">
				<div>
					<h1 className="title-lg">
						Pages <span className="count">{pages.length}</span>
					</h1>
					<p className="caption">
						The pages agents made. A page turned off is not found at its link until it is on again, from here or by the agent that made it.
					</p>
				</div>
			</div>
			{pages.length === 0 ? (
				<div className="empty">
					<p className="empty-title">No pages yet</p>
					<p className="caption">An agent that agentx.json lets make pages makes them with the pages service.</p>
				</div>
			) : (
				<div className="table-card">
					<table className="data-table">
						<caption className="sr-only">Pages</caption>
						<thead>
							<tr>
								<th scope="col">Title</th>
								<th scope="col">Agent</th>
								<th scope="col">Who sees it</th>
								<th scope="col">Webhooks</th>
								<th scope="col">Status</th>
								<th scope="col">Updated</th>
								<th scope="col">
									<span className="sr-only">Action</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{pages.map((page) => (
								<tr key={page.id}>
									<td>
										{page.active ? (
											<a href={`/pages/${page.id}`} target="_blank" rel="noreferrer" className="row-link">
												<b>{page.title}</b>
												<span>/pages/{page.id}</span>
											</a>
										) : (
											<div className="row-link off">
												<b>{page.title}</b>
												<span>/pages/{page.id}</span>
											</div>
										)}
									</td>
									<td data-label="Agent">{page.agent}</td>
									<td data-label="Sees it" className="muted">
										{viewers(page, groups, users)}
									</td>
									<td data-label="Webhooks" className="muted">
										{page.webhooks.length > 0 ? page.webhooks.join(", ") : "None"}
									</td>
									<td data-label="Status">
										<span className={page.active ? "pill ok" : "pill"}>{page.active ? "Active" : "Off"}</span>
									</td>
									<td data-label="Updated" className="muted">
										{when.format(new Date(page.updatedAt))}
									</td>
									<td className="cell-action">
										<form action={setActive}>
											<input type="hidden" name="pageId" value={page.id} />
											<input type="hidden" name="active" value={page.active ? "false" : "true"} />
											<button type="submit" className={page.active ? "button small danger" : "button small"}>
												{page.active ? "Deactivate" : "Activate"}
											</button>
										</form>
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
