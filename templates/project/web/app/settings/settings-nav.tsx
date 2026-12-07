"use client";
// Settings' sections, with the open one marked.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, icons } from "../../components/icon.tsx";

const sections = [
	{ href: "/settings/users", name: "Users", icon: icons.users },
	{ href: "/settings/groups", name: "Groups", icon: icons.groups },
	{ href: "/settings/pages", name: "Pages", icon: icons.pages },
];

/** The list of sections: a column beside the page, a row above it on a phone. */
export function SettingsNav() {
	const pathname = usePathname();
	return (
		<nav className="section-nav" aria-label="Settings">
			{sections.map((section) => (
				<Link
					key={section.href}
					href={section.href}
					aria-current={pathname.startsWith(section.href) ? "page" : undefined}
				>
					<Icon d={section.icon} size={18} />
					{section.name}
				</Link>
			))}
		</nav>
	);
}
