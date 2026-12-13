// PiRunner: one of the three loops of the agent's process. It serves the Pi threads of one agent's event queue by running a Pi process for each thread that has events.
// It only starts the processes: the Pi CLI in RPC mode. The event queue extension in the session
// takes the thread's events, delivers and settles them, and ends the session when the thread has no more.
// The runner changes an event's status only when a thread's process ends with a failure. Workflow threads are the WorkflowRunner's.
// It names each process's model: the agent's own, or the project's default when the project does not enable it (contract/agent-config.ts).

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
// Types only, which the build removes: the runner does not load Pi.
import type { RpcExtensionUIRequest, RpcExtensionUIResponse } from "@earendil-works/pi-coding-agent";
import { modelToRun, splitModel } from "../../contract/agent-config.js";
import { Queue } from "../events/queue.js";
import { readAgentConfig } from "../utils/agent-config.js";

// How often the queue is checked for threads with work.
const pollMs = 1000;

/** The Pi CLI this harness pins: Pi's own dependency, never a global `pi` on PATH, so every agent runs the same version. */
export const piCli = fileURLToPath(new URL("bundle/cli.js", import.meta.resolve("@earendil-works/pi-coding-agent")));

// agentx's Pi package. Pi loads it from source, so this is the folder in src/, also when this file runs from dist/.
const piPackage = fileURLToPath(new URL("../../../src/agent-runtime/pi/pi-package", import.meta.url));

/** The folder of the thread `threadId`'s Pi sessions, of the agent in `agentRoot`. */
export const threadFolder = (agentRoot: string, threadId: string) => join(agentRoot, "storage", "sessions", threadId);

/**
 * Pi's arguments for a session of the agent in `agentRoot` on the thread `threadId`: agentx's part of the config, so the agent's .pi/settings.json holds only
 * what its author wrote.
 */
export function sessionFlags(agentRoot: string, threadId: string): string[] {
	// -nc: no AGENTS.md or CLAUDE.md from the agent or its parents.
	// --approve: trust the agent's .pi/ for this run. Without a terminal Pi cannot ask and would skip .pi/ otherwise.
	// A thread is a folder of Pi sessions, and its latest session goes on: Pi continues it, or starts one in an empty folder.
	// RPC mode: Pi stays open until its input closes, and tells its host, the Pi runner, what it does.
	return ["-nc", "--approve", "-e", piPackage, "--session-dir", threadFolder(agentRoot, threadId), "--continue", "--mode", "rpc"];
}

/**
 * The agent's own provider and model id as Pi takes them: `defaultProvider` and `defaultModel` in its .pi/settings.json, else in the settings.json of
 * Pi's agent directory `piDir`, the project's, key by key. A file that cannot be read names none: Pi says what is wrong with it when the agent runs.
 */
export function ownSettings(agentRoot: string, piDir: string): { provider?: string; id?: string } {
	const files = [join(agentRoot, ".pi", "settings.json"), join(piDir, "settings.json")].map(settingsIn);
	const first = (key: string) => files.map((settings) => settings[key]).find((value): value is string => typeof value === "string" && value !== "");
	return { provider: first("defaultProvider"), id: first("defaultModel") };
}

/** The agent's own model, `<provider>/<model id>`, from ownSettings; undefined when its settings name no provider or no model. */
export function ownModel(agentRoot: string, piDir: string): string | undefined {
	const { provider, id } = ownSettings(agentRoot, piDir);
	return provider === undefined || id === undefined ? undefined : `${provider}/${id}`;
}

// The Pi settings file `file`, as an object; empty when it is missing or is not JSON.
function settingsIn(file: string): Record<string, unknown> {
	try {
		return { ...(JSON.parse(readFileSync(file, "utf8")) as object) } as Record<string, unknown>;
	} catch {
		return {};
	}
}

/**
 * Pi's model flags for a process of the agent in `agentRoot`, from agent.json read now, so a change of the project's models reaches the next process:
 * none when the project sets no models, so Pi takes the agent's own as it does by itself. Else the model it runs on, named, which also wins over the
 * model a session it continues was on. `fallback` says the agent's own model is not enabled, so the default is used.
 */
export function modelFlags(agentRoot: string): { flags: string[]; fallback?: string } {
	const { models, env } = readAgentConfig(agentRoot);
	if (models === undefined) return { flags: [] };
	const own = ownModel(agentRoot, env.PI_CODING_AGENT_DIR ?? "");
	const run = modelToRun(own, models);
	const parts = splitModel(run);
	if (parts === undefined) return { flags: [] };
	const fallback = run === own ? undefined : `${own === undefined ? "The agent names no model" : `The project does not enable ${own}`}, so it runs on the default, ${run}.`;
	return { flags: ["--provider", parts.provider, "--model", parts.id], fallback };
}

// The records in Pi's RPC output that the runner acts on. All others report the session's activity. Pi exports no type for an extension's error.
type PiRecord = RpcExtensionUIRequest | { type: "extension_error"; event: string; extensionPath: string; error: string };

/**
 * Runs the Pi threads of the agent in `agentRoot`: one Pi process per thread, `maxThreads` at a time, the thread of the oldest waiting event first.
 * A Pi process that writes nothing for `stallMs` is stopped; set it above the longest a tool of the agent may run without output.
 */
export class PiRunner {
	private readonly queue: Queue;
	// The Pi process of each running thread.
	private readonly workers = new Map<string, ChildProcessWithoutNullStreams>();
	// When each Pi process last wrote to its output. Pi writes while a run makes progress: the model's text, tool calls, tool output.
	private readonly heardAt = new Map<ChildProcessWithoutNullStreams, number>();
	private stopping = false;
	// The fallback last logged, so it is logged when it changes, not at each process.
	private fallback: string | undefined;

	constructor(
		private readonly agentRoot: string,
		private readonly maxThreads: number,
		private readonly stallMs: number,
	) {
		this.queue = new Queue(agentRoot);
	}

	/** Serves the queue until `stop` is called and the running threads have finished. */
	async run(): Promise<void> {
		while (!this.stopping || this.workers.size > 0) {
			// The runner starts no second process for a thread it is running, so a worker that is stuck would keep its thread and its place forever.
			for (const [threadId, child] of this.workers) {
				// Its lease ran out: its main thread is blocked, and only SIGKILL ends it. Its exit is handled as any death.
				if (this.queue.expired(threadId, child.pid)) {
					console.error(`${threadId}: Pi stopped renewing its lease, so the runner ends it`);
					child.kill("SIGKILL");
				} else if (!child.killed && Date.now() - (this.heardAt.get(child) ?? 0) >= this.stallMs) {
					// It writes nothing, as when a tool waits forever. Told to stop, Pi closes its session, which aborts the run and gives its events another attempt.
					console.error(`${threadId}: Pi wrote nothing for ${this.stallMs / 1000} s, so the runner stops it`);
					child.kill("SIGTERM");
				}
			}
			while (!this.stopping && this.workers.size < this.maxThreads) {
				// Not a thread that a live process holds, and not one whose own process is still closing: that one has given up its lease already.
				const threadId = this.queue.nextThread([...this.workers.keys()]);
				if (threadId === undefined) break;
				this.work(threadId);
			}
			await sleep(pollMs);
		}
		this.queue.close();
	}

	/**
	 * Starts no more threads; `run` returns when the running ones are done. With `force`, tells them to stop now: Pi closes each session,
	 * which aborts its run, and its events wait for the next start, with the attempt counted.
	 */
	stop(force = false): void {
		this.stopping = true;
		if (force) for (const child of this.workers.values()) child.kill("SIGTERM");
	}

	// One worker: the thread's Pi session in a process of its own.
	// In RPC mode Pi stays open until its input closes, so a session ends when it decides to, and at the latest with the runner.
	// In a process group of its own, so that a terminal's Ctrl-C does not reach Pi, which ends on SIGINT at once: the agent's process decides when a session stops.
	private work(threadId: string): void {
		const model = modelFlags(this.agentRoot);
		if (model.fallback !== this.fallback && model.fallback !== undefined) console.error(model.fallback);
		this.fallback = model.fallback;
		const child = spawn(process.execPath, [piCli, ...sessionFlags(this.agentRoot, threadId), ...model.flags], {
			cwd: this.agentRoot,
			// The thread, so a command's call through the proxy can name it, as the service tool does.
			env: { ...process.env, AGENTX_THREAD: threadId },
			detached: true,
		});
		this.workers.set(threadId, child);
		this.heardAt.set(child, Date.now());
		console.log(`${threadId}: session opened`);

		// Pi writes one JSON record per line, ended by a line feed, and waits when nobody reads. A record can be megabytes long,
		// such as the one that ends a run, so the text is split only when a line is complete.
		let unread = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			this.heardAt.set(child, Date.now());
			unread += chunk;
			if (!chunk.includes("\n")) return;
			const lines = unread.split("\n");
			unread = lines.pop() ?? "";
			for (const line of lines) this.heard(threadId, child, line);
		});
		// Pi's last words say why it stopped.
		let said = "";
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			said = (said + chunk).slice(-4000);
		});
		// An answer written to a process that has just gone fails. Its exit is handled below.
		child.stdin.on("error", () => {});

		// The process could not be started.
		child.once("error", (error) => this.ended(threadId, child, error.message, true));
		child.once("exit", async (code, signal) => {
			// What Pi wrote last can still be in the pipe. A process that Pi started can hold the pipe open, so the wait has an end.
			if (!child.stderr.readableEnded) await Promise.race([new Promise((resolve) => child.stderr.once("end", resolve)), sleep(pollMs, undefined, { ref: false })]);
			if (code === 0) return this.ended(threadId, child);
			const reason = said.split("\n").findLast((line) => /^\w*Error: /.test(line)) ?? (signal ? `Pi was stopped by ${signal}.` : `Pi stopped with exit code ${code}.`);
			// Told to stop, Pi closes its session and exits with 143 (SIGTERM) or 129 (SIGHUP). Before it listens for them, and on a terminal's Ctrl-C, the signal itself ends it.
			const told = code === 143 || code === 129 || signal === "SIGTERM" || signal === "SIGHUP" || signal === "SIGINT";
			this.ended(threadId, child, reason, !told);
		});
	}

	// What a session tells its host. Nobody is there to answer an extension's dialog, and an unanswered one holds its run forever,
	// so every request of an extension is answered as cancelled. Pi ignores an answer to a request that waits for none.
	private heard(threadId: string, child: ChildProcessWithoutNullStreams, line: string): void {
		try {
			const record: PiRecord = JSON.parse(line);
			if (record.type === "extension_error") console.error(`${threadId}: ${record.event} in ${record.extensionPath}: ${record.error}`);
			if (record.type !== "extension_ui_request") return;
			if (record.method === "notify") console.error(`${threadId}: ${record.message}`);
			// A dialog that waited for a person: shown, so that an extension that keeps asking can be found.
			if (["select", "confirm", "input", "editor"].includes(record.method) && "title" in record) {
				console.error(`${threadId}: an extension asked "${record.title}" (${record.method}); nobody is there to answer, so it was cancelled`);
			}
			const answer: RpcExtensionUIResponse = { type: "extension_ui_response", id: record.id, cancelled: true };
			child.stdin.write(`${JSON.stringify(answer)}\n`);
		} catch {
			// Not a record.
		}
	}

	// The thread's process is gone. If it ended in order, the event queue extension has settled everything.
	// `failure` says why it did not, and `own` that nobody told it to stop: then the runner does what the session no longer can.
	private ended(threadId: string, child: ChildProcessWithoutNullStreams, failure?: string, own = false): void {
		// A process that could not be started reports an error, and sometimes an exit too.
		if (this.workers.get(threadId) !== child) return;
		this.workers.delete(threadId);
		this.heardAt.delete(child);
		console.log(`${threadId}: session closed`);
		if (failure === undefined) return;
		console.error(`${threadId}: ${failure}`);
		// What it left in flight goes back to the queue now, not when its lease runs out. A process that failed by itself,
		// for example because an extension does not load, costs the waiting events an attempt.
		this.queue.abandon(threadId, child.pid, own ? failure : undefined);
	}
}
