// The requests that wait for a workflow's answer. A webhook whose "respond" is "workflow" holds its caller's request, by its event's id, until the
// run answers through the webhooks service's respond route, ends without an answer, or the wait runs out. In memory: a restart of agentx serve
// closes the connections that wait, and their events are still handled.

/** How a wait ended: the workflow's answer, a status below 500, or the error its caller gets. */
export interface Outcome {
	status: number;
	body: unknown;
}

/** Whether the outcome is the workflow's answer: its status is 200 to 499, and the service's own endings are 502 and 504. */
export const answered = (outcome: Outcome) => outcome.status < 500;

/** The most requests that wait at once for one agent: past it a call gets 503, so a public page or URL cannot pile them up. */
export const maxWaiting = 20;

/** The longest `timeoutSeconds` of a workflow that answers a webhook, and so the longest wait, besides the time its run takes to start. */
export const maxAnswerSeconds = 60;

/** The time a run takes to start, in seconds, which a wait adds to the workflow's `timeoutSeconds`. */
export const startSeconds = 5;

/** The requests that wait, by the id of their event. */
export class Answers {
	private readonly waiting = new Map<string, { agent: string; end(outcome: Outcome): void }>();

	/** Whether the agent has as many requests waiting as it may. */
	full(agent: string): boolean {
		let count = 0;
		for (const one of this.waiting.values()) if (one.agent === agent) count++;
		return count >= maxWaiting;
	}

	/** Waits up to `ms` for the answer to the event `id` of `agent`; 504 when none comes. Call it in the tick that delivers the event. */
	wait(agent: string, id: string, ms: number): Promise<Outcome> {
		return new Promise((resolve) => {
			const end = (outcome: Outcome) => {
				clearTimeout(timer);
				this.waiting.delete(id);
				resolve(outcome);
			};
			// Unref'd, so a wait keeps no stopping agentx serve alive: its connection closes with the server.
			const timer = setTimeout(() => end({ status: 504, body: { error: "The workflow did not answer in time." } }), ms).unref();
			this.waiting.set(id, { agent, end });
		});
	}

	/** Ends the wait for the event `id` of `agent` with `outcome`; false when none waits, as after it ran out, or when the event is another agent's. */
	end(agent: string, id: string, outcome: Outcome): boolean {
		const one = this.waiting.get(id);
		if (one === undefined || one.agent !== agent) return false;
		one.end(outcome);
		return true;
	}
}
