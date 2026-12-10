// A wake-up between loops of the agent's process: a loop with nothing to do naps for its poll, and whatever made work for it, such as the router
// adding an event to the queue or a file landing in the inbox, ends the nap at once. The poll stays, so a wake-up that is missed costs only latency.

/** A nap that `wake` ends early. */
export class Wake {
	// Ends the nap in progress: each Wake has one loop that naps on it.
	private napping: (() => void) | undefined;
	// A wake-up while no one naps: the next nap ends at once, so work made just before it is not left for the poll.
	private early = false;

	/** Resolves after `ms`, or at the next `wake`. */
	nap(ms: number): Promise<void> {
		if (this.early) {
			this.early = false;
			return Promise.resolve();
		}
		return new Promise((resolve) => {
			const done = () => {
				clearTimeout(timer);
				this.napping = undefined;
				resolve();
			};
			const timer = setTimeout(done, ms);
			this.napping = done;
		});
	}

	/** Ends the nap in progress, or the next one when there is none. */
	wake(): void {
		if (this.napping === undefined) this.early = true;
		else this.napping();
	}
}
