// A sign-in to a model provider that an admin runs from the web app's Settings: Pi's own login (ModelRuntime.login), as `agentx login` runs it in a
// terminal, held here between the person's steps. Pi says what to show, such as a link or a device code, and asks for what it needs, such as a key or
// the address the browser ended on; the web app polls the state and sends each answer. One at a time for the project, as Pi's callback port is one.

import { setTimeout as sleep } from "node:timers/promises";
import { type ModelRuntime, SettingsManager } from "@earendil-works/pi-coding-agent";
import { piAgentDir, piModels } from "./project-models.js";

// What Pi's login takes and says, which Pi does not export by name.
type Interaction = Parameters<ModelRuntime["login"]>[2];
type PiPrompt = Parameters<Interaction["prompt"]>[0];
type PiStep = Parameters<Interaction["notify"]>[0];

/** How a provider is signed in to: with an account, or with a key. */
export type SignInMethod = "oauth" | "api_key";

// A question of Pi's that waits for the person, by its number in this sign-in; each kind keeps its own fields, such as a choice's options.
type SignInPrompt = { id: number } & (PiPrompt extends infer Kind ? (Kind extends unknown ? Omit<Kind, "signal"> : never) : never);

/** A sign-in as the web app shows it. It never holds what the person answered, such as a key. */
export interface SignInState {
	provider: string;
	method: SignInMethod;
	status: "running" | "done" | "failed" | "cancelled";
	/** What Pi said to show, in order: a link to open, a device code, its progress. */
	steps: PiStep[];
	/** What Pi waits for now, if anything. */
	prompt?: SignInPrompt;
	/** Why it failed. */
	error?: string;
}

// A sign-in with no answer this long is cancelled, so Pi's callback server does not hold its port.
const idleMs = 10 * 60_000;
// How long a start or an answer waits for Pi's next step, so the page shows it at once rather than at its next poll.
const stepMs = 5_000;

interface Running {
	state: SignInState;
	abort: AbortController;
	// How to answer state.prompt, while there is one.
	waiting?: { resolve: (value: string) => void; reject: (reason: Error) => void };
	prompts: number;
	idle: NodeJS.Timeout;
	// Called when the state changes, for those waiting to see it.
	waiters: (() => void)[];
}

/** The project's sign-in in progress, or the last one, until another starts. */
export class ModelSignIn {
	private current: Running | undefined;

	constructor(private readonly agentX: string) {}

	/** The sign-in, as it is now; undefined when none has started since agentx serve did. */
	state(): SignInState | undefined {
		return this.current === undefined ? undefined : structuredClone(this.current.state);
	}

	/** Starts signing in to `provider` with `method`, cancelling one that runs; resolves to its state once Pi shows its first step, or after a few seconds. */
	async start(provider: string, method: SignInMethod): Promise<SignInState> {
		this.cancel();
		const runtime = await piModels(this.agentX);
		const running: Running = { state: { provider, method, status: "running", steps: [] }, abort: new AbortController(), prompts: 0, idle: this.idleTimer(), waiters: [] };
		this.current = running;
		const changed = () => {
			for (const waiter of running.waiters.splice(0)) waiter();
		};
		const interaction: Interaction = {
			signal: running.abort.signal,
			notify: (step) => {
				running.state.steps.push(step);
				changed();
			},
			prompt: (prompt) => this.ask(running, prompt, changed),
		};
		// Pi's own device id, in the agent directory's settings, so the project is the same installation as for `agentx login`, as ChatGPT's sign-in requires one.
		const getDeviceId = () => SettingsManager.create(this.agentX, piAgentDir(this.agentX)).getOrCreateDeviceId();
		runtime.login(provider, method, interaction, { getDeviceId }).then(
			() => (running.state.status = "done"),
			(error: Error) => {
				running.state.status = running.abort.signal.aborted ? "cancelled" : "failed";
				if (running.state.status === "failed") running.state.error = error.message;
			},
		).finally(() => {
			clearTimeout(running.idle);
			clearPrompt(running);
			changed();
		});
		await this.nextStep(running);
		return this.state() as SignInState;
	}

	/** Answers Pi's question `prompt` with `value`; resolves to the state once Pi shows its next step, or after a few seconds. Throws, with why, when the answer does not fit. */
	async answer(prompt: number, value: string): Promise<SignInState> {
		const running = this.current;
		const waiting = running?.waiting;
		const asked = running?.state.prompt;
		if (running === undefined || waiting === undefined || asked?.id !== prompt) throw new Error("This sign-in no longer waits for that answer: look at it again.");
		if (value.trim() === "") throw new Error("Give an answer.");
		if (asked.type === "select" && !asked.options.some((option) => option.id === value)) throw new Error("Pick one of the choices.");
		clearTimeout(running.idle);
		running.idle = this.idleTimer();
		clearPrompt(running);
		const next = this.nextStep(running);
		waiting.resolve(value.trim());
		await next;
		return this.state() as SignInState;
	}

	/** Stops the sign-in that runs, if one does: Pi closes its callback server. */
	cancel(): void {
		const running = this.current;
		if (running?.state.status !== "running") return;
		running.abort.abort();
		running.waiting?.reject(new Error("The sign-in was cancelled."));
	}

	// Pi's question, held until the person answers it, Pi withdraws it, as when its callback came first, or the sign-in ends.
	private ask(running: Running, prompt: PiPrompt, changed: () => void): Promise<string> {
		const { signal, ...shown } = prompt;
		const id = ++running.prompts;
		return new Promise<string>((resolve, reject) => {
			running.waiting = { resolve, reject };
			running.state.prompt = { id, ...shown };
			changed();
			signal?.addEventListener(
				"abort",
				() => {
					if (running.state.prompt?.id !== id) return;
					clearPrompt(running);
					changed();
					reject(new Error("Pi no longer waits for this answer."));
				},
				{ once: true },
			);
		});
	}

	// Resolves when the sign-in's state next changes, or after a few seconds.
	private nextStep(running: Running): Promise<void> {
		return Promise.race([new Promise<void>((resolve) => running.waiters.push(resolve)), sleep(stepMs, undefined, { ref: false })]);
	}

	private idleTimer(): NodeJS.Timeout {
		const timer = setTimeout(() => {
			if (this.current !== undefined) this.current.state.error = "No answer for 10 minutes.";
			this.cancel();
		}, idleMs);
		timer.unref();
		return timer;
	}
}

// Takes Pi's question away, answered or not.
function clearPrompt(running: Running): void {
	running.waiting = undefined;
	delete running.state.prompt;
}
