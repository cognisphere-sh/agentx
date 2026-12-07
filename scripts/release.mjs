// `pnpm run release patch|minor|major`: the pull request that releases what CHANGELOG.md lists under Unreleased, as docs/develop.md says.

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const bump = process.argv[2];
if (!["patch", "minor", "major"].includes(bump)) fail("usage: pnpm run release patch|minor|major");
if (run("git", ["status", "--porcelain"]) !== "") fail("The checkout has changes: commit or stash them first.");
run("git", ["fetch", "--quiet", "origin", "main"]);
const packageJson = run("git", ["show", "origin/main:package.json"], false);
const changelog = run("git", ["show", "origin/main:CHANGELOG.md"], false);
const current = JSON.parse(packageJson).version;
if (!/^\d+\.\d+\.\d+$/.test(current)) fail(`package.json's version is ${current}: this raises only a version such as 1.2.3.`);
// Unreleased, between its heading and the latest version's.
const [head, rest = ""] = changelog.split("\n## Unreleased\n");
const end = rest.search(/^## /m);
const [unreleased, released] = end === -1 ? [rest, ""] : [rest.slice(0, end), rest.slice(end)];
// Its sections that have a line, and the sections it starts with again.
const notes = unreleased.split(/^(?=### )/m).filter((part) => /^- /m.test(part)).map((part) => part.trim()).join("\n\n");
if (notes === "") fail("Nothing to release: CHANGELOG.md lists nothing under ## Unreleased.");
const sections = ["Breaking Changes", "Added", "Changed", "Fixed"].map((section) => `### ${section}\n`).join("\n");
const [major, minor, patch] = current.split(".").map(Number);
const version = bump === "major" ? `${major + 1}.0.0` : bump === "minor" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
const raised = packageJson.replace(`"version": "${current}"`, `"version": "${version}"`);
if (raised === packageJson) fail(`package.json does not hold "version": "${current}" as this writes it.`);

const start = run("git", ["branch", "--show-current"]) || run("git", ["rev-parse", "HEAD"]);
const branch = `release/${version}`;
// From here, a failure says how to start again: the branch, here and on GitHub, and its pull request, are left as they are.
const startAgain = `To start again: gh pr close ${branch} --delete-branch (or git push origin --delete ${branch}, when it has no pull request), git switch ${start}, git branch -D ${branch}.`;
run("git", ["switch", "--quiet", "--create", branch, "origin/main"]);
writeFileSync("package.json", raised);
// The local date, as the dates of the earlier versions are.
writeFileSync("CHANGELOG.md", `${head}\n## Unreleased\n\n${sections}\n## ${version} - ${new Date().toLocaleDateString("en-CA")}\n\n${notes}\n${released ? `\n${released}` : ""}`);
run("git", ["commit", "--quiet", "--all", "--message", `chore: release ${version}`], true, startAgain);
run("git", ["push", "--quiet", "--set-upstream", "origin", branch], true, startAgain);
const url = run("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", `chore: release ${version}`, "--body", notes], true, startAgain);
// GitHub squashes it into main once its test check passes, as main requires, and deletes its branch.
run("gh", ["pr", "merge", branch, "--auto", "--squash"], true, `${url} is open, but does not merge by itself. ${startAgain}`);
run("git", ["switch", "--quiet", start]);
run("git", ["branch", "--quiet", "-D", branch]);
console.log(`Opened ${url}, which releases ${version}: GitHub merges it once its test check passes, then CI publishes it to npm, tags it and makes its GitHub release. gh pr checks --watch ${branch} follows it.`);

// Runs `command`, with its errors in the terminal; returns its output, `trimmed` or as it is. When it fails, stops with `then` too, if given.
function run(command, args, trimmed = true, then = "") {
	const result = spawnSync(command, args, { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
	if (result.status !== 0) fail(`${command} ${args.join(" ")} failed${result.error ? `: ${result.error.message}` : ", as it says above."} ${then}`.trim());
	return trimmed ? result.stdout.trim() : result.stdout;
}

function fail(message) {
	console.error(message);
	process.exit(1);
}
