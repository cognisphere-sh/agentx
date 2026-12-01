// AgentManager: keeps one agent running for the coordinator, on a host (agent-host.ts): a process today, a sandbox later.
// It starts the agent again after it ends, after a wait that doubles up to a minute, and kills one whose heartbeat stops.
// It tells the agent what to do through control.json in its storage: go on, finish the running work and stop, or stop now.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { agentHungMs, type Control, type ControlState, controlEveryMs, controlFile, heartbeatFile } from "../../contract/control-and-heartbeat.js";
import { type AgentHost, type HostedAgent, processHost } from "./agent-host.js";

// Where the agent is: `starting` until its first heartbeat, `restarting` while it waits to be started again.
type AgentState = "starting" | "running" | "restarting" | "stopping" | "stopped";

// What `/agents` says about an agent.
interface AgentStatus {
	agent: string;
	state: AgentState;
	/** How many times its process was started again since its last run of `goodRunMs`. */
	restarts: number;
	/** How its last process ended, or null when none has. */
	lastExit: string | null;
	pid: number | null;
}

// The manager's times and limits; a test gives shorter ones.
const managerLimits = {
	/** The first wait before a start again, doubled after each, up to `lastDelayMs`. */
	firstDelayMs: 1000,
	lastDelayMs: 60_000,
	/** A run this long sets the count of restarts and the wait back. */
	goodRunMs: 600_000,
	/** A process with no heartbeat for this long is hung, and killed. */
	hungMs: agentHungMs,
	/** How often the heartbeat is checked, and the agent told again what to do, which also tells it that the coordinator is alive. */
	checkMs: controlEveryMs,
	/** An agent told to stop now that has not ended after this long is killed. */
	stopMs: 10_000,
};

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
	private restarts = 0;
	private lastExit: string | null = null;
	private startedAt = 0;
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
		private readonly limits = managerLimits,
	) {
		this.agent = basename(root);
	}

	/** Starts the agent's process and keeps it running until `stop`. Called once. */
	start(): void {
		this.stopped = new Promise((resolve) => (this.resolveStopped = resolve));
		this.watch = setInterval(() => this.check(), this.limits.checkMs);
		this.launch();
	}

	// Starts the agent, the first time or again after it ended.
	private launch(): void {
		this.startedAt = Date.now();
		this.killedFor = undefined;
		// Before it starts, so it never reads what an earlier one was told.
		writeControl(this.storage, "run");
		this.state = "starting";
		this.child = this.host.start(this.root, (how) => this.exited(how));
	}

	/** First call: the agent finishes its running work and stops. With `force`: it stops running work now. Resolves when it has ended. */
	stop(force = false): Promise<void> {
		if (this.child === undefined) {
			// It waited to be started again, or never was started.
			clearTimeout(this.timer);
			this.finish();
			return this.stopped;
		}
		// Told to stop now only once: a second forced stop, as a second Ctrl-C, sets no second timer.
		if (force && this.told !== "stop") this.timer = setTimeout(() => this.child?.kill(), this.limits.stopMs);
		if (this.told !== "stop") this.told = force ? "stop" : "drain";
		writeControl(this.storage, this.told);
		this.state = "stopping";
		return this.stopped;
	}

	/** The agent's state, for `/agents`. */
	status(): AgentStatus {
		return { agent: this.agent, state: this.state, restarts: this.restarts, lastExit: this.lastExit, pid: this.child?.id ?? null };
	}

	// The agent's process ended: a stop is done, and any other end starts it again, however often, so an agent comes back once its fault has passed.
	private exited(how: string): void {
		this.child = undefined;
		this.lastExit = this.killedFor ?? how;
		clearTimeout(this.timer);
		if (this.state === "stopping") return this.finish();
		if (Date.now() - this.startedAt >= this.limits.goodRunMs) this.restarts = 0;
		this.restarts += 1;
		this.state = "restarting";
		const delay = Math.min(this.limits.firstDelayMs * 2 ** (this.restarts - 1), this.limits.lastDelayMs);
		console.error(`${this.agent}: its process ${this.lastExit}; starting it again in ${delay / 1000} s`);
		this.timer = setTimeout(() => this.launch(), delay);
	}

	private finish(): void {
		this.state = "stopped";
		clearInterval(this.watch);
		this.resolveStopped();
	}

	// Tells the agent again what to do, so it knows the coordinator is alive, and checks its heartbeat, also while it finishes its work. Only a
	// heartbeat written since this agent started counts, so a file an earlier one left says nothing about this one.
	private check(): void {
		if (this.child === undefined) return;
		writeControl(this.storage, this.told);
		const beat = readHeartbeat(this.storage);
		if (beat >= this.startedAt && this.state === "starting") this.state = "running";
		if (Date.now() - Math.max(beat, this.startedAt) <= this.limits.hungMs) return;
		this.killedFor = `was hung: no heartbeat for ${this.limits.hungMs / 1000} s, and was killed`;
		this.child.kill();
	}
}
