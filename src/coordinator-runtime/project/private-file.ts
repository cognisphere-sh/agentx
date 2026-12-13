// Writes a JSON file that only the coordinator's user may read, such as an agent's agent.json, a service's secrets or Pi's models.json, so that a
// reader never sees it half written.

import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Writes `value` to the private file `file`, making its folder: beside it, then moved over it, so a stop midway leaves the old one, and a reader never
 * sees it half written; readable by the coordinator's user alone.
 */
export function writePrivate(file: string, value: unknown): void {
	mkdirSync(dirname(file), { recursive: true });
	// A leftover of a stop midway is removed first, as a mode is set only when a file is made.
	rmSync(`${file}.new`, { force: true });
	writeFileSync(`${file}.new`, JSON.stringify(value, null, "\t"), { mode: 0o600 });
	renameSync(`${file}.new`, file);
}
