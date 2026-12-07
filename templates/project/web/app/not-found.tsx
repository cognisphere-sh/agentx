// Every 404 of the app, with Next's 404 status: a path it does not have, and an agent's page that is not there or is turned off,
// alike. It reads neither the viewer nor the page, so it says nothing of either.
import type { Metadata } from "next";
import Link from "next/link";
import { Brand } from "../components/brand.tsx";
import { Notice } from "../components/notice.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";

/** The tab's title. */
export const metadata: Metadata = { title: "Page not found" };

/** A notice under the app's header. */
export default function NotFound() {
	return (
		<div className="page">
			<header className="topbar">
				<Link href="/" aria-label="All apps" title="All apps">
					<Brand />
				</Link>
				<div className="topbar-actions">
					<ThemeToggle />
				</div>
			</header>
			<Notice title="This page could not be found" text="Its link may be wrong, or the page may have been taken down." />
		</div>
	);
}
