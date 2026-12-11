// The Settings app's frame: its own header, back to all apps, and the sidebar: its sections, the theme and the account. Admins only.
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, icons } from "../../components/icon.tsx";
import { SideNav, type SideNavItem } from "../../components/side-nav.tsx";
import { requireAdmin } from "../../lib/access.ts";
import { sidebarCollapsed } from "../../lib/sidebar.ts";

const sections: SideNavItem[] = [
	{ href: "/settings/users", label: "Users", sub: "Who can sign in", icon: icons.users },
	{ href: "/settings/groups", label: "Groups", sub: "Members and their apps", icon: icons.groups },
	{ href: "/settings/pages", label: "Pages", sub: "The agents' pages", icon: icons.pages },
	{ href: "/settings/models", label: "Models", sub: "Logins and models", icon: icons.models },
];

/** The tab's title for Settings' pages. */
export const metadata: Metadata = { title: { default: "Settings", template: "%s · Settings" } };

/** The header, and the sidebar (the sections, the theme and the account) around Settings' pages. Each page checks the admin too, as a layout does not run on every navigation. */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
	const user = await requireAdmin();
	return (
		<div className="page">
			<header className="topbar">
				<div className="topbar-start">
					<Link href="/" className="icon-button" aria-label="All apps" title="All apps">
						<Icon d={icons.back} />
					</Link>
					<span className="topbar-title">Settings</span>
				</div>
			</header>
			<div className="app-body">
				<SideNav label="Settings" items={sections} user={{ name: user.name, email: user.email }} collapsed={await sidebarCollapsed()} />
				<main>{children}</main>
			</div>
		</div>
	);
}
