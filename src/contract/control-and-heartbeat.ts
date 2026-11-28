// The two files in an agent's storage through which a running agent and the coordinator know of each other. `heartbeat`: the agent's process writes
// the time, so the coordinator knows it is alive. `control.json`: the coordinator writes what the agent is to do, every few seconds, so the agent
// also knows the coordinator is alive.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** What the coordinator tells a running agent: go on, finish the running work and stop, or stop now. */
export type ControlState = "run" | "drain" | "stop";

// How long an agent goes on without a new control.json: after that the coordinator is gone, and the agent stops.
const goneMs = 30_000;

/** Writes the agent's heartbeat, the time now, into its storage folder `storage`. */
export const writeHeartbeat = (storage: string) => writeFileSync(join(storage, "heartbeat"), String(Date.now()));

/** When the agent whose storage folder is `storage` last wrote its heartbeat, in milliseconds since 1970; 0 when it never did. */
export function readHeartbeat(storage: string): number {
	try {
		return Number(readFileSync(join(storage, "heartbeat"), "utf8"));
	} catch {
		return 0;
	}
}

/** Tells the agent whose storage folder is `storage` its `state`, now. Written beside and renamed, so the agent never reads half of it. */
export function writeControl(storage: string, state: ControlState): void {
	const file = join(storage, "control.json");
	writeFileSync(`${file}.new`, JSON.stringify({ state, at: Date.now() }));
	renameSync(`${file}.new`, file);
}

/** What the agent whose storage folder is `storage` is to do now: what the coordinator last said, or `stop` when it has said nothing for half a minute, or never. */
export function readControl(storage: string): ControlState {
	try {
		const { state, at } = JSON.parse(readFileSync(join(storage, "control.json"), "utf8")) as { state: ControlState; at: number };
		return Date.now() - at > goneMs ? "stop" : state;
	} catch {
		return "stop";
	}
}
