// What a form's server action reads and answers, in a plain module so the actions and the client forms share it.

/** What a form shows after an action: an error, or what was done. */
export type FormState = { error?: string; done?: string };

/** A field's text, trimmed; empty when the field is missing. */
export function text(form: FormData, key: string): string {
	const value = form.get(key);
	return typeof value === "string" ? value.trim() : "";
}

/** Every value of a field that repeats, such as the boxes ticked. */
export function list(form: FormData, key: string): string[] {
	return form.getAll(key).map(String);
}
