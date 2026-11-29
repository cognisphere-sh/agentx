// AgentManager: keeps one agent running for the coordinator, on a host (agent-host.ts): a process today, a sandbox later.
// It starts the agent again after it ends, with a backoff, gives up after repeated restarts, and kills one whose heartbeat stops.
// It tells the agent what to do through control.json in its storage: go on, finish the running work and stop, or stop now.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { agentHungMs, type Control, type ControlState, controlEveryMs, controlFile, heartbeatFile } from "../../contract/control-and-heartbeat.js";
import { type AgentHost, type HostedAgent, processHost } from "./agent-host.js";

/** Where the agent is: `starting` until its first heartbeat, `failed` after it was started again too often. */
export type AgentState = "starting" | "running" | "restarting" | "failed" | "stopping" | "stopped";

/** What `/agents` says about an agent. */
export interface AgentStatus {
	agent: string;
	state: AgentState;
	/** When it got into this state, in milliseconds since 1970. */
	since: number;
	/** How many times its process was started again since its last run of `goodRunMs`. */
	restarts: number;
	/** How its last process ended, or null when none has. */
	lastExit: string | null;
	pid: number | null;
}

/** The manager's times and limits. */
export interface ManagerLimits {
	/** The first wait before a start again, doubled after each, up to `lastDelayMs`. */
	firstDelayMs: number;
	lastDelayMs: number;
	/** A run this long sets the count of restarts and the wait back. */
	goodRunMs: number;
	/** A process with no heartbeat for this long is hung, and killed. */
	hungMs: number;
	/** Restarts with no good run between them, after which the agent is failed. */
	maxRestarts: number;
	/** How often the heartbeat is checked, and the agent told again what to do, which also tells it that the coordinator is alive. */
	checkMs: number;
	/** An agent told to stop now that has not ended after this long is killed. */
	stopMs: number;
}

// The limits the coordinator uses.
const managerLimits: ManagerLimits = { firstDelayMs: 1000, lastDelayMs: 60_000, goodRunMs: 600_000, hungMs: agentHungMs, maxRestarts: 5, checkMs: controlEveryMs, stopMs: 10_000 };

// Tells the agent whose storage is `storage` its `state`, now: written beside and renamed, so the agent never reads half of it.
function writeControl(storage: string, state: ControlState): void {
	const file = join(storage, controlFile);
	writeFileSync(`${file}.new`, JSON.stringify({ state, at: Date.now() } satisfies Control));
	renameSync(`${file}.new`, file);
}

// When the agent whose storage is `storage` last wrote its heartbeat; 0 when it never did.
function readHeartbeat(storage: string): number {
	try {
		return Number(readFileSync(join(storage, heartbeatFile), "utf8"));
	} catch {
		return 0;
	}
}

/** Runs and watches the agent in `root`. */
export class AgentManager {
	readonly agent: string;
	private child: HostedAgent | undefined;
	private state: AgentState = "stopped";
	private since = Date.now();
	private restarts = 0;
	private lastExit: string | null = null;
	private startedAt = 0;
	// Whether to start the agent once it has stopped, for a restart; a stop in between clears it.
	private startWhenStopped = false;
	// What the agent was last told to do.
	private told: ControlState = "run";
	// Why the manager killed the agent itself, when it did.
	private killedFor: string | undefined;
	private timer: NodeJS.Timeout | undefined;
	private watch: NodeJS.Timeout | undefined;
	private stopped: Promise<void> = Promise.resolve();
	private resolveStopped: () => void = () => {};

	constructor(
		/** The agent's directory. */
		readonly root: string,
		/** The agent's storage folder, where it writes its heartbeat and reads what it is told. */
		private readonly storage: string,
		private readonly host: AgentHost = processHost(),
		private readonly limits: ManagerLimits = managerLimits,
	) {
		this.agent = basename(root);
	}

	/** Starts the agent's process and keeps it running. Starts a stopped or failed agent again, with its count of restarts at 0; does nothing otherwise. */
	start(): void {
		if (this.state !== "stopped" && this.state !== "failed") return;
		this.restarts = 0;
		this.stopped = new Promise((resolve) => (this.resolveStopped = resolve));
		clearInterval(this.watch);
		this.watch = setInterval(() => this.check(), this.limits.checkMs);
		this.launch();
	}

	// Starts the agent, the first time or again after it ended.
	private launch(): void {
		this.startedAt = Date.now();
		this.killedFor = undefined;
		// Before it starts, so it never reads what an earlier one was told.
		this.told = "run";
		writeControl(this.storage, "run");
		this.set("starting");
		this.child = this.host.start(this.root, (how) => this.exited(how));
	}

	/** First call: the agent finishes its running work and stops. With `force`: it stops running work now. Resolves when it has ended. */
	stop(force = false): Promise<void> {
		this.startWhenStopped = false;
		if (this.state === "stopped") return this.stopped;
		if (this.child === undefined) {
			// It waited to be started again.
			clearTimeout(this.timer);
			this.finish();
			return this.stopped;
		}
		// A stop now is not taken back by a later stop that would let work finish.
		if (force && this.told !== "stop") this.timer = setTimeout(() => this.child?.kill(), this.limits.stopMs);
		if (this.told !== "stop") this.told = force ? "stop" : "drain";
		writeControl(this.storage, this.told);
		this.set("stopping");
		return this.stopped;
	}

	/** Stops the agent once its running work is done, then starts it. A stop meanwhile, as when agentx serve stops, cancels the start. */
	restart(): void {
		const stopped = this.stop();
		this.startWhenStopped = true;
		void stopped.then(() => {
			if (this.startWhenStopped) this.start();
		});
	}

	/** The agent's state, for `/agents`. */
	status(): AgentStatus {
		return { agent: this.agent, state: this.state, since: this.since, restarts: this.restarts, lastExit: this.lastExit, pid: this.child?.id ?? null };
	}

	private set(state: AgentState): void {
		if (state !== this.state) this.since = Date.now();
		this.state = state;
	}

	private exited(how: string): void {
		this.child = undefined;
		this.lastExit = this.killedFor ?? how;
		clearTimeout(this.timer);
		if (this.state === "stopping") return this.finish();
		if (Date.now() - this.startedAt >= this.limits.goodRunMs) this.restarts = 0;
		if (this.restarts >= this.limits.maxRestarts) {
			this.set("failed");
			console.error(`${this.agent}: failed after ${this.restarts} restarts; its last process ${this.lastExit}. Start it again with POST /agents/${this.agent}/start, or by starting agentx serve again.`);
			return;
		}
		this.restarts += 1;
		this.set("restarting");
		const delay = Math.min(this.limits.firstDelayMs * 2 ** (this.restarts - 1), this.limits.lastDelayMs);
		console.error(`${this.agent}: its process ${this.lastExit}; starting it again in ${delay / 1000} s`);
		this.timer = setTimeout(() => this.launch(), delay);
	}

	private finish(): void {
		this.set("stopped");
		clearInterval(this.watch);
		this.resolveStopped();
	}

	// Tells the agent again what to do, so it knows the coordinator is alive, and checks its heartbeat. Only a heartbeat written since this
	// agent started counts, so a file an earlier one left says nothing about this one.
	private check(): void {
		if (this.child === undefined) return;
		writeControl(this.storage, this.told);
		if (this.state !== "starting" && this.state !== "running") return;
		const beat = readHeartbeat(this.storage);
		if (beat >= this.startedAt && this.state === "starting") this.set("running");
		if (Date.now() - Math.max(beat, this.startedAt) <= this.limits.hungMs) return;
		this.killedFor = `was hung: no heartbeat for ${this.limits.hungMs / 1000} s, and was killed`;
		this.child.kill();
	}
}
