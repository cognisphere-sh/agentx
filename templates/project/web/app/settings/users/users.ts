// The users as Settings shows them: Better Auth's table, with the groups each is in.
import { isAdmin } from "../../../lib/access.ts";
import { db } from "../../../lib/db.ts";

/** A user in Settings. */
export type UserRow = { id: string; name: string; email: string; isAdmin: boolean; active: boolean; groups: string[] };

type Row = { id: string; name: string; email: string; role: string | null; banned: number | null; groups: string };

// One query: each user's groups come as a JSON array.
const select =
	"SELECT id, name, email, role, banned, (SELECT json_group_array(group_id) FROM web_group_member WHERE user_id = u.id) AS groups FROM web_user u";

function toUser(row: Row): UserRow {
	return { id: row.id, name: row.name, email: row.email, isAdmin: isAdmin(row.role), active: !row.banned, groups: JSON.parse(row.groups) as string[] };
}

/** Every user, by name. */
export function listUsers(): UserRow[] {
	return (db.prepare(`${select} ORDER BY name COLLATE NOCASE`).all() as Row[]).map(toUser);
}

/** The user of this id, if there is one. */
export function findUser(id: string): UserRow | undefined {
	const row = db.prepare(`${select} WHERE id = ?`).get(id) as Row | undefined;
	return row && toUser(row);
}

/** Each user's name by their id, for a page that shows only the names. */
export function userNames(): Map<string, string> {
	const rows = db.prepare("SELECT id, name FROM web_user").all() as { id: string; name: string }[];
	return new Map(rows.map((row) => [row.id, row.name]));
}
