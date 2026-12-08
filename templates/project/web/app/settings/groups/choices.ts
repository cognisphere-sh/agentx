// What the Settings forms offer to tick: every user, every group, and the apps a group or a user can open.
import { apps } from "../../../app.config.ts";
import type { Choice } from "../../../components/form.tsx";
import { groupNames } from "../../../lib/groups.ts";
import { listUsers } from "../users/users.ts";

/** Every user, with their email beside their name. */
export async function userChoices(): Promise<Choice[]> {
	return (await listUsers()).map((user) => ({ id: user.id, name: user.name, detail: user.email }));
}

/** Every group, by name. */
export async function groupChoices(): Promise<Choice[]> {
	return [...(await groupNames())].map(([id, name]) => ({ id, name }));
}

/** The apps of app.config.ts but those only admins open, for a group or a user. */
export function appChoices(): Choice[] {
	return apps.filter((app) => !app.adminOnly).map(({ id, name }) => ({ id, name }));
}
