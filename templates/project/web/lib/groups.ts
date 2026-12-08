// Groups, as Settings keeps them: a name, members and the apps it opens. A user opens an app one of their groups is granted, or
// one granted to them alone.
import { apps } from "../app.config.ts";
import { db, inList, listsBy, type Statement } from "./db.ts";
import { groupIdFor } from "./group-id.ts";

/** A group with its members' ids and its apps' ids. */
export type Group = { id: string; name: string; members: string[]; apps: string[] };

/** A refusal Settings shows to the admin, such as a name in use. */
export class GroupError extends Error {}

// The groups of `where`, each with its members and apps, read by two more queries.
async function groups(where: string, params: string[]): Promise<Group[]> {
	const rows = await db.all<{ id: string; name: string }>(`SELECT id, name FROM web_group ${where}`, params);
	const ids = rows.map((row) => row.id);
	const of = `WHERE group_id IN ${inList(ids)}`;
	const members = listsBy(await db.all<{ group_id: string; user_id: string }>(`SELECT group_id, user_id FROM web_group_member ${of}`, ids), "group_id", "user_id");
	const granted = listsBy(await db.all<{ group_id: string; app: string }>(`SELECT group_id, app FROM web_group_app ${of}`, ids), "group_id", "app");
	return rows.map((row) => ({ id: row.id, name: row.name, members: members.get(row.id) ?? [], apps: granted.get(row.id) ?? [] }));
}

/** Every group, by name. */
export function listGroups(): Promise<Group[]> {
	return groups("ORDER BY lower(name)", []);
}

/** The group of this id, if there is one. */
export async function findGroup(id: string): Promise<Group | undefined> {
	return (await groups("WHERE id = ?", [id]))[0];
}

/** Each group's name by its id, in name order, for a page that shows only the names. */
export async function groupNames(): Promise<Map<string, string>> {
	const rows = await db.all<{ id: string; name: string }>("SELECT id, name FROM web_group ORDER BY lower(name)");
	return new Map(rows.map((row) => [row.id, row.name]));
}

// Members and apps are replaced whole. A user id that is not a user's is skipped, as is an app the config does not list or
// keeps for admins.
function setMembersAndApps(id: string, members: string[], appIds: string[]): Statement[] {
	return [
		["DELETE FROM web_group_member WHERE group_id = ?", [id]],
		["DELETE FROM web_group_app WHERE group_id = ?", [id]],
		...members.map((userId): Statement => ["INSERT INTO web_group_member (group_id, user_id) SELECT ?, id FROM web_user WHERE id = ? ON CONFLICT DO NOTHING", [id, userId]]),
		...appIds
			.filter((appId) => apps.some((a) => a.id === appId && !a.adminOnly))
			.map((appId): Statement => ["INSERT INTO web_group_app (group_id, app) VALUES (?, ?) ON CONFLICT DO NOTHING", [id, appId]]),
	];
}

async function checkName(name: string, id?: string): Promise<void> {
	if (!name) throw new GroupError("A group needs a name.");
	const taken = await db.get<{ name: string }>("SELECT name FROM web_group WHERE lower(name) = lower(?) AND id IS DISTINCT FROM ?", [name, id ?? null]);
	if (taken) throw new GroupError(`There is a group named ${taken.name} already.`);
}

/** Makes a group, its id made from its name, and answers the id. */
export async function createGroup(name: string, members: string[], appIds: string[]): Promise<string> {
	await checkName(name);
	const id = groupIdFor(name);
	if (!id) throw new GroupError("A group's name needs a letter from a to z or a digit, as its id is made from them.");
	const other = await findGroup(id);
	if (other) throw new GroupError(`The group ${other.name} has the id ${id} already: pick another name.`);
	await db.transaction([["INSERT INTO web_group (id, name, created_at) VALUES (?, ?, ?)", [id, name, new Date().toISOString()]], ...setMembersAndApps(id, members, appIds)]);
	return id;
}

/** Renames a group and replaces its members and apps. Its id stays. */
export async function updateGroup(id: string, name: string, members: string[], appIds: string[]): Promise<void> {
	if (!(await findGroup(id))) throw new GroupError("This group is gone.");
	await checkName(name, id);
	await db.transaction([["UPDATE web_group SET name = ? WHERE id = ?", [name, id]], ...setMembersAndApps(id, members, appIds)]);
}

/** Deletes a group: its members lose the apps it opened, and the pages that named it no longer do. */
export async function deleteGroup(id: string): Promise<void> {
	await db.run("DELETE FROM web_group WHERE id = ?", [id]);
}

/** The ids of the groups a user is in. */
export async function userGroupIds(userId: string): Promise<string[]> {
	const rows = await db.all<{ group_id: string }>("SELECT group_id FROM web_group_member WHERE user_id = ?", [userId]);
	return rows.map((row) => row.group_id);
}

/** Puts a user in exactly these groups and gives them exactly these apps of their own, skipping what is not a group or an app to give. */
export async function setUserGroupsAndApps(userId: string, groupIds: string[], appIds: string[]): Promise<void> {
	await db.transaction([
		["DELETE FROM web_group_member WHERE user_id = ?", [userId]],
		["DELETE FROM web_user_app WHERE user_id = ?", [userId]],
		...groupIds.map((groupId): Statement => ["INSERT INTO web_group_member (group_id, user_id) SELECT id, ? FROM web_group WHERE id = ? ON CONFLICT DO NOTHING", [userId, groupId]]),
		...appIds
			.filter((appId) => apps.some((a) => a.id === appId && !a.adminOnly))
			.map((appId): Statement => ["INSERT INTO web_user_app (user_id, app) VALUES (?, ?) ON CONFLICT DO NOTHING", [userId, appId]]),
	]);
}

/** The ids of the apps granted to a user, alone or through their groups. */
export async function grantedAppIds(userId: string): Promise<string[]> {
	const rows = await db.all<{ app: string }>(
		"SELECT a.app FROM web_group_app a JOIN web_group_member m ON m.group_id = a.group_id WHERE m.user_id = ? UNION SELECT app FROM web_user_app WHERE user_id = ?",
		[userId, userId],
	);
	return rows.map((row) => row.app);
}
