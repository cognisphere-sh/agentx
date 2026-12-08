// Next runs this once when the server starts: the database's schema is brought up to date before the first request.

/** Runs the migrations on the server's Node runtime. */
export async function register(): Promise<void> {
	// The import is inside the check because this file is also built for the edge runtime, which has neither node:sqlite nor pg.
	if (process.env.NEXT_RUNTIME === "nodejs") {
		const { migrate } = await import("./lib/migrate.ts");
		await migrate();
	}
}
