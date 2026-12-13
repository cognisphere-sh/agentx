// Which threads a note or a skill is for: `threads` in its frontmatter, a thread's name or a `*` pattern, or a list of them. The system prompt and skills extensions share it.

import { matchesGlob } from "node:path";
import { isThreadId } from "../../../../../contract/event-and-inbox.js";

/** Whether what has `threads` in its frontmatter is for `thread`: always without `threads`, never when the thread is not known. Throws, with why, on a wrong `threads`. */
export function forThread(threads: unknown, thread: string | undefined): boolean {
	if (threads === undefined) return true;
	const patterns = typeof threads === "string" ? [threads] : threads;
	// Checked before the thread, so a wrong `threads` is said in every thread. A pattern that no thread's name can match, such as `main, chat-*` for a list
	// without brackets, is said, not left unseen. With `*` the only character of a glob that a thread's name allows, `matchesGlob` matches it as written.
	if (!Array.isArray(patterns) || !patterns.every((pattern: unknown) => typeof pattern === "string" && isThreadId(pattern.replaceAll("*", "x")))) {
		throw new Error("`threads` must be a thread's name or a pattern, or a list of them, each in quotes and written as a thread's name, with `*` for any run of characters.");
	}
	return thread !== undefined && patterns.some((pattern: string) => matchesGlob(thread, pattern));
}
