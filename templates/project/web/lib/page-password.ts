// A public page's password: the check of what a person types, and the cookie that keeps the page open in their browser after.
import { createHmac, timingSafeEqual } from "node:crypto";
import { authSecret } from "./auth.ts";

/** The name of the cookie that opens the page of this id. */
export const passwordCookie = (id: string) => `page-${id}`;

/** How long a page stays open in a browser that remembers it: 30 days. */
export const rememberSeconds = 30 * 24 * 60 * 60;

/** What a person typed, as the pages service keeps a password: lower case, its words joined by a dash, so "Kabeto Mirasu" is kabeto-mirasu. */
export const typed = (text: string) => text.toLowerCase().split(/[^a-z]+/).filter(Boolean).join("-");

/** The cookie's value for the page and its password. Signed with the app's secret, so only the form makes one; a new password ends the old's. */
export function passwordToken(id: string, password: string): string {
	return createHmac("sha256", authSecret).update(`${id}\n${password}`).digest("base64url");
}

/** Whether `token` is the cookie's value for the page and its password. */
export function opens(token: string | undefined, id: string, password: string): boolean {
	const want = Buffer.from(passwordToken(id, password));
	const got = Buffer.from(token ?? "");
	return got.length === want.length && timingSafeEqual(got, want);
}
