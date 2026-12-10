// Sign-in: Better Auth on the app's database, SQLite or Postgres, email and password only, with the admin plugin for managing users.
import { randomBytes } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins";
import { db } from "./db.ts";
import { minPasswordLength } from "./password.ts";
import { storageDir } from "./storage.ts";

// The secret signs the session cookies. Made once in the storage folder unless BETTER_AUTH_SECRET is set.
// It is written whole to a file of this process's own, then linked into place: next build's workers start at once, and a link
// either makes the file with all of it or finds the one another made.
function secret(): string {
	if (process.env.BETTER_AUTH_SECRET) return process.env.BETTER_AUTH_SECRET;
	const file = join(storageDir, ".auth-secret");
	if (!existsSync(file)) {
		mkdirSync(storageDir, { recursive: true });
		const draft = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
		writeFileSync(draft, randomBytes(32).toString("base64url"), { mode: 0o600 });
		try {
			linkSync(draft, file);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		} finally {
			unlinkSync(draft);
		}
	}
	return readFileSync(file, "utf8").trim();
}

/** The secret that signs the session cookies, and the cookie a page's password sets (page-password.ts). */
export const authSecret = secret();

/** Better Auth, for the route handler, the pages' session checks and Settings' admin calls. */
export const auth = betterAuth({
	// Better Auth tells them apart: node:sqlite's connection, or a pg pool, whose search path is the web app's schema.
	database: db.native,
	secret: authSecret,
	emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength },
	// Every table the web app keeps for itself starts with web_, so the db service can tell them from an app's own tables.
	user: { modelName: "web_user" },
	session: { modelName: "web_session" },
	account: { modelName: "web_account" },
	verification: { modelName: "web_verification" },
	plugins: [admin(), nextCookies()],
	advanced: {
		// With no baseURL, Better Auth takes the origin from the request. Behind Caddy, next sees 127.0.0.1, so without the
		// forwarded host and protocol a sign-in from the real domain fails its origin check. The app listens on 127.0.0.1 only,
		// so only Caddy can set those headers.
		trustedProxyHeaders: true,
	},
});
