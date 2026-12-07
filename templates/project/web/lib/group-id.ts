// A group's id, made from its name: the server makes it, and the form shows it before the group is made.

/** The id a group of this name gets: lowercase letters, digits and dashes, such as "sales-team" for "Sales team". Empty when the name has none. */
export function groupIdFor(name: string): string {
	return name
		// Accents come off their letters, so "Équipe" is "equipe".
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48)
		.replace(/-+$/, "");
}
