"use server";
// The action of a locked page's form: checks the password, and sets the cookie that opens the page in this browser.
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { type FormState, text } from "../../../lib/form.ts";
import { opens, passwordCookie, passwordToken, rememberSeconds, typed } from "../../../lib/page-password.ts";
import { pagePassword } from "../../../lib/pages.ts";
import { clientAddress, overLimit } from "../../../lib/rate-limit.ts";

// Per page and address: enough for a person's typos. Guessing needs far more: a password is one of about 118 billion.
const triesPerMinute = 5;

/** Takes { id, password, remember }: the page opens on the right password, for this session, or 30 days when remember is ticked. */
export async function unlockPage(_state: FormState, form: FormData): Promise<FormState> {
	const id = text(form, "id");
	const head = await headers();
	if (overLimit(`unlock ${id} ${clientAddress(head)}`, triesPerMinute, 60_000)) return { error: "Too many tries. Wait a minute, then try again." };
	const password = await pagePassword(id);
	const token = passwordToken(id, typed(text(form, "password")));
	if (password === undefined || !opens(token, id, password)) return { error: "That is not this page's password." };
	(await cookies()).set(passwordCookie(id), token, {
		httpOnly: true,
		sameSite: "lax",
		path: "/",
		secure: head.get("x-forwarded-proto") === "https",
		...(form.get("remember") ? { maxAge: rememberSeconds } : {}),
	});
	redirect(`/pages/${id}`);
}
