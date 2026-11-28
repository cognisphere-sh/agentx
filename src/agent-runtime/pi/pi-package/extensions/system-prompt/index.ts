// The system prompt extension, loaded by Pi into every agent from this folder's source, not from dist/.
// Sets the system prompt as Pi's sections, so that when one file changes, Pi sends the model that section alone.
// preamble.md (next to this file) is Pi's preamble: it replaces Pi's default one, with its tool list, rules and docs.
// Then come agentx's sections, each in a tag of its own: core/*.md, the harness's rules, as agentx-core-<file>, and the agents this one
// may send events to as agentx-core-agents; then the *.md files of the folders the agent's settings list under agentx.systemPrompt, as
// agentx-knowledge-<file>: the template lists .pi/knowledge/system_prompt/, which its developer and the agent both write.
// Pi puts them after its own sections, such as the working directory, and after the skills extension's.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readAgentConfig } from "../../../../../contract/agent-config.js";

const preamble = fileURLToPath(new URL("preamble.md", import.meta.url));
const core = fileURLToPath(new URL("core", import.meta.url));

// agentx's own settings for an agent are under `agentx` in the agent's .pi/settings.json. Pi keeps keys it does not know and hands them to extensions.
interface Settings {
	agentx?: { systemPrompt?: string[] };
}

// A folder's Markdown files as sections, in filename order with numbers compared as numbers, so an index before the name, as in `1-tools.md`,
// orders them, and `9-` comes before `10-`. Each is named `<prefix>-<file name>`, without the index, so renumbering a file changes nothing that Pi sends.
// Pi throws on a name that is not lowercase letters, digits, `-` and `_`, which would stop every run, so anything else in a file name becomes `-`.
// A folder or file that cannot be read, such as a folder named `x.md`, is a section that says why. A throw would end this handler, and Pi would
// run on with its own default prompt, without the harness's rules.
function sections(dir: string, prefix: string): [string, string][] {
	let files: string[];
	try {
		files = readdirSync(dir).filter((file) => file.endsWith(".md"));
	} catch (error) {
		return [[`${prefix}-unreadable`, unreadable(dir, error)]];
	}
	return files
		.sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
		.map((file) => [`${prefix}-${file.slice(0, -3).replace(/^\d+-/, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`, read(join(dir, file))]);
}

// A prompt file's text, or why it cannot be read.
function read(file: string): string {
	try {
		return readFileSync(file, "utf8").trim();
	} catch (error) {
		return unreadable(file, error);
	}
}

// Tells the model which file is missing from its prompt, so it can fix its own or tell a person.
function unreadable(path: string, error: unknown): string {
	return `${path} cannot be read, so its text is missing: ${(error as Error).message}`;
}

// The agent's prompt folders: a developer may list one that does not exist yet.
function agentSections(dir: string, prefix: string): [string, string][] {
	return existsSync(dir) ? sections(dir, prefix) : [];
}

// The agents of the project the agent may send events to, each with what it does, as the coordinator wrote them into the agent's storage at its start;
// nothing when there is none, or no coordinator runs.
function fellowAgents(agent: string): string {
	let agents: { name: string; description: string }[];
	try {
		agents = readAgentConfig(agent).canSendTo;
	} catch {
		return "";
	}
	if (agents.length === 0) return "";
	const lines = agents.map(({ name, description }) => (description === "" ? `- \`${name}\`` : `- \`${name}\`: ${description}`));
	return ["# Agents you can send events to", "", "The harness delivers your events to these agents of the project, and to no other (see \"Sending events\"):", "", ...lines].join("\n");
}

export default function (pi: ExtensionAPI) {
	// Read on every run, so edits apply without /reload. Pi gives each run fresh options, so a file that is gone leaves no section behind.
	pi.on("before_agent_start", (event) => {
		const options = event.systemPromptOptions;
		// The agent directory is Pi's cwd. Its prompt folders are resolved from .pi/, like Pi's own resource paths.
		const agent = options.cwd;
		const knowledge = ((pi.getSettings() as Settings).agentx?.systemPrompt ?? []).flatMap((folder) => agentSections(resolve(agent, ".pi", folder), "agentx-knowledge"));
		options.customPrompt = readFileSync(preamble, "utf8").trim();
		for (const [name, text] of [...sections(core, "agentx-core"), ["agentx-core-agents", fellowAgents(agent)], ...knowledge]) {
			// Two files with one name, such as `1-goals.md` and `2-goals.md`, share a section, in their order, rather than one hiding the other. Pi leaves out an empty one.
			options.sections[name] = options.sections[name] ? `${options.sections[name]}\n\n${text}` : text;
		}
	});
}
