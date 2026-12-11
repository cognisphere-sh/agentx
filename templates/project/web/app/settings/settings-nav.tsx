"use client";
// Settings' sections, with the open one marked: a sidebar beside the page, a bar at the bottom on phones (components/side-nav.tsx).
import { icons } from "../../components/icon.tsx";
import { SideNav, type SideNavItem } from "../../components/side-nav.tsx";

const sections: SideNavItem[] = [
	{ href: "/settings/users", label: "Users", sub: "Who can sign in", icon: icons.users },
	{ href: "/settings/groups", label: "Groups", sub: "Members and their apps", icon: icons.groups },
	{ href: "/settings/pages", label: "Pages", sub: "The agents' pages", icon: icons.pages },
	{ href: "/settings/models", label: "Models", sub: "Logins and models", icon: icons.models },
];

/** The list of sections; the signed-in user; the sidebar collapsed as the server read it. */
export function SettingsNav({ user, collapsed }: { user: { name: string; email: string }; collapsed: boolean }) {
	return <SideNav label="Settings" items={sections} user={user} collapsed={collapsed} />;
}
