// The system prompt extension, loaded by Pi into every agent from this folder's source, not from dist/.
// Sets the prompt as Pi's sections, so a changed file sends that section alone: preamble.md, core/*.md, the agents to send to, the agent's
// notes for this thread, this thread's entry in its thread list, then the values its developer set.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, getDocsPath, getExamplesPath, parseFrontmatter, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { readAgentConfig } from "../../../../utils/agent-config.js";
import { oneLine } from "../event-queue/render.js";
import { latestEntry, threadOf } from "../memory/thread-list.js";
import { forThread } from "./threads.js";

const preamble = fileURLToPath(new URL("preamble.md", import.meta.url));
const core = fileURLToPath(new URL("core", import.meta.url));

// A folder's Markdown files, each after its section's name, `<prefix>-<file name>`, in the order of their names with numbers as numbers; an index such as `1-` is not in the name.
// Pi throws on a name that is not lowercase letters, digits, `-` and `_`, which would stop every run, so anything else in a file name becomes `-`.
function files(dir: string, prefix: string): [string, string][] {
	return readdirSync(dir)
		.filter((file) => file.endsWith(".md"))
		.sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
		.map((file) => [`${prefix}-${file.slice(0, -3).replace(/^\d+-/, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`, file]);
}

// The text of the note in `file` for `thread`, without its frontmatter: none when its `threads` names other threads, or when it has `threads` and the thread
// is not known. Throws, with why, on a note that cannot be read or whose frontmatter or `threads` is wrong.
function note(file: string, thread: string | undefined): string {
	// Trimmed first, as Pi takes frontmatter only at the very start of the text.
	const { frontmatter, body } = parseFrontmatter(readFileSync(file, "utf8").trim());
	// Pi gives back whatever YAML the lines are, such as the text under a `---` rule at the note's start, which would be lost unseen.
	if (typeof frontmatter !== "object" || Array.isArray(frontmatter)) throw new Error("The lines between the `---` at its start are read as frontmatter, and are not `name: value` lines.");
	return forThread(frontmatter.threads, thread) ? body : "";
}

// The agents the agent may send events to, each with what it does, from its agent.json; nothing when there is none.
function fellowAgents(agent: string): string {
	const agents = readAgentConfig(agent).canSendTo;
	if (agents.length === 0) return "";
	const lines = agents.map(({ name, description }) => (description === "" ? `- \`${name}\`` : `- \`${name}\`: ${description}`));
	return ["# Agents you can send events to", "", "The harness delivers your events to these agents of the project, and to no other (see \"Sending events\"):", "", ...lines].join("\n");
}

// The values the developer set in the agent's promptVars, which its notes may name, each on one line; nothing when there are none.
function vars(agent: string): string {
	const lines = Object.entries(readAgentConfig(agent).promptVars).map(([name, value]) => `- \`${oneLine(name)}\`: ${oneLine(String(value))}`);
	if (lines.length === 0) return "";
	return ["# Values", "", "Values your developer set, which your notes may name:", "", ...lines].join("\n");
}

// The latest entry of `thread`, among the session's `entries`, which the thread writes itself (thread-list.ts), or that it has none, so it writes one.
function thisThread(thread: string | undefined, entries: SessionEntry[]): string {
	if (thread === undefined) return "";
	const entry = latestEntry(entries)?.entry;
	if (entry === undefined) return `# This thread\n\nThis thread, \`${oneLine(thread)}\`, has no entry in your thread list yet: write one with \`thread_describe\` (see \`agentx-core-threads\`).`;
	return `# This thread\n\nYour entry for this thread, \`${oneLine(thread)}\`, in your thread list:\n\n> ${entry.replace(/\n/g, "\n> ")}`;
}

export default function (pi: ExtensionAPI) {
	// Read on every run, so an edit applies from the next one. Pi gives each run fresh options, so a file that is gone leaves no section behind.
	pi.on("before_agent_start", (event, ctx) => {
		const options = event.systemPromptOptions;
		// Two files with one name, such as `1-goals.md` and `2-goals.md`, share a section, in their order, rather than one hiding the other. Pi leaves out an empty one.
		const add = (name: string, text: string) => {
			options.sections[name] = options.sections[name] ? `${options.sections[name]}\n\n${text}` : text;
		};
		// The harness's own text first: Pi keeps what a handler set before it threw, so nothing below can cost a run the harness's rules.
		// Pi's docs and examples where this Pi has them, which no fixed path in a skill can give for every install.
		options.customPrompt = readFileSync(preamble, "utf8").trim().replace("{piDocs}", getDocsPath()).replace("{piExamples}", getExamplesPath());
		for (const [name, file] of files(core, "agentx-core")) add(name, readFileSync(join(core, file), "utf8").trim());
		// The agent directory is Pi's cwd.
		add("agentx-core-agents", fellowAgents(options.cwd));
		const notes = join(options.cwd, ".pi", "knowledge", "system_prompt");
		const session = ctx.sessionManager.getSessionFile();
		const thread = session ? threadOf(session) : undefined;
		// Tells the model which notes are missing and why, so it can fix them or tell a person.
		let notesFiles: [string, string][] = [];
		try {
			if (existsSync(notes)) notesFiles = files(notes, "agentx-knowledge");
		} catch (error) {
			options.sections["agentx-knowledge-unreadable"] = `Your notes in ${notes} cannot be read, so they are missing from this prompt: ${(error as Error).message}`;
		}
		// A note with a problem is left out alone, in every thread: the others stay.
		const leftOut: string[] = [];
		for (const [name, file] of notesFiles) {
			try {
				const text = note(join(notes, file), thread);
				// A note that is not this thread's adds nothing, so no blank lines in a section it shares.
				if (text) add(name, text);
			} catch (error) {
				leftOut.push(`- ${oneLine(`\`${file}\`: ${(error as Error).message}`).trim()}`);
			}
		}
		if (leftOut.length > 0) add("agentx-knowledge-unreadable", [`These notes in ${notes} cannot be used, so they are missing from the prompt of every thread (the \`knowledge\` skill says how a note's frontmatter is written):`, "", ...leftOut].join("\n"));
		add("agentx-thread", thisThread(thread, ctx.sessionManager.getEntries()));
		// Holds the place of the services section, which the services extension fills after this one, so that the values are last.
		options.sections["agentx-services"] ??= "";
		// After the notes, which may name them.
		add("agentx-vars", vars(options.cwd));
	});
}
