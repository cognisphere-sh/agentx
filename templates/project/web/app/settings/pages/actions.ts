"use server";
// Settings' change to a page: turning it off or on. A server action is a public endpoint, so it checks for an admin itself.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "../../../lib/access.ts";
import { setPageActive } from "../../../lib/pages.ts";

/** Deactivates or activates the page of the form's pageId. The agent that made it may activate it again. */
export async function setActive(form: FormData): Promise<void> {
	await requireAdmin();
	await setPageActive(String(form.get("pageId")), form.get("active") === "true");
	revalidatePath("/settings/pages");
}
