// The theme a person picked, from the cookie components/theme-toggle.tsx keeps, so the server paints the first frame in it.
import { cookies } from "next/headers";

/** Light or dark, as picked; undefined to follow the system, which app/theme.css does without a script. */
export async function pickedTheme(): Promise<"light" | "dark" | undefined> {
	const theme = (await cookies()).get("theme")?.value;
	return theme === "light" || theme === "dark" ? theme : undefined;
}
