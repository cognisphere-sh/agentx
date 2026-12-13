// The skills extension, loaded by Pi into every agent: each skill as a section of the system prompt, with its version, in place of Pi's one list
// without versions, so a change to one skill sends its section alone. Read again on every run. Skills from ~/.agents/skills are not the agent's, and are left out,
// as is a skill whose `threads` names other threads.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { type ExtensionAPI, loadSkillsFromDir, parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { threadOf } from "../memory/thread-list.js";
import { forThread } from "../system-prompt/threads.js";

const homeSkills = join(homedir(), ".agents", "skills") + sep;
// A skill's name as the Agent Skills specification has it, which also makes a valid section name after `agentx-skill-`.
const nameRule = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface Settings {
	skills?: string[];
}

/** A skill as its section shows it. */
interface Skill {
	name: string;
	description: string;
	version: string;
	filePath: string;
}

// The skill a SKILL.md defines now for `thread`, or why it cannot be one. Undefined when the file is gone, is hidden from the model, or is for other threads.
function readSkill(filePath: string, thread: string | undefined): Skill | string | undefined {
	let frontmatter: Record<string, unknown>;
	try {
		({ frontmatter } = parseFrontmatter(readFileSync(filePath, "utf8")));
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : `its frontmatter cannot be read: ${(error as Error).message}`;
	}
	if (frontmatter["disable-model-invocation"] === true) return undefined;
	// Before the name, so a skill for other threads takes no name in this one, and only its threads see what else is wrong with it.
	try {
		if (!forThread(frontmatter.threads, thread)) return undefined;
	} catch (error) {
		return (error as Error).message;
	}
	const name = typeof frontmatter.name === "string" ? frontmatter.name : basename(dirname(filePath));
	const description = typeof frontmatter.description === "string" ? frontmatter.description.trim() : "";
	if (!nameRule.test(name)) return `its name "${name}" is not lowercase letters and digits joined by single hyphens`;
	if (description === "") return "it has no description";
	const metadata = frontmatter.metadata as { version?: unknown } | undefined;
	const version = metadata?.version === undefined ? "none" : String(metadata.version);
	return { name, description, version, filePath };
}

function intro(broken: string[]): string {
	const lines = [
		"# Skills",
		"",
		"Each `agentx-skill-<name>` section is one of your skills: how to do one kind of task, with its version, when to use it, and its file.",
		"When a task matches a skill's description, read its file with `read` before you start, and resolve relative paths in it against the skill's folder.",
		"Read it once: when your context holds that version of it, from your read or from a fold's summary, use that, and read it again only for what the summary left out.",
		"When a skill's version changes, read it again; its `CHANGELOG.md`, next to it, says what changed.",
	];
	if (broken.length > 0) lines.push("", "These skills are left out:", "", ...broken.map((line) => `- ${line}`));
	return lines.join("\n");
}

export default function (pi: ExtensionAPI) {
	pi.on("before_agent_start", (event, ctx) => {
		const options = event.systemPromptOptions;
		// Pi's skills, then any new one in the skill folders of the agent's settings, such as .pi/knowledge/skills/, which resolve from .pi/ like Pi's own paths.
		// Those Pi could not load are read too, to say why.
		const paths = (options.skills ?? []).map((skill) => skill.filePath);
		options.skills = [];
		for (const folder of ((pi.getSettings() as Settings).skills ?? []).map((path) => resolve(options.cwd, ".pi", path))) {
			const scan = loadSkillsFromDir({ dir: folder, source: "agentx" });
			paths.push(...scan.skills.map((skill) => skill.filePath), ...scan.diagnostics.flatMap((diagnostic) => (diagnostic.path?.endsWith("SKILL.md") ? [diagnostic.path] : [])));
		}
		// The first of two skills with one name wins, in Pi's order: agentx's and the packages' first, then the agent's folders.
		const skills = new Map<string, Skill>();
		const broken: string[] = [];
		const session = ctx.sessionManager.getSessionFile();
		const thread = session ? threadOf(session) : undefined;
		for (const filePath of new Set(paths)) {
			if (filePath.startsWith(homeSkills)) continue;
			const skill = readSkill(filePath, thread);
			if (typeof skill === "string") broken.push(`${filePath}: ${skill}`);
			else if (skill && skills.has(skill.name)) broken.push(`${filePath}: the name "${skill.name}" is taken by ${skills.get(skill.name)?.filePath}`);
			else if (skill) skills.set(skill.name, skill);
		}
		options.sections["agentx-skills"] = intro(broken);
		for (const skill of [...skills.values()].sort((a, b) => a.name.localeCompare(b.name))) {
			options.sections[`agentx-skill-${skill.name}`] = [`name: ${skill.name}`, `version: ${skill.version}`, `description: ${skill.description}`, `file: ${skill.filePath}`].join("\n");
		}
	});
}
