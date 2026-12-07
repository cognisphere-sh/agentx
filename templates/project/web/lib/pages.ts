// The pages agents make through agentx's pages service: read from web_page at each request, and who may see each.
import { cache } from "react";
import { type User, currentUser } from "./access.ts";
import { db } from "./db.ts";
import { userGroupIds } from "./groups.ts";

/** A page as the web app shows it, without its HTML, which only its document reads (pageHtml). */
export type Page = {
	id: string;
	agent: string;
	title: string;
	template: string;
	public: boolean;
	active: boolean;
	/** The ids of the groups whose members see it when it is private. */
	groups: string[];
	/** The names of its agent's webhooks its script may call. */
	webhooks: string[];
	updatedAt: string;
};

type Row = { id: string; agent: string; title: string; template: string; public: number; active: number; groups: string; webhooks: string; updated_at: string };

// One query: a page's groups and webhooks come as JSON arrays.
const select =
	"SELECT id, agent, title, template, public, active, updated_at, (SELECT json_group_array(group_id) FROM web_page_group WHERE page_id = p.id) AS groups, (SELECT json_group_array(name) FROM web_page_webhook WHERE page_id = p.id) AS webhooks FROM web_page p";

function toPage(row: Row): Page {
	return {
		id: row.id,
		agent: row.agent,
		title: row.title,
		template: row.template,
		public: row.public === 1,
		active: row.active === 1,
		groups: JSON.parse(row.groups) as string[],
		webhooks: JSON.parse(row.webhooks) as string[],
		updatedAt: row.updated_at,
	};
}

// A page turned off is not found, as one that never was.
const isOn = "id = ? AND active = 1";

/** Whether there is a page of this id and it is on, read through the primary key alone: proxy.ts asks it at each request. */
export function pageIsOn(id: string): boolean {
	return db.prepare(`SELECT 1 FROM web_page WHERE ${isOn}`).get(id) !== undefined;
}

/** The agent's HTML of the page of this id; empty when there is no such page. */
export function pageHtml(id: string): string {
	return (db.prepare("SELECT html FROM web_page WHERE id = ?").get(id) as { html: string } | undefined)?.html ?? "";
}

/** Every page, the last changed first. */
export function listPages(): Page[] {
	return (db.prepare(`${select} ORDER BY updated_at DESC`).all() as Row[]).map(toPage);
}

// Anyone sees a public page; an admin or a member of one of its groups a private one.
function maySee(page: Page, user: User | null): boolean {
	if (page.public) return true;
	if (!user) return false;
	if (user.isAdmin) return true;
	const mine = userGroupIds(user.id);
	return page.groups.some((group) => mine.includes(group));
}

/** What a viewer gets of a page: the page, or why not. */
export type PageAccess = { verdict: "missing" | "sign in" | "forbidden" } | { verdict: "ok"; page: Page };

// A page that is not there, or is turned off, is missing whoever asks, so it is checked before the viewer.
/** Whether the viewer may see the page of this id, asked of the database once per request. */
export const pageAccess = cache(async (id: string): Promise<PageAccess> => {
	const row = db.prepare(`${select} WHERE ${isOn}`).get(id) as Row | undefined;
	if (!row) return { verdict: "missing" };
	const page = toPage(row);
	const user = await currentUser();
	if (maySee(page, user)) return { verdict: "ok", page };
	return { verdict: user ? "forbidden" : "sign in" };
});

/** Turns a page off, so its link and its calls answer 404 as for a page that never was, or on again. */
export function setPageActive(id: string, active: boolean): void {
	db.prepare("UPDATE web_page SET active = ?, updated_at = ? WHERE id = ?").run(active ? 1 : 0, new Date().toISOString(), id);
}
