// The launcher: a tile for each app the signed-in person may open.
import Link from "next/link";
import { AccountMenu } from "../components/account-menu.tsx";
import { Brand } from "../components/brand.tsx";
import { Icon } from "../components/icon.tsx";
import { ThemeToggle } from "../components/theme-toggle.tsx";
import { requireUser, userApps } from "../lib/access.ts";

/** The header, a greeting and the apps. */
export default async function Launcher() {
	const user = await requireUser();
	const list = await userApps(user);
	return (
		<div className="page">
			<header className="topbar">
				<Brand />
				<div className="topbar-actions">
					<ThemeToggle />
					<AccountMenu name={user.name} email={user.email} />
				</div>
			</header>
			<main className="launcher">
				<h1 className="title-xl">Hello, {user.name.split(/\s+/)[0]}</h1>
				{list.length > 0 ? (
					<>
						<p className="caption">Pick an app to open.</p>
						<nav aria-label="Apps">
							<ul className="tiles">
								{list.map((app) => (
									<li key={app.id}>
										<Link href={app.href} className="tile">
											<span className="tile-icon">
												<Icon d={app.icon} size={32} />
											</span>
											<span className="tile-name">{app.name}</span>
										</Link>
									</li>
								))}
							</ul>
						</nav>
					</>
				) : (
					<div className="empty">
						<p className="empty-title">No apps yet</p>
						<p className="caption">Ask an admin to give you the apps you need.</p>
					</div>
				)}
			</main>
		</div>
	);
}
