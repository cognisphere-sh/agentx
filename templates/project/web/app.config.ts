// The brand, the apps and the public pages. The apps are the one list the launcher's tiles, Settings' groups and users, and requireApp read.

/** One app of the launcher. */
export type App = {
	/** Its id, kept in the groups and users that open it. Never change it once one has it. */
	id: string;
	name: string;
	/** Where its tile leads, such as /orders. */
	href: string;
	/** The path data of a 24 by 24 icon drawn with a 2px stroke, such as from lucide.dev. */
	icon: string;
	/** Only admins open it, and Settings offers it to no one. */
	adminOnly?: boolean;
};

/** The brand shown on the sign-in page, the launcher and the browser's tab. */
export const brand: { name: string; logo?: string } = {
	name: "App",
	// A file in public/, such as "/logo.svg". Without one, the first letter of the name stands in.
	logo: undefined,
};

/** The apps, in the launcher's order. */
export const apps: App[] = [
	{
		id: "settings",
		name: "Settings",
		href: "/settings",
		icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
		adminOnly: true,
	},
];

// An exact path, or a prefix ending in "/*" that matches whole segments: "/p/*" opens /p and /p/x, never /private.
// /login, /api/auth/* and /api/health are open whatever it says.
/** The pages anyone opens without signing in, such as ["/about", "/p/*"]. */
export const publicPaths: string[] = [];
