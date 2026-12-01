// The two files in an agent's storage through which a running agent and the coordinator know of each other. `control.json`: the coordinator writes
// what the agent is to do, every few seconds, so the agent also knows the coordinator is alive (agent-manager.ts writes it, agent-process.ts reads it).
// `heartbeat`: the agent's process writes the time, so the coordinator knows it is alive (agent-supervisor.ts writes it, agent-manager.ts reads it).

/** What the coordinator tells a running agent: go on, finish the running work and stop, or stop now. */
export type ControlState = "run" | "drain" | "stop";

/** What control.json holds: the state, and when the coordinator wrote it, in milliseconds since 1970. It is written beside and renamed, so it is never read half written. */
export interface Control {
	state: ControlState;
	at: number;
}

/** The files' names, in the agent's storage. The heartbeat holds the time it was written, in milliseconds since 1970, as text. */
export const controlFile = "control.json";
export const heartbeatFile = "heartbeat";

/** How often the coordinator writes control.json, and how old it gets before the agent takes the coordinator for gone and stops, as if told to. */
export const controlEveryMs = 5000;
export const coordinatorGoneMs = 30_000;

/** How often the agent's process writes its heartbeat, and how long the coordinator waits for one before it kills the agent and starts it again. */
export const heartbeatEveryMs = 10_000;
export const agentHungMs = 60_000;
