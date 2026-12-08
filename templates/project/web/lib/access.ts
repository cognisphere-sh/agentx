// Who is signed in and which apps they may open, granted to them or to their groups. Every page, server action and route handler checks through here.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { type App, apps } from "../app.config.ts";
import { auth } from "./auth.ts";
import { grantedAppIds } from "./groups.ts";

/** The signed-in person. */
export type User = { id: string; name: string; email: string; isAdmin: boolean };

/** Whether a Better Auth role, which may list several separated by commas, includes admin. */
export function isAdmin(role: string | null | undefined): boolean {
	return (role ?? "").split(",").includes("admin");
}

/** The signed-in user, or null. Asked of the database once per request. */
export const currentUser = cache(async (): Promise<User | null> => {
	const session = await auth.api.getSession({ headers: await headers() });
	if (!session) return null;
	const { id, name, email, role } = session.user;
	return { id, name, email, isAdmin: isAdmin(role) };
});

/** The signed-in user; anyone else goes to the sign-in page. */
export async function requireUser(): Promise<User> {
	const user = await currentUser();
	if (!user) redirect("/login");
	return user;
}

/** The sign-in page, which goes on to path after. */
export function signInUrl(path: string): string {
	return `/login?next=${encodeURIComponent(path)}`;
}

/** The signed-in admin; a user who is not one goes to the launcher. */
export async function requireAdmin(): Promise<User> {
	const user = await requireUser();
	if (!user.isAdmin) redirect("/");
	return user;
}

/** The signed-in user, when they may open the app of this id; else they go to the launcher. */
export async function requireApp(appId: string): Promise<User> {
	const user = await requireUser();
	if (!(await userApps(user)).some((app) => app.id === appId)) redirect("/");
	return user;
}

/** The apps a user may open: all of them for an admin, else those granted to them or their groups, never an admin-only one. */
export async function userApps(user: User): Promise<App[]> {
	if (user.isAdmin) return apps;
	const granted = await grantedAppIds(user.id);
	return apps.filter((app) => !app.adminOnly && granted.includes(app.id));
}
