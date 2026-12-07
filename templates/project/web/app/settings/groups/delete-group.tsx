"use client";
// Deleting a group, after the admin confirms it.
import { useState } from "react";
import { deleteGroup } from "./actions.ts";

/** A button that asks first, then deletes the group of this id. */
export function DeleteGroup({ groupId, name }: { groupId: string; name: string }) {
	const [asking, setAsking] = useState(false);
	return (
		<form className="form card" action={deleteGroup}>
			<h2 className="title">Delete</h2>
			<p className="caption">
				{asking
					? `Delete ${name}? Its members lose the apps it opens, and a private page that names only this group is seen by admins only.`
					: "Its members stay; they lose the apps it opens."}
			</p>
			<input type="hidden" name="groupId" value={groupId} />
			<div className="actions">
				{asking ? (
					<>
						<button type="submit" className="button danger">
							Delete {name}
						</button>
						<button type="button" className="button" onClick={() => setAsking(false)}>
							Keep it
						</button>
					</>
				) : (
					<button type="button" className="button danger" onClick={() => setAsking(true)}>
						Delete group
					</button>
				)}
			</div>
		</form>
	);
}
