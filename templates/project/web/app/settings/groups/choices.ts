// What the Settings forms offer to tick: every user, every group, and the apps a group can open.
import { apps } from "../../../app.config.ts";
import type { Choice } from "../../../components/form.tsx";
import { groupNames } from "../../../lib/groups.ts";
import { listUsers } from "../users/users.ts";

/** Every user, with their email beside their name. */
export function userChoices(): Choice[] {
	return listUsers().map((user) => ({ id: user.id, name: user.name, detail: user.email }));
}

/** Every group, by name. */
export function groupChoices(): Choice[] {
	return [...groupNames()].map(([id, name]) => ({ id, name }));
}

/** The apps of app.config.ts but those only admins open. */
export function appChoices(): Choice[] {
	return apps.filter((app) => !app.adminOnly).map(({ id, name }) => ({ id, name }));
}
