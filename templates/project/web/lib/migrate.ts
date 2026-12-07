// Brings the database's schema up to date: Better Auth's tables, then the SQL files in db/migrations/, each once.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getMigrations } from "better-auth/db/migration";
import { auth } from "./auth.ts";
import { db, transaction } from "./db.ts";

const dir = join(/* turbopackIgnore: true */ process.cwd(), "db", "migrations");

/** The SQL files, by the number their name starts with, such as 001 for 001-groups-and-pages.sql. */
function files(): { number: number; name: string }[] {
	const list = readdirSync(dir)
		.filter((name) => name.endsWith(".sql"))
		.map((name) => {
			const match = /^(\d+)-/.exec(name);
			if (!match) throw new Error(`db/migrations/${name}: a migration's name starts with its number, such as 002-orders.sql`);
			return { number: Number(match[1]), name };
		})
		.sort((a, b) => a.number - b.number);
	for (let i = 1; i < list.length; i++) {
		if (list[i].number === list[i - 1].number) throw new Error(`db/migrations: ${list[i - 1].name} and ${list[i].name} have the same number`);
	}
	return list;
}

/** Runs what has not run yet. PRAGMA user_version holds the number of the last SQL file that ran. */
export async function migrate(): Promise<void> {
	const { runMigrations } = await getMigrations(auth.options);
	await runMigrations();
	for (const file of files()) {
		try {
			// In one transaction, so two processes starting at once, such as the app and create-admin, run a file once.
			transaction(() => {
				const { user_version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
				if (file.number > user_version) {
					db.exec(readFileSync(join(dir, file.name), "utf8"));
					db.exec(`PRAGMA user_version = ${file.number}`);
				}
			});
		} catch (error) {
			throw new Error(`db/migrations/${file.name} failed: ${(error as Error).message}`);
		}
	}
}
