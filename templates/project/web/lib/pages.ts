// The pages agents make through agentx's pages service: read from web_page at each request, and who may see each.
import { cookies } from "next/headers";
import { cache } from "react";
import { type User, currentUser } from "./access.ts";
import { db, inList, listsBy } from "./db.ts";
import { userGroupIds } from "./groups.ts";
import { opens, passwordCookie } from "./page-password.ts";

/** A page as the web app shows it, without its HTML, which only its document reads (pageHtml). */
export type Page = {
	id: string;
	agent: string;
	title: string;
	template: string;
	public: boolean;
	/** The two words a public page asks for, or null for none. */
	password: string | null;
	active: boolean;
	/** The ids of the groups whose members see it when it is private. */
	groups: string[];
	/** The ids of the users who see it when it is private. */
	users: string[];
	/** The names of its agent's webhooks its script may call. */
	webhooks: string[];
	updatedAt: string;
};

type Row = { id: string; agent: string; title: string; template: string; public: number; password: string | null; active: number; updated_at: string };

// The pages of `where`, each with its groups, users and webhooks, read by three more queries.
async function pages(where: string, params: string[]): Promise<Page[]> {
	const rows = await db.all<Row>(`SELECT id, agent, title, template, public, password, active, updated_at FROM web_page LEFT JOIN web_page_password ON page_id = id ${where}`, params);
	const ids = rows.map((row) => row.id);
	const of = `WHERE page_id IN ${inList(ids)}`;
	const groups = listsBy(await db.all<{ page_id: string; group_id: string }>(`SELECT page_id, group_id FROM web_page_group ${of}`, ids), "page_id", "group_id");
	const users = listsBy(await db.all<{ page_id: string; user_id: string }>(`SELECT page_id, user_id FROM web_page_user ${of}`, ids), "page_id", "user_id");
	const webhooks = listsBy(await db.all<{ page_id: string; name: string }>(`SELECT page_id, name FROM web_page_webhook ${of}`, ids), "page_id", "name");
	return rows.map((row) => ({
		id: row.id,
		agent: row.agent,
		title: row.title,
		template: row.template,
		public: row.public === 1,
		password: row.password,
		active: row.active === 1,
		groups: groups.get(row.id) ?? [],
		users: users.get(row.id) ?? [],
		webhooks: webhooks.get(row.id) ?? [],
		updatedAt: row.updated_at,
	}));
}

// A page turned off is not found, as one that never was.
const isOn = "id = ? AND active = 1";

/** Whether there is a page of this id and it is on, read through the primary key alone: proxy.ts asks it at each request. */
export async function pageIsOn(id: string): Promise<boolean> {
	return (await db.get(`SELECT 1 FROM web_page WHERE ${isOn}`, [id])) !== undefined;
}

/** The agent's HTML of the page of this id; empty when there is no such page. */
export async function pageHtml(id: string): Promise<string> {
	return (await db.get<{ html: string }>("SELECT html FROM web_page WHERE id = ?", [id]))?.html ?? "";
}

/** Every page, the last changed first. */
export function listPages(): Promise<Page[]> {
	return pages("ORDER BY updated_at DESC", []);
}

// Anyone sees a public page; an admin, one of its users or a member of one of its groups a private one.
async function maySee(page: Page, user: User | null): Promise<boolean> {
	if (page.public) return true;
	if (!user) return false;
	if (user.isAdmin || page.users.includes(user.id)) return true;
	const mine = await userGroupIds(user.id);
	return page.groups.some((group) => mine.includes(group));
}

/** The password of the page of this id, when it is on, public and asks for one. */
export async function pagePassword(id: string): Promise<string | undefined> {
	const sql = `SELECT password FROM web_page_password JOIN web_page ON id = page_id WHERE ${isOn} AND public = 1`;
	return (await db.get<{ password: string }>(sql, [id]))?.password;
}

/** What a viewer gets of a page: the page, or why not; "password" when it asks for its password first. */
export type PageAccess = { verdict: "missing" | "sign in" | "forbidden" | "password" } | { verdict: "ok"; page: Page };

// A page that is not there, or is turned off, is missing whoever asks, so it is checked before the viewer.
/** Whether the viewer may see the page of this id, asked of the database once per request. */
export const pageAccess = cache(async (id: string): Promise<PageAccess> => {
	const [page] = await pages(`WHERE ${isOn}`, [id]);
	if (!page) return { verdict: "missing" };
	const user = await currentUser();
	if (!(await maySee(page, user))) return { verdict: user ? "forbidden" : "sign in" };
	// An admin sees every page; anyone else, a page with a password once this browser has its cookie.
	if (page.password && !user?.isAdmin && !opens((await cookies()).get(passwordCookie(id))?.value, id, page.password)) return { verdict: "password" };
	return { verdict: "ok", page };
});

/** Turns a page off, so its link and its calls answer 404 as for a page that never was, or on again. */
export async function setPageActive(id: string, active: boolean): Promise<void> {
	await db.run("UPDATE web_page SET active = ?, updated_at = ? WHERE id = ?", [active ? 1 : 0, new Date().toISOString(), id]);
}
