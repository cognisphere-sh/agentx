// The event queue extension, loaded by Pi into every agent session: everything that happens to a queued event inside a session.
// It takes the thread's events off the queue, sends them into the session, records the session entry each one became, and settles them when the run ends.
// A thread is a folder of Pi sessions, and while one of them is open it holds the thread's lease, so no other process runs the same conversation.
// While the session is idle, queued events start a run. During a run, events that arrive are steered in at the end of a turn.
// Every session is one that the Pi runner of the agent's process started for a thread that has events. Nobody watches it, so it leaves when its thread has
// no work, and a run of its that is cut off gets another attempt.

import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Queue } from "../../../../events/queue.js";
import { knownTimeZone } from "../../../../time-zone.js";
import { eventIds, render } from "./render.js";

// How often an idle session looks for events, and every session checks that it still holds its thread. Pi has no event for "a queued event arrived"; a timer is how an extension waits.
const tickMs = 1000;
// How long after a send Pi may still be starting on it. Before the run starts Pi looks idle, and it can be waiting on another extension or a login refresh.
const graceMs = 60_000;

/** Connects a Pi session to the agent's event queue. */
export default function (pi: ExtensionAPI) {
	// Undefined while the session does not hold its thread, and after shutdown: then nothing is taken from the queue and no input is accepted.
	let queue: Queue | undefined;
	let threadId = "";
	let timer: NodeJS.Timeout | undefined;
	// When events were last taken for sending.
	let sentAt = 0;
	// How many of the session's entries were searched for delivered events. Entries from before this session started belong to earlier deliveries.
	let seen = 0;
	// Whether the run's events are settled: at its first settle, before any turn that another extension continues the run with, such as the context
	// extension's turn to fold. Nothing joins the run after it: what comes in meanwhile starts the next run.
	let settled = false;
	// The time zone for the time shown on events: `agentx.timezone` in the agent's .pi/settings.json, or the machine's when that is null or missing.
	let timeZone: string | undefined;

	// From then on the session takes nothing from the queue and no input.
	const letGo = () => {
		queue?.close();
		queue = undefined;
	};

	// Pi can end without closing its session: in RPC mode it exits as soon as a write to its output fails, as when the agent's process, which reads it, was
	// killed. Node still runs `exit` listeners, and the queue is synchronous, so what the run held gets another attempt now and the thread is free,
	// not when its lease runs out.
	const onExit = () => {
		if (queue?.inFlight(threadId)) queue.fail(threadId, "The session was closed during the run.");
		queue?.release(threadId);
		letGo();
	};

	// Tells the agent's process, the session's host, which logs it.
	const say = (ctx: ExtensionContext, message: string) => ctx.ui.notify(message, "error");
	// The last trouble said, so one that lasts is said once, not at every tick. Cleared when events go out.
	let trouble: string | undefined;
	const failed = (ctx: ExtensionContext, error: unknown) => {
		const message = `Queued events could not be taken, and the session tries again each second: ${error instanceof Error ? error.message : String(error)}`;
		if (message !== trouble) say(ctx, message);
		trouble = message;
	};

	// Pi starts no run without a model and a login. It would refuse the events and tell only its host, so ask Pi first: then the reason goes on the events.
	const cannotRun = async (ctx: ExtensionContext): Promise<string | undefined> => {
		// With no usable model set, Pi holds a placeholder for one from a provider it does not know.
		if (!ctx.model || !ctx.modelRegistry.getProvider(ctx.model.provider)) {
			return "No model selected. Set defaultProvider and defaultModel in the agent's .pi/settings.json.";
		}
		const login = await ctx.modelRegistry.getApiKeyAndHeaders(ctx.model);
		return login.ok ? undefined : login.error;
	};

	// Takes events off the queue and sends them as one user message: to join the run in progress (`steer`), or to start one.
	// Pi does not tell an extension whether it accepted a send, so what happened shows later: the event gets a session entry, or it does not.
	const deliver = async (ctx: ExtensionContext, steer: boolean) => {
		const batch = queue?.claim(threadId, steer) ?? [];
		if (batch.length === 0) return;
		sentAt = Date.now();
		// Nobody is there to choose a model or log in: the events fail, with the reason.
		const refusal = steer ? undefined : await cannotRun(ctx);
		if (refusal !== undefined) return queue?.fail(threadId, refusal);
		// "steer" joins a run in progress and starts one when Pi is idle.
		pi.sendUserMessage(render(batch, timeZone), { deliverAs: "steer" });
		trouble = undefined;
	};

	// Two processes writing one session split the conversation in two, so a session that does not hold its thread has nothing to do and ends.
	const refuse = (ctx: ExtensionContext) => {
		say(ctx, `Thread "${threadId}" is running in another process, so this session ends.`);
		ctx.shutdown();
	};

	// Whether the session still holds its thread, renewing the lease when it is due. A holder loses it only when it was paused or blocked for longer
	// than a lease lasts and another process took the thread. Then its run in progress stops at once, so two processes never write one conversation;
	// its events in flight are the new holder's to try again.
	const holds = (ctx: ExtensionContext): boolean => {
		if (!queue) return false;
		if (queue.renew(threadId)) return true;
		letGo();
		if (!ctx.isIdle()) ctx.abort();
		refuse(ctx);
		return false;
	};

	const tick = (ctx: ExtensionContext) => {
		let idle: boolean;
		try {
			idle = ctx.isIdle();
		} catch {
			// The session was closed without a shutdown event; its context throws from then on.
			clearInterval(timer);
			return;
		}
		try {
			if (!holds(ctx) || !queue || !idle) return;
			// Sent, not settled, and Pi is idle: the event is on its way in, or Pi did not take it, for example because another extension swallowed it.
			// After the grace it gets another attempt.
			if (queue.inFlight(threadId)) {
				if (Date.now() - sentAt < graceMs) return;
				queue.fail(threadId, "Pi did not take the event.");
			}
			// The session leaves when its thread has no work; the agent's process starts another when events arrive. From here on it takes nothing more.
			if (!queue.hasWork(threadId)) {
				clearInterval(timer);
				ctx.shutdown();
				return;
			}
			// Outside an event handler nothing else reports a failure, such as a queue file that stayed locked; the next tick tries again.
			deliver(ctx, false).catch((error: unknown) => failed(ctx, error));
		} catch (error) {
			// The same, for the steps above.
			failed(ctx, error);
		}
	};

	pi.on("session_start", (_event, ctx) => {
		// The thread is the folder that holds the session, storage/sessions/<thread>/.
		threadId = basename(ctx.sessionManager.getSessionDir());
		seen = ctx.sessionManager.getEntries().length;
		const zone = (pi.getSettings() as { agentx?: { timezone?: string | null } }).agentx?.timezone;
		// A zone that Node does not know would fail every delivery.
		timeZone = knownTimeZone(zone);
		if (zone && timeZone === undefined) say(ctx, `Unknown time zone "${zone}" in agentx.timezone of .pi/settings.json, so events show the machine's time. Use a name such as "Asia/Kolkata".`);
		queue = new Queue(ctx.cwd);
		if (!queue.acquire(threadId)) {
			letGo();
			return refuse(ctx);
		}
		process.once("exit", onExit);
	});

	// The session takes events only once every extension has started: Pi sends this right after all `session_start` handlers have finished,
	// so one that awaits work there, such as registering an MCP server after a network call, is done before the first run. It adds no resources.
	pi.on("resources_discover", (_event, ctx) => {
		if (!queue || timer) return;
		timer = setInterval(tick, tickMs, ctx);
		// The timer must not keep a session that has closed alive.
		timer.unref();
	});

	// Records which session entry each delivered event became. Pi saves a user message after its own events;
	// by the next model call, which this event precedes, it has its entry. The event's id is in its text.
	pi.on("context", (_event, ctx) => {
		// Before each model call: a session that resumed after losing its thread stops here, not at the next tick.
		if (!holds(ctx)) return;
		const entries = ctx.sessionManager.getEntries();
		for (const entry of entries.slice(seen)) {
			if (entry.type !== "message" || entry.message.role !== "user") continue;
			const { content } = entry.message;
			const ids = eventIds(typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join("\n"));
			if (ids.length > 0) queue?.delivered(threadId, ids, entry.id);
		}
		seen = entries.length;
	});

	// A steer sent here enters the run before the next model call, also after the last turn, which then is not the last.
	// Not when the run is being aborted: Pi would save the message and never show it to the model.
	pi.on("turn_end", async (event, ctx) => {
		if (!holds(ctx)) return;
		if (event.outcome === "completed" && !ctx.signal?.aborted && !settled) await deliver(ctx, true);
	});

	// The run is over but for turns that other extensions may add: its events are settled now, done or failed as Pi judged it. Not sent for an aborted run.
	// One still on its way into Pi is settled by the run it starts or joins.
	pi.on("agent_before_settle", (event, ctx) => {
		if (settled) return;
		settled = true;
		const last = ctx.sessionManager.getLeafEntry();
		const reason = last?.type === "message" && last.message.role === "assistant" ? last.message.errorMessage : undefined;
		queue?.settle(threadId, event.outcome === "error" ? (reason ?? "The run failed.") : undefined);
	});

	// Settles the events of an aborted run, which has no settle before.
	pi.on("agent_settled", (event) => {
		// Nobody is there to abort a run. What aborts it is Pi closing the session, when the agent's process stops or dies or the process is told to end.
		if (!settled && event.aborted) queue?.fail(threadId, "The session was closed during the run.");
		else if (!settled) queue?.settle(threadId);
		settled = false;
	});

	pi.on("session_shutdown", () => {
		clearInterval(timer);
		process.off("exit", onExit);
		queue?.release(threadId);
		letGo();
	});
}
