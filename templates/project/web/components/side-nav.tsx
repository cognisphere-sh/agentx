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

/** A section: its link, its name, a line on what it holds (in the open sidebar only), and its icon. It is marked at its link and below it. */
export type SideNavItem = { href: string; label: string; sub?: string; icon: string };

// A row's icon and its name, with a line below it when given.
function Row({ icon, label, sub }: { icon: string; label: string; sub?: string }) {
	return (
		<>
			<span className="side-nav-icon">
				<Icon d={icon} size={18} />
			</span>
			<span className="side-nav-text">
				<span className="side-nav-label">{label}</span>
				{sub && <span className="side-nav-sub">{sub}</span>}
			</span>
		</>
	);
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
						aria-current={path === item.href || path.startsWith(`${item.href}/`) ? "page" : undefined}
						title={tip(item.label)}
					>
						<Row icon={item.icon} label={item.label} sub={item.sub} />
					</Link>
				))}
				<button type="button" className="side-nav-item side-nav-more-button" popoverTarget="side-nav-more">
					<Row icon={icons.more} label="More" />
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
					<Row icon={theme === "dark" ? icons.sun : icons.moon} label={themeLabel} />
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
					<Row icon={icons.logout} label={signingOut ? "Signing out…" : "Sign out"} />
				</button>
				<button type="button" className="side-nav-item side-nav-toggle" onClick={flip} aria-expanded={!collapsed} aria-label={toggle} title={toggle}>
					<Row icon={icons.collapse} label="Collapse" />
				</button>
			</div>
		</nav>
	);
}
