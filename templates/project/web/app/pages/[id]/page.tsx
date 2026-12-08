// /pages/<id>: a page an agent made, read from the database at each request, in the app's shell. A public page is for anyone
// with the link; a private one for admins, the users it names and the members of the groups it names.
import type { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";
import { Icon, icons } from "../../../components/icon.tsx";
import { PageFrame } from "../../../components/page-frame.tsx";
import { signInUrl } from "../../../lib/access.ts";
import { pageDocument } from "../../../lib/page-document.ts";
import { type Page, pageAccess } from "../../../lib/pages.ts";
import { pickedTheme } from "../../../lib/theme.ts";
import { Shell } from "./shell.tsx";

type Props = { params: Promise<{ id: string }> };

// The page, when the viewer may see it. One that is missing is not found, here again after proxy.ts. Someone signed out goes
// to sign in; a user who may not see it, to forbidden.tsx with a 403.
async function visiblePage(params: Props["params"]): Promise<Page> {
	const { id } = await params;
	const access = await pageAccess(id);
	if (access.verdict === "ok") return access.page;
	if (access.verdict === "sign in") redirect(signInUrl(`/pages/${id}`));
	if (access.verdict === "forbidden") forbidden();
	notFound();
}

/** The tab's title: the page's. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
	const page = await visiblePage(params);
	return { title: page.title, robots: page.public ? undefined : { index: false } };
}

/** The shell, with the page's frame. */
export default async function AgentPage({ params }: Props) {
	const page = await visiblePage(params);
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
