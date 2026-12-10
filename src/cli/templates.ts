// The harness's templates (templates/project, templates/agent): copies one into a new directory, and brings a project's or an agent's files up to them.
// An upgrade adds what a template has and the file lacks, and never changes or removes what is there, so it can run any number of times.

import { copyFileSync, cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { ProjectConfig } from "../coordinator-runtime/project/project-config.js";
import { configVariables, isObject } from "../coordinator-runtime/project/config-values.js";

/** The harness's package root: dist/cli/templates.js -> two levels up. */
export const harnessRoot = fileURLToPath(new URL("../..", import.meta.url));

/** The version of this harness, from its package.json. */
export const harnessVersion = (): string => JSON.parse(readFileSync(join(harnessRoot, "package.json"), "utf8")).version;

/** Writes `value` to the JSON file `file`, indented with tabs, as the templates are. */
export const writeJson = (file: string, value: unknown) => writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`);

/** The template files that are copied with a dot before their name: npm drops `.gitignore` files from published packages, and may drop `.env` files. */
const dotted = ["gitignore", "env"];

/**
 * Copies `templates/<template>` to `target`, which must be missing or empty, naming each `env` and `gitignore` file `.env` and `.gitignore`. An `env` file
 * is also copied as `.env.example`, which git keeps, as `.env` is gitignored.
 */
export function copyTemplate(template: string, target: string): void {
	if (existsSync(target) && readdirSync(target).length > 0) throw new Error(`${target} already exists and is not empty`);
	cpSync(join(harnessRoot, "templates", template), target, { recursive: true });
	for (const file of readdirSync(target, { recursive: true, encoding: "utf8" })) {
		if (!dotted.includes(basename(file))) continue;
		if (basename(file) === "env") copyFileSync(join(target, file), join(target, dirname(file), ".env.example"));
		renameSync(join(target, file), join(target, dirname(file), `.${basename(file)}`));
	}
}

/** The project's two env files in `agentX`: `.env`, this machine's values, gitignored, and `.env.example`, the same lines with no values, checked in. */
export const envFiles = (agentX: string) => [join(agentX, ".env"), join(agentX, ".env.example")];

/** What an upgrade changed: the file, and what it added or changed in it. */
export type Change = [file: string, change: string];

/** The text of `templates/<path>` of this agentx, such as `agent/.pi/settings.json`. */
export const templateText = (path: string) => readFileSync(join(harnessRoot, "templates", path), "utf8");

/** The changes that add each of `names` to `file`. */
export const added = (file: string, names: string[]): Change[] => names.map((name) => [file, `added ${name}`]);

/** Prints each change as `<file>: <change>`, the file relative to `cwd`, or that there was nothing to add. */
export function printChanges(cwd: string, changes: Change[]): void {
	if (changes.length === 0) console.log("Nothing to add: the files are up to date.");
	for (const [file, change] of changes) console.log(`${relative(cwd, file)}: ${change}`);
}

/** Adds to `target` each key of `template` it lacks, also inside objects both have, and returns the dotted paths it added. A value already there, a list too, stays. */
export function addMissingKeys(target: object, template: object, prefix = ""): string[] {
	const into = target as Record<string, unknown>;
	const paths: string[] = [];
	for (const [key, value] of Object.entries(template)) {
		if (!Object.hasOwn(into, key)) {
			into[key] = value;
			paths.push(prefix + key);
		} else if (isObject(into[key]) && isObject(value)) paths.push(...addMissingKeys(into[key], value, `${prefix}${key}.`));
	}
	return paths;
}

// The variables an env file sets, or names in a comment as the templates do: `NAME=value` or `# NAME=value`.
const variables = (text: string) => new Set([...text.matchAll(/^#?\s*([A-Za-z_][A-Za-z0-9_]*)=/gm)].map((match) => match[1]));

/**
 * Appends to the env file `file` each paragraph of the env template `template` that names a variable the file does not, with the comments that explain it,
 * and creates the file from the template when it is missing. Returns the variables it added.
 */
export function addMissingEnv(file: string, template: string): string[] {
	if (!existsSync(file)) {
		writeFileSync(file, template);
		return [...variables(template)];
	}
	const text = readFileSync(file, "utf8");
	const present = variables(text);
	const missing = template.split(/\n\s*\n/).filter((paragraph) => [...variables(paragraph)].some((name) => !present.has(name)));
	if (missing.length > 0) writeFileSync(file, `${text}${text.endsWith("\n") ? "" : "\n"}${missing.map((paragraph) => `\n${paragraph.trim()}\n`).join("")}`);
	return [...variables(missing.join("\n"))].filter((name) => !present.has(name));
}

/**
 * Appends to the env file `file` a commented-out line for each variable that agentx.json, `config`, names as "$NAME" and the file does not, after a
 * comment that says where agentx.json names it, so the file has a place for every value. Returns the variables it added.
 */
export const addConfigVariables = (file: string, config: ProjectConfig): string[] =>
	addMissingEnv(file, configVariables(config).map(({ name, at }) => `# The value of ${at} in agentx.json.\n# ${name}=\n`).join("\n"));

/** Creates `file` from `templates/<path>` when it is missing, and leaves it as it is otherwise. Returns the change it made. */
export function addMissingFile(file: string, path: string): Change[] {
	if (existsSync(file)) return [];
	writeFileSync(file, templateText(path));
	return [[file, "created"]];
}

/** Appends to `file` each line of `template` it lacks, such as a .gitignore pattern, creating it when it is missing. Returns the lines it added. */
export function addMissingLines(file: string, template: string): string[] {
	const text = existsSync(file) ? readFileSync(file, "utf8") : "";
	const present = new Set(text.split("\n").map((line) => line.trim()));
	const missing = template.split("\n").filter((line) => line.trim() !== "" && !present.has(line.trim()));
	if (missing.length > 0) writeFileSync(file, `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${missing.join("\n")}\n`);
	return missing;
}
