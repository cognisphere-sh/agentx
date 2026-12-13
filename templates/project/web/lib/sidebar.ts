// Whether a person collapsed the sidebar, from the cookie components/side-nav.tsx keeps, so the server paints the first frame in it.
import { cookies } from "next/headers";

/** True when the sidebar was collapsed to its icons; it starts open. */
export async function sidebarCollapsed(): Promise<boolean> {
	return (await cookies()).get("sidebar")?.value === "collapsed";
}
