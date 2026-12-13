"use client";
// The signed-in person's menu: their name and email, and signing out.
import { useState } from "react";
import { Icon, icons } from "./icon.tsx";

/** Ends the session and goes to the sign-in page. */
export async function signOut() {
	await fetch("/api/auth/sign-out", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
	window.location.assign("/login");
}

/** Up to two initials of a name, for an avatar. */
export function initialsOf(name: string): string {
	return name
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((word) => word.charAt(0).toUpperCase())
		.join("");
}

/** A button with the person's initials that opens their menu. */
export function AccountMenu({ name, email }: { name: string; email: string }) {
	const [pending, setPending] = useState(false);
	const initials = initialsOf(name);

	return (
		<>
			<button type="button" className="avatar-button" popoverTarget="account-menu" aria-label={`Account: ${name}`}>
				<span className="avatar" aria-hidden="true">
					{initials || "?"}
				</span>
			</button>
			<div id="account-menu" className="menu" popover="auto">
				<div className="menu-who">
					<b>{name}</b>
					<span>{email}</span>
				</div>
				<button
					type="button"
					className="menu-item"
					onClick={() => {
						setPending(true);
						void signOut();
					}}
					disabled={pending}
				>
					<Icon d={icons.logout} size={18} />
					{pending ? "Signing out…" : "Sign out"}
				</button>
			</div>
		</>
	);
}
