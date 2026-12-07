// The shell around an agent's page: the app's header, with the page's title, and what is below it.
import Link from "next/link";
import type { ReactNode } from "react";
import { AccountMenu } from "../../../components/account-menu.tsx";
import { Brand } from "../../../components/brand.tsx";
import { ThemeToggle } from "../../../components/theme-toggle.tsx";
import { currentUser, signInUrl } from "../../../lib/access.ts";

/** The header: the brand, to the launcher for a person signed in; the title; the theme; their menu, or a link to sign in to the page of pageId. */
export async function Shell({ title, pageId, children }: { title: string; pageId?: string; children: ReactNode }) {
	const user = await currentUser();
	return (
		<div className="page">
			<header className="topbar">
				<div className="topbar-start">
					{user ? (
						<Link href="/" aria-label="All apps" title="All apps">
							<Brand />
						</Link>
					) : (
						<Brand />
					)}
					<span className="shell-title">{title}</span>
				</div>
				<div className="topbar-actions">
					<ThemeToggle />
					{user ? (
						<AccountMenu name={user.name} email={user.email} />
					) : (
						pageId && (
							<Link href={signInUrl(`/pages/${pageId}`)} className="button">
								Sign in
							</Link>
						)
					)}
				</div>
			</header>
			{children}
		</div>
	);
}
