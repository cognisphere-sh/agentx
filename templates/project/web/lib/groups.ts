// Groups, as Settings keeps them: a name, members and the apps it opens. A user opens an app one of their groups is granted.
import { apps } from "../app.config.ts";
import { db, transaction } from "./db.ts";
import { groupIdFor } from "./group-id.ts";

/** A group with its members' ids and its apps' ids. */
export type Group = { id: string; name: string; members: string[]; apps: string[] };

/** A refusal Settings shows to the admin, such as a name in use. */
export class GroupError extends Error {}

type Row = { id: string; name: string; members: string; apps: string };

// One query: each group's members and apps come as JSON arrays.
const select =
	"SELECT id, name, (SELECT json_group_array(user_id) FROM web_group_member WHERE group_id = g.id) AS members, (SELECT json_group_array(app) FROM web_group_app WHERE group_id = g.id) AS apps FROM web_group g";

function toGroup(row: Row): Group {
	return { id: row.id, name: row.name, members: JSON.parse(row.members) as string[], apps: JSON.parse(row.apps) as string[] };
}

/** Every group, by name. */
export function listGroups(): Group[] {
	return (db.prepare(`${select} ORDER BY name COLLATE NOCASE`).all() as Row[]).map(toGroup);
}

/** The group of this id, if there is one. */
export function findGroup(id: string): Group | undefined {
	const row = db.prepare(`${select} WHERE id = ?`).get(id) as Row | undefined;
	return row && toGroup(row);
}

/** Each group's name by its id, in name order, for a page that shows only the names. */
export function groupNames(): Map<string, string> {
	const rows = db.prepare("SELECT id, name FROM web_group ORDER BY name COLLATE NOCASE").all() as { id: string; name: string }[];
	return new Map(rows.map((row) => [row.id, row.name]));
}

// Members and apps are replaced whole. A user id that is not a user's is skipped, as is an app the config does not list or
// keeps for admins.
function setMembersAndApps(id: string, members: string[], appIds: string[]): void {
	db.prepare("DELETE FROM web_group_member WHERE group_id = ?").run(id);
	db.prepare("DELETE FROM web_group_app WHERE group_id = ?").run(id);
	const member = db.prepare("INSERT OR IGNORE INTO web_group_member (group_id, user_id) SELECT ?, id FROM web_user WHERE id = ?");
	for (const userId of members) member.run(id, userId);
	const app = db.prepare("INSERT OR IGNORE INTO web_group_app (group_id, app) VALUES (?, ?)");
	for (const appId of appIds) if (apps.some((a) => a.id === appId && !a.adminOnly)) app.run(id, appId);
}

function checkName(name: string, id?: string): void {
	if (!name) throw new GroupError("A group needs a name.");
	const taken = db.prepare("SELECT name FROM web_group WHERE name = ? COLLATE NOCASE AND id IS NOT ?").get(name, id ?? null) as { name: string } | undefined;
	if (taken) throw new GroupError(`There is a group named ${taken.name} already.`);
}

/** Makes a group, its id made from its name, and answers the id. */
export function createGroup(name: string, members: string[], appIds: string[]): string {
	checkName(name);
	const id = groupIdFor(name);
	if (!id) throw new GroupError("A group's name needs a letter from a to z or a digit, as its id is made from them.");
	const other = findGroup(id);
	if (other) throw new GroupError(`The group ${other.name} has the id ${id} already: pick another name.`);
	transaction(() => {
		db.prepare("INSERT INTO web_group (id, name, created_at) VALUES (?, ?, ?)").run(id, name, new Date().toISOString());
		setMembersAndApps(id, members, appIds);
	});
	return id;
}

/** Renames a group and replaces its members and apps. Its id stays. */
export function updateGroup(id: string, name: string, members: string[], appIds: string[]): void {
	if (!findGroup(id)) throw new GroupError("This group is gone.");
	checkName(name, id);
	transaction(() => {
		db.prepare("UPDATE web_group SET name = ? WHERE id = ?").run(name, id);
		setMembersAndApps(id, members, appIds);
	});
}

/** Deletes a group: its members lose the apps it opened, and the pages that named it no longer do. */
export function deleteGroup(id: string): void {
	db.prepare("DELETE FROM web_group WHERE id = ?").run(id);
}

/** The ids of the groups a user is in. */
export function userGroupIds(userId: string): string[] {
	const rows = db.prepare("SELECT group_id FROM web_group_member WHERE user_id = ?").all(userId) as { group_id: string }[];
	return rows.map((row) => row.group_id);
}

/** Puts a user in exactly these groups, skipping an id that is not a group's. */
export function setUserGroups(userId: string, groupIds: string[]): void {
	transaction(() => {
		db.prepare("DELETE FROM web_group_member WHERE user_id = ?").run(userId);
		const insert = db.prepare("INSERT OR IGNORE INTO web_group_member (group_id, user_id) SELECT id, ? FROM web_group WHERE id = ?");
		for (const groupId of groupIds) insert.run(userId, groupId);
	});
}

/** The ids of the apps a user's groups open. */
export function groupAppIds(userId: string): string[] {
	const rows = db
		.prepare("SELECT DISTINCT a.app FROM web_group_app a JOIN web_group_member m ON m.group_id = a.group_id WHERE m.user_id = ?")
		.all(userId) as { app: string }[];
	return rows.map((row) => row.app);
}
