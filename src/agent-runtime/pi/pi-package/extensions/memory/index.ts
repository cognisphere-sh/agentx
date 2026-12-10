// The memory extension, loaded by Pi into every agent: the agent searches the episodes of all its threads and reads them back.
// - The index, storage/memory/index.db (episode-index.ts), takes what the session's own file holds past what was indexed of it when each run
//   settles, so an episode is in it once it ends. Each thread's session indexes its own file only.
// - `episode_search` finds episodes by keyword, in every thread or one. Only episodes that ended are in the index.
// - `episode_read` gives back an episode, and those before and after it in its thread, folded and compacted ones too.
// - `thread_describe` writes the session's own thread's entry into its session, which the index copies into the thread list (thread-list.ts) when the run
//   settles; `thread_search` finds threads by their names and entries.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { dayDateTime } from "../../../../utils/time.js";
import { plural } from "../episodes/episodes.js";
import { EpisodeIndex, type StoredEpisode } from "./episode-index.js";
import { checkedEntry, entryType, findThreads, type ListedThread, maxEntry } from "./thread-list.js";

// The most `episode_read` returns at once, about 8K tokens.
const pageChars = 32_000;

const answer = (text: string) => ({ content: [{ type: "text" as const, text }], details: undefined });

/** Gives each Pi session the agent's episode index and its tools. */
export default function (pi: ExtensionAPI) {
	let index: EpisodeIndex | undefined;
	const opened = (ctx: ExtensionContext) => (index ??= new EpisodeIndex(ctx.cwd));

	const listed = ({ thread, entry, updatedAt, lastActive }: ListedThread) =>
		[
			`## \`${thread}\``,
			lastActive === undefined ? "No episode has ended yet." : `Last active ${dayDateTime(lastActive)}.`,
			entry === undefined ? "No entry." : `Entry, of ${dayDateTime(updatedAt ?? 0)}:\n\n> ${entry.replace(/\n/g, "\n> ")}`,
		].join("\n\n");

	const heading = (episode: StoredEpisode) => `## Episode ${episode.id}\n\nThread \`${episode.thread}\`, from ${dayDateTime(episode.startedAt)} to ${dayDateTime(episode.endedAt)}.`;

	// Within the handler, which Pi awaits: a worker session may end once its run has settled. A throw, such as from an index that another process keeps
	// locked, is logged by the agent's process and leaves the episode to the thread's next run, which indexes from the same point.
	pi.on("agent_settled", (_event, ctx) => {
		const file = ctx.sessionManager.getSessionFile();
		if (file) opened(ctx).updateSession(file, ctx.sessionManager.getEntries());
	});

	pi.on("session_shutdown", () => {
		index?.close();
		index = undefined;
	});

	pi.registerTool({
		name: "episode_search",
		label: "Search episodes",
		description:
			"Searches the episodes of all your threads, your past work, by keywords: the messages, your text, your tool calls and their results. Each hit gives an episode's id, its thread, when it ran and the lines around the match. `episode_read` gives one back.",
		parameters: {
			type: "object",
			properties: {
				query: { type: "string", description: "Words to find, each in any of its forms (fix, fixed, fixing). Episodes with more of them, and with rarer ones, come first." },
				thread: { type: "string", description: "Only this thread's episodes." },
			},
			required: ["query"],
		},
		async execute(_id, params, _signal, _update, ctx) {
			const { query, thread } = params as { query: string; thread?: string };
			const hits = opened(ctx).search(query, thread);
			if (hits.length === 0) return answer("No episode found.");
			const found = hits.map((hit) => `${heading(hit)}\n\n> ${hit.snippet.replace(/\n/g, "\n> ")}`);
			return answer([`${plural(hits.length, "episode")} found, best first.`, ...found].join("\n\n"));
		},
	});

	pi.registerTool({
		name: "episode_read",
		label: "Read episodes back",
		description:
			"Gives back an episode of any of your threads as Markdown, also when it was folded or summarized: its messages, your text, your tool calls and their results. Images are named, not shown: open their files with `read`.",
		parameters: {
			type: "object",
			properties: {
				episode: { type: "string", description: "The episode's id, as its end message, a fold or `episode_search` give it." },
				// At least 0: SQLite takes a negative LIMIT as none.
				before: { type: "number", minimum: 0, description: "How many episodes of its thread before it to add; none when left out." },
				after: { type: "number", minimum: 0, description: "How many episodes of its thread after it to add; none when left out." },
				page: { type: "number", description: "Which page of a long answer, from 1." },
			},
			required: ["episode"],
		},
		async execute(_id, params, _signal, _update, ctx) {
			const { episode, before = 0, after = 0, page = 1 } = params as { episode: string; before?: number; after?: number; page?: number };
			const episodes = opened(ctx).read(episode, Math.trunc(before), Math.trunc(after));
			const text = episodes.map((found) => `${heading(found)}\n\n${found.text}`).join("\n\n");
			const pages = Math.max(1, Math.ceil(text.length / pageChars));
			if (!Number.isInteger(page) || page < 1 || page > pages) throw new Error(`There is no page ${page}: the answer has ${plural(pages, "page")}.`);
			const part = text.slice((page - 1) * pageChars, page * pageChars);
			if (pages === 1) return answer(part);
			return answer(`${part}\n\n[Page ${page} of ${pages}${page < pages ? `. Call episode_read with page ${page + 1} for more.` : ", the last."}]`);
		},
	});

	pi.registerTool({
		name: "thread_describe",
		label: "Describe this thread",
		description: `Sets this thread's entry in your thread list, in place of the one it had: what the thread is for and what it works on now, in a few lines, at most ${maxEntry} characters. Write it when the thread starts and when what it does changes.`,
		parameters: {
			type: "object",
			properties: { entry: { type: "string", description: "What this thread is for, such as a person, a project or a task, and what it works on now." } },
			required: ["entry"],
		},
		async execute(_id, params) {
			pi.appendEntry(entryType, { entry: checkedEntry((params as { entry: string }).entry) });
			return answer("This thread's entry is set. Your thread list has it once this run ends.");
		},
	});

	pi.registerTool({
		name: "thread_search",
		label: "Search threads",
		description:
			"Finds your threads by words in their names and entries, such as before you start a thread or send a thread an event, to see which one does that work. Without words, lists them. The most recently active come first, at most 20, each with its entry and when it was last active.",
		parameters: {
			type: "object",
			properties: { query: { type: "string", description: "Words to find in a thread's name or entry; threads with more of them come first. Leave it out to list them all." } },
		},
		async execute(_id, params, _signal, _update, ctx) {
			const threads = findThreads(opened(ctx).db, (params as { query?: string }).query);
			if (threads.length === 0) return answer("No thread found.");
			return answer([`${plural(threads.length, "thread")} found.`, ...threads.map(listed)].join("\n\n"));
		},
	});
}
