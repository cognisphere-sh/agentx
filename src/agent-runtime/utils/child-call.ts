// Calls code the agent or its developer wrote in a child process of its own, so the code cannot stall or crash the agent's process. The caller names a
// host file, which the child runs: the host imports the code and calls it (`answerJob`). The job goes to the child and the outcome comes back over the
// IPC channel, because the code may print anything. The child has its own process group, so a terminal's Ctrl-C does not reach it, and a kill ends
// whatever the code started too.

import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

/** How a call ended: the code's result, or why there is none. */
export type Outcome = { result: unknown } | { error: string; kind: "threw" | "timeout" | "stopped" | "exit" };

/** A call in progress. */
export interface Call {
	done: Promise<Outcome>;
	/** Ends the call now, with the reason as its outcome. */
	stop(): void;
}

/** Runs the host file `host` in a child process in the agent's directory, with `job`, which must be JSON, and up to `timeoutMs`. Its output goes to `output`. */
export function callInChild(agentRoot: string, host: string, job: unknown, timeoutMs: number, output: (chunk: Buffer) => void): Call {
	const child = spawn(process.execPath, [host], { cwd: agentRoot, detached: true, stdio: ["ignore", "pipe", "pipe", "ipc"] });
	child.stdout?.on("data", output);
	child.stderr?.on("data", output);
	let answer: Outcome | undefined;
	let ended: Outcome | undefined;
	child.on("message", (message) => (answer = message as Outcome));
	// The whole process group, also what the code started.
	const killGroup = () => {
		try {
			if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
		} catch {
			// The group is gone already.
		}
	};
	const end = (outcome: Outcome) => {
		ended ??= outcome;
		killGroup();
	};
	const timer = setTimeout(() => end({ error: `timeout: it took longer than ${timeoutMs / 1000} s`, kind: "timeout" }), timeoutMs);
	const done = new Promise<Outcome>((resolve) => {
		child.once("error", (error) => end({ error: `exit: ${error.message}`, kind: "exit" }));
		// Leftovers of the code, such as a process it started in the background, would hold the output open.
		child.once("exit", killGroup);
		// After the IPC channel has closed too, so the answer, if any, has arrived. An answer wins over a timeout or a stop that came after it.
		child.once("close", (code, signal) => {
			clearTimeout(timer);
			resolve(answer ?? ended ?? { error: signal ? `exit: it was stopped by ${signal}` : `exit: it exited with code ${code} without an answer`, kind: "exit" });
		});
	});
	child.send(job as object, () => {});
	return { done, stop: () => end({ error: "stopped: the agent's process was stopped", kind: "stopped" }) };
}

/**
 * In a host file: takes the job the caller sent and answers it with what `run` resolves to, or with why it threw. `run` gets the job and the default
 * export of the code file `job.file`, a function. When the agent's process is gone, the channel closes and this process ends with it.
 */
export function answerJob<Job extends { file: string }>(run: (job: Job, code: (...args: unknown[]) => unknown) => Promise<unknown>): void {
	process.once("disconnect", () => process.exit(1));
	process.once("message", async (job: Job) => {
		let outcome: Outcome;
		try {
			const module = await import(pathToFileURL(job.file).href);
			if (typeof module.default !== "function") throw new Error(`${job.file} has no default export function.`);
			outcome = { result: (await run(job, module.default)) ?? null };
		} catch (error) {
			// The stack goes to the output, which the caller keeps.
			console.error(error);
			outcome = { error: error instanceof Error ? error.message : String(error), kind: "threw" };
		}
		process.send?.(outcome, () => process.exit(0));
	});
}
