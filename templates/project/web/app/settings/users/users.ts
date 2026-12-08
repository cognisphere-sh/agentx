// The users as Settings shows them: Better Auth's table, with the groups each is in and the apps granted to them alone.
import { isAdmin } from "../../../lib/access.ts";
import { db, inList, listsBy } from "../../../lib/db.ts";

/** A user in Settings. */
export type UserRow = { id: string; name: string; email: string; isAdmin: boolean; active: boolean; groups: string[]; apps: string[] };

// banned is INTEGER 0 or 1 on SQLite, as Better Auth makes it there, and boolean on Postgres: both read alike as a condition.
type Row = { id: string; name: string; email: string; role: string | null; banned: number | boolean | null };

// The users of `where`, each with their groups and apps, read by two more queries.
async function users(where: string, params: string[]): Promise<UserRow[]> {
	const rows = await db.all<Row>(`SELECT id, name, email, role, banned FROM web_user ${where}`, params);
	const ids = rows.map((row) => row.id);
	const of = `WHERE user_id IN ${inList(ids)}`;
	const groups = listsBy(await db.all<{ user_id: string; group_id: string }>(`SELECT user_id, group_id FROM web_group_member ${of}`, ids), "user_id", "group_id");
	const apps = listsBy(await db.all<{ user_id: string; app: string }>(`SELECT user_id, app FROM web_user_app ${of}`, ids), "user_id", "app");
	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		email: row.email,
		isAdmin: isAdmin(row.role),
		active: !row.banned,
		groups: groups.get(row.id) ?? [],
		apps: apps.get(row.id) ?? [],
	}));
}

/** Every user, by name. */
export function listUsers(): Promise<UserRow[]> {
	return users("ORDER BY lower(name)", []);
}

/** The user of this id, if there is one. */
export async function findUser(id: string): Promise<UserRow | undefined> {
	return (await users("WHERE id = ?", [id]))[0];
}

/** Each user's name by their id, for a page that shows only the names. */
export async function userNames(): Promise<Map<string, string>> {
	const rows = await db.all<{ id: string; name: string }>("SELECT id, name FROM web_user");
	return new Map(rows.map((row) => [row.id, row.name]));
}
