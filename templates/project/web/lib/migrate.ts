// Brings the database's schema up to date: Better Auth's tables, then the SQL files in db/migrations/, each once.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getMigrations } from "better-auth/db/migration";
import { auth } from "./auth.ts";
import { db, schema } from "./db.ts";

const dir = join(/* turbopackIgnore: true */ process.cwd(), "db", "migrations");

/** The SQL files, by the number their name starts with, such as 001 for 001-groups-and-pages.sql. */
function files(): { number: number; name: string }[] {
	const list = readdirSync(dir)
		.filter((name) => name.endsWith(".sql"))
		.map((name) => {
			const match = /^(\d+)-/.exec(name);
			if (!match) throw new Error(`db/migrations/${name}: a migration's name starts with its number, such as 003-orders.sql`);
			return { number: Number(match[1]), name };
		})
		.sort((a, b) => a.number - b.number);
	for (let i = 1; i < list.length; i++) {
		if (list[i].number === list[i - 1].number) throw new Error(`db/migrations: ${list[i - 1].name} and ${list[i].name} have the same number`);
	}
	return list;
}

/**
 * Runs what has not run yet: Better Auth's changes, then each SQL file whose number is above the highest in web_migration, which keeps
 * a row for each file that ran. One process at a time, so two starting at once, such as the app and create-admin, run each once.
 */
export async function migrate(): Promise<void> {
	await db.locked(async (tx) => {
		// Better Auth makes its tables in the first schema of the search path that exists, so the web app's is made first.
		if (db.dialect === "postgres") await tx.exec(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
		const { runMigrations } = await getMigrations(auth.options);
		await runMigrations();
		await tx.exec("CREATE TABLE IF NOT EXISTS web_migration (number INTEGER PRIMARY KEY, ran_at TEXT NOT NULL)");
		const last = (await tx.get<{ number: number | null }>("SELECT max(number) AS number FROM web_migration"))?.number ?? 0;
		// On SQLite all of this is one transaction already; on Postgres each file is a transaction of its own.
		const own = db.dialect === "postgres";
		for (const file of files().filter(({ number }) => number > last)) {
			try {
				if (own) await tx.exec("BEGIN");
				await tx.exec(readFileSync(join(dir, file.name), "utf8"));
				await tx.run("INSERT INTO web_migration (number, ran_at) VALUES (?, ?)", [file.number, new Date().toISOString()]);
				if (own) await tx.exec("COMMIT");
			} catch (error) {
				if (own) await tx.exec("ROLLBACK");
				throw new Error(`db/migrations/${file.name} failed: ${(error as Error).message}`);
			}
		}
	});
}
