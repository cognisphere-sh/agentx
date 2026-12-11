"use client";
// An app's frame of navigation. On a wide screen, a sidebar beside the page: the sections at the top; the theme, the signed-in person,
// signing out and collapsing at the bottom. Collapsed, it shows only icons, and its state is kept in the cookie sidebar, which the server
// reads (lib/sidebar.ts) to render it as it was left. On a phone, a bar at the bottom of the screen: the sections and More, which opens
// the bottom part of the sidebar as a sheet above the bar.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { initialsOf, signOut } from "./account-menu.tsx";
import { Icon, icons } from "./icon.tsx";
import { useTheme } from "./theme-toggle.tsx";

/** A section: its link, its name, a line on what it holds (in the open sidebar only), its icon, and the paths it marks. */
export type SideNavItem = {
	href: string;
	label: string;
	sub?: string;
	icon: string;
	/** Marked only at href itself, not under it. */
	exact?: boolean;
	/** Other paths, and the pages under them, that mark this section. */
	also?: string[];
};

function under(path: string, href: string): boolean {
	return path === href || path.startsWith(`${href}/`);
}

function active(path: string, item: SideNavItem): boolean {
	if (item.exact) return path === item.href;
	return under(path, item.href) || (item.also ?? []).some((href) => under(path, href));
}

/** The sections, named label for screen readers, the open one marked; the signed-in user; collapsed as the server read it. */
export function SideNav({
	label,
	items,
	user,
	collapsed: initial,
}: {
	label: string;
	items: SideNavItem[];
	user: { name: string; email: string };
	collapsed: boolean;
}) {
	const path = usePathname();
	const [collapsed, setCollapsed] = useState(initial);
	const [theme, flipTheme] = useTheme();
	const [signingOut, setSigningOut] = useState(false);
	const toggle = collapsed ? "Expand sidebar" : "Collapse sidebar";
	const themeLabel = theme === "dark" ? "Light mode" : "Dark mode";
	// The title of each row when only its icon shows.
	const tip = (text: string) => (collapsed ? text : undefined);

	function flip() {
		const next = !collapsed;
		setCollapsed(next);
		// A year; a browser that blocks cookies still collapses it for this page.
		document.cookie = `sidebar=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
	}

	return (
		<nav className="side-nav" aria-label={label} data-collapsed={collapsed || undefined}>
			<div className="side-nav-list">
				{items.map((item) => (
					<Link
						key={item.href}
						href={item.href}
						className="side-nav-item"
						aria-current={active(path, item) ? "page" : undefined}
						title={tip(item.label)}
					>
						<span className="side-nav-icon">
							<Icon d={item.icon} size={18} />
						</span>
						<span className="side-nav-text">
							<span className="side-nav-label">{item.label}</span>
							{item.sub && <span className="side-nav-sub">{item.sub}</span>}
						</span>
					</Link>
				))}
				<button type="button" className="side-nav-item side-nav-more-button" popoverTarget="side-nav-more">
					<span className="side-nav-icon">
						<Icon d={icons.more} size={18} />
					</span>
					<span className="side-nav-text">
						<span className="side-nav-label">More</span>
					</span>
				</button>
			</div>
			{/* The sidebar's bottom part; on a phone, a popover the browser closes on Escape or a tap outside. */}
			<div id="side-nav-more" className="side-nav-more" popover="auto">
				<div className="side-nav-item side-nav-who" title={tip(`${user.name} · ${user.email}`)}>
					<span className="avatar" aria-hidden="true">
						{initialsOf(user.name) || "?"}
					</span>
					<span className="side-nav-text">
						<span className="side-nav-label">{user.name}</span>
						<span className="side-nav-sub">{user.email}</span>
					</span>
				</div>
				<button type="button" className="side-nav-item" onClick={flipTheme} disabled={theme === null} title={tip(themeLabel)}>
					<span className="side-nav-icon">
						<Icon d={theme === "dark" ? icons.sun : icons.moon} size={18} />
					</span>
					<span className="side-nav-text">
						<span className="side-nav-label">{themeLabel}</span>
					</span>
				</button>
				<button
					type="button"
					className="side-nav-item"
					onClick={() => {
						setSigningOut(true);
						void signOut();
					}}
					disabled={signingOut}
					title={tip("Sign out")}
				>
					<span className="side-nav-icon">
						<Icon d={icons.logout} size={18} />
					</span>
					<span className="side-nav-text">
						<span className="side-nav-label">{signingOut ? "Signing out…" : "Sign out"}</span>
					</span>
				</button>
				<button type="button" className="side-nav-item side-nav-toggle" onClick={flip} aria-expanded={!collapsed} aria-label={toggle} title={toggle}>
					<span className="side-nav-icon">
						<Icon d={icons.collapse} size={18} />
					</span>
					<span className="side-nav-text">
						<span className="side-nav-label">Collapse</span>
					</span>
				</button>
			</div>
		</nav>
	);
}
