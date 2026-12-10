// /pages/<id>: a page an agent made, read from the database at each request, in the app's shell. A public page is for anyone
// with the link, and with its password when it has one; a private one for admins, the users it names and the members of the groups it names.
import type { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { Icon, icons } from "../../../components/icon.tsx";
import { PageFrame } from "../../../components/page-frame.tsx";
import { signInUrl } from "../../../lib/access.ts";
import { pageDocument } from "../../../lib/page-document.ts";
import { type PageAccess, pageAccess } from "../../../lib/pages.ts";
import { pickedTheme } from "../../../lib/theme.ts";
import { Shell } from "./shell.tsx";
import { UnlockForm } from "./unlock-form.tsx";

type Props = { params: Promise<{ id: string }> };

// The page when the viewer may see it, or "password" when it asks for its password first. One that is missing is not found, here
// again after proxy.ts. Someone signed out goes to sign in; a user who may not see it, to forbidden.tsx with a 403.
async function visiblePage(id: string): Promise<PageAccess> {
	const access = await pageAccess(id);
	if (access.verdict === "ok" || access.verdict === "password") return access;
	if (access.verdict === "sign in") redirect(signInUrl(`/pages/${id}`));
	if (access.verdict === "forbidden") forbidden();
	notFound();
}

// A page that asks for its password shows nothing of itself until it is entered.
const locked = "Locked page";

/** The tab's title: the page's. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
	const access = await visiblePage((await params).id);
	if (!("page" in access)) return { title: locked, robots: { index: false } };
	return { title: access.page.title, robots: access.page.public ? undefined : { index: false } };
}

/** The shell, with the page's frame, or the form for its password. */
export default async function AgentPage({ params }: Props) {
	const { id } = await params;
	const access = await visiblePage(id);
	if (!("page" in access)) {
		return (
			<Shell title={locked}>
				<UnlockForm id={id} />
			</Shell>
		);
	}
	const { page } = access;
	return (
		<Shell title={page.title} pageId={page.id}>
			<p className="page-origin">
				<Icon d={icons.bot} size={16} />
				<span>
					Made by the agent <b>{page.agent}</b>, not part of the app.
				</span>
			</p>
			<PageFrame pageId={page.id} title={page.title} doc={await pageDocument(page, await pickedTheme())} />
		</Shell>
	);
}
