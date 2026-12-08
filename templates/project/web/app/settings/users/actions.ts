"use server";
// Settings' changes to users. A server action is a public endpoint, so each checks for an admin itself before it changes anything.
import { APIError } from "better-auth/api";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireAdmin } from "../../../lib/access.ts";
import { auth } from "../../../lib/auth.ts";
import { type FormState, list, text } from "../../../lib/form.ts";
import { setUserGroupsAndApps } from "../../../lib/groups.ts";
import { minPasswordLength } from "../../../lib/password.ts";

function password(form: FormData): string {
	const value = form.get("password");
	return typeof value === "string" ? value : "";
}

// Better Auth's refusals, such as an email in use, are for the person; anything else is a bug and goes to the error page.
function refusal(error: unknown): FormState {
	if (error instanceof APIError) return { error: error.message };
	throw error;
}

/** Adds a user, in the groups ticked and with the apps ticked. */
export async function createUser(_: FormState, form: FormData): Promise<FormState> {
	await requireAdmin();
	const name = text(form, "name");
	const email = text(form, "email");
	const admin = form.get("admin") === "on";
	if (!name || !email) return { error: "A name and an email are needed." };
	// Better Auth checks the length when a password is set, not when a user is created.
	if (password(form).length < minPasswordLength) return { error: `The password needs ${minPasswordLength} characters or more.` };
	try {
		const { user } = await auth.api.createUser({
			body: { name, email, password: password(form), role: admin ? "admin" : "user" },
			headers: await headers(),
		});
		await setUserGroupsAndApps(user.id, list(form, "groups"), list(form, "apps"));
	} catch (error) {
		return refusal(error);
	}
	revalidatePath("/settings", "layout");
	redirect("/settings/users");
}

/** Changes a user's name, email, role, groups and apps. An admin keeps their own admin role. */
export async function updateUser(_: FormState, form: FormData): Promise<FormState> {
	const me = await requireAdmin();
	const userId = text(form, "userId");
	const name = text(form, "name");
	const email = text(form, "email");
	const admin = form.get("admin") === "on";
	if (!name || !email) return { error: "A name and an email are needed." };
	if (userId === me.id && !admin) return { error: "You cannot remove your own admin role." };
	try {
		await auth.api.adminUpdateUser({
			body: { userId, data: { name, email, role: admin ? "admin" : "user" } },
			headers: await headers(),
		});
		await setUserGroupsAndApps(userId, list(form, "groups"), list(form, "apps"));
	} catch (error) {
		return refusal(error);
	}
	revalidatePath("/settings", "layout");
	redirect("/settings/users");
}

/** Gives a user a new password. Their sessions stay signed in. */
export async function setPassword(_: FormState, form: FormData): Promise<FormState> {
	await requireAdmin();
	try {
		await auth.api.setUserPassword({ body: { userId: text(form, "userId"), newPassword: password(form) }, headers: await headers() });
	} catch (error) {
		return refusal(error);
	}
	return { done: "The new password is set." };
}

/** Deactivates a user, which signs them out and keeps them out, or reactivates them. An admin cannot deactivate themselves. */
export async function setActive(_: FormState, form: FormData): Promise<FormState> {
	const me = await requireAdmin();
	const userId = text(form, "userId");
	const active = form.get("active") === "true";
	if (userId === me.id) return { error: "You cannot deactivate yourself." };
	try {
		if (active) await auth.api.unbanUser({ body: { userId }, headers: await headers() });
		else await auth.api.banUser({ body: { userId, banReason: "Deactivated in Settings" }, headers: await headers() });
	} catch (error) {
		return refusal(error);
	}
	revalidatePath("/settings", "layout");
	return { done: active ? "Reactivated: they can sign in again." : "Deactivated: they are signed out and cannot sign in." };
}
