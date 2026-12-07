// Settings opens on its first section.
import { redirect } from "next/navigation";
import { requireAdmin } from "../../lib/access.ts";

/** Sends an admin to Users. */
export default async function SettingsPage() {
	await requireAdmin();
	redirect("/settings/users");
}
