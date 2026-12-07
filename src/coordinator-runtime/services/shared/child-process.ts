// A call run in a Node process of its own, killed at a deadline: the coordinator's way to the web app's database, as web-db.ts says why.

import { spawn } from "node:child_process";

/** Runs `script` in a Node process with `input` as JSON on stdin; resolves to the JSON it writes, as `Answer`, or undefined when killed at `deadlineMs`. */
export function runInProcess<Answer>(script: string, input: unknown, deadlineMs: number): Promise<Answer | undefined> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "pipe"] });
		const out: Buffer[] = [];
		const err: Buffer[] = [];
		let late = false;
		const deadline = setTimeout(() => {
			late = true;
			child.kill("SIGKILL");
		}, deadlineMs);
		child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
		// A process that ends before it reads the call fails the write, which must not end the coordinator; close answers it.
		child.stdin.on("error", () => {});
		child.on("error", (error) => {
			clearTimeout(deadline);
			reject(error);
		});
		// An answer written as the deadline came is still the answer: its statement ended, and may have committed.
		child.on("close", (code) => {
			clearTimeout(deadline);
			try {
				resolve(JSON.parse(Buffer.concat(out).toString("utf8")) as Answer);
			} catch {
				if (late) resolve(undefined);
				else reject(new Error(`the call's process ended with ${code}: ${Buffer.concat(err).toString("utf8").trim()}`));
			}
		});
		child.stdin.end(JSON.stringify(input));
	});
}
