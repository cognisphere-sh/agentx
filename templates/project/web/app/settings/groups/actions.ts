"use server";
// Settings' changes to groups. A server action is a public endpoint, so each checks for an admin itself before it changes anything.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "../../../lib/access.ts";
import { type FormState, list, text } from "../../../lib/form.ts";
import * as groups from "../../../lib/groups.ts";

// A GroupError, such as a name in use, is for the admin; anything else is a bug and goes to the error page.
async function save(run: () => Promise<unknown>): Promise<FormState | undefined> {
	try {
		await run();
	} catch (error) {
		if (error instanceof groups.GroupError) return { error: error.message };
		throw error;
	}
}

/** Makes a group with its members and apps. */
export async function createGroup(_: FormState, form: FormData): Promise<FormState> {
	await requireAdmin();
	const refused = await save(() => groups.createGroup(text(form, "name"), list(form, "members"), list(form, "apps")));
	if (refused) return refused;
	revalidatePath("/settings", "layout");
	redirect("/settings/groups");
}

/** Renames a group and replaces its members and apps. */
export async function updateGroup(_: FormState, form: FormData): Promise<FormState> {
	await requireAdmin();
	const refused = await save(() => groups.updateGroup(text(form, "groupId"), text(form, "name"), list(form, "members"), list(form, "apps")));
	if (refused) return refused;
	revalidatePath("/settings", "layout");
	redirect("/settings/groups");
}

/** Deletes a group. */
export async function deleteGroup(form: FormData): Promise<void> {
	await requireAdmin();
	await groups.deleteGroup(text(form, "groupId"));
	revalidatePath("/settings", "layout");
	redirect("/settings/groups");
}
