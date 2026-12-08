// pnpm create-admin: makes an admin who can sign in, such as the first one. Asks for the name, email and password.
// Run with a terminal, it hides the password; with input piped in, it reads the four answers as lines.
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { APIError } from "better-auth/api";
import { auth } from "../lib/auth.ts";
import { db } from "../lib/db.ts";
import { migrate } from "../lib/migrate.ts";
import { minPasswordLength } from "../lib/password.ts";

let hidden = false;
// readline echoes what is typed to its output; while the password is asked, the echo goes nowhere.
const output = new Writable({
	write(chunk, encoding, done) {
		if (!hidden) stdout.write(chunk, encoding);
		done();
	},
});
const rl = createInterface({ input: stdin, output, terminal: stdin.isTTY });
rl.on("SIGINT", () => {
	stdout.write("\n");
	process.exit(130);
});
// The iterator keeps lines that arrive before they are asked for, as piped input does all at once.
const lines = rl[Symbol.asyncIterator]();

async function ask(question: string, secret = false): Promise<string> {
	stdout.write(question);
	hidden = secret;
	const { value, done } = await lines.next();
	hidden = false;
	if (secret && stdin.isTTY) stdout.write("\n");
	if (done) throw new Error("No answer");
	// A password keeps its spaces; a name and an email lose those around them.
	return secret ? String(value) : String(value).trim();
}

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

// First, so what Better Auth logs as it starts comes before the questions.
await migrate();

const name = await ask("Name: ");
const email = await ask("Email: ");
const password = await ask(`Password (${minPasswordLength} characters or more): `, true);
const again = await ask("Password again: ", true);
rl.close();
if (!name || !email) fail("A name and an email are needed.");
if (password.length < minPasswordLength) fail(`The password needs ${minPasswordLength} characters or more.`);
if (password !== again) fail("The passwords differ.");

try {
	// Called without a request's headers, so Better Auth makes the user without asking for an admin's session.
	await auth.api.createUser({ body: { name, email, password, role: "admin" } });
} catch (error) {
	fail(error instanceof APIError ? error.message : String(error));
}
await db.close();
console.log(`${email} is an admin. Sign in at /login.`);
