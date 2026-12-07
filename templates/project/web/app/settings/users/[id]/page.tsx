// Settings > Users > a user: their details and groups, a new password, and deactivating them.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireAdmin } from "../../../../lib/access.ts";
import { groupChoices } from "../../groups/choices.ts";
import { ActiveForm } from "../active-form.tsx";
import { updateUser } from "../actions.ts";
import { PasswordForm } from "../password-form.tsx";
import { UserForm } from "../user-form.tsx";
import { findUser } from "../users.ts";

/** The tab's title. */
export const metadata: Metadata = { title: "Edit user" };

/** The forms for one user. An admin cannot deactivate themselves, so their own page has no such form. */
export default async function UserPage({ params }: { params: Promise<{ id: string }> }) {
	const me = await requireAdmin();
	const user = findUser((await params).id);
	if (!user) notFound();
	const self = user.id === me.id;
	return (
		<>
			<div className="page-head">
				<div>
					<h1 className="title-lg">{user.name}</h1>
					<p className="caption">
						{user.email}
						{!user.active && " · Deactivated"}
					</p>
				</div>
			</div>
			<div className="stack narrow">
				<UserForm action={updateUser} values={user} groups={groupChoices()} self={self} />
				<PasswordForm userId={user.id} />
				{!self && <ActiveForm userId={user.id} active={user.active} />}
			</div>
		</>
	);
}
