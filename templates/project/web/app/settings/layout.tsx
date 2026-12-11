// The Settings app's frame: its own header, back to all apps, and the sidebar: its sections, the theme and the account. Admins only.
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, icons } from "../../components/icon.tsx";
import { requireAdmin } from "../../lib/access.ts";
import { sidebarCollapsed } from "../../lib/sidebar.ts";
import { SettingsNav } from "./settings-nav.tsx";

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
				<SettingsNav user={{ name: user.name, email: user.email }} collapsed={await sidebarCollapsed()} />
				<main>{children}</main>
			</div>
		</div>
	);
}
