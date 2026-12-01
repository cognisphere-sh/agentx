// The event queue extension, loaded by Pi into every agent session: it takes the thread's events off the queue, sends them into the session,
// records the session entry each one became, and settles them when the run ends. While the session is open it holds the thread's lease,
// so no other process runs the same conversation, and it ends the session when the thread has no work.

import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Queue } from "../../../../events/queue.js";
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

	// From then on the session takes nothing from the queue and no input.
	const letGo = () => {
		queue?.close();
		queue = undefined;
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
		pi.sendUserMessage(render(batch), { deliverAs: "steer" });
	};

	// Two processes writing one session split the conversation in two, so a session that does not hold its thread has nothing to do and ends.
	// The agent's process, the session's host, logs why.
	const refuse = (ctx: ExtensionContext) => {
		ctx.ui.notify(`Thread "${threadId}" is running in another process, so this session ends.`, "error");
		ctx.shutdown();
	};

	// Nothing catches an error of the queue here, such as a file that stayed locked: it ends Pi, and the runner gives the events another attempt and starts the thread again.
	const tick = (ctx: ExtensionContext) => {
		if (!queue) return;
		// The lease is renewed when it is due, during a run too. A holder loses it only when it was paused or blocked for longer than a lease lasts
		// and another process took the thread. Then its run in progress stops at once, so two processes never write one conversation;
		// its events in flight are the new holder's to try again.
		if (!queue.renew(threadId)) {
			letGo();
			if (!ctx.isIdle()) ctx.abort();
			return refuse(ctx);
		}
		if (!ctx.isIdle()) return;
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
		// Not awaited and not caught: a failure here ends Pi too.
		deliver(ctx, false);
	};

	pi.on("session_start", (_event, ctx) => {
		// The thread is the folder that holds the session, storage/sessions/<thread>/.
		threadId = basename(ctx.sessionManager.getSessionDir());
		seen = ctx.sessionManager.getEntries().length;
		queue = new Queue(ctx.cwd);
		if (!queue.acquire(threadId)) {
			letGo();
			return refuse(ctx);
		}
		// Pi can end without closing its session: on an error nothing catches, and in RPC mode as soon as a write to its output fails, as when
		// the agent's process, which reads it, was killed. Node still runs `exit` listeners, and the queue is synchronous, so the thread is free now,
		// not when its lease runs out. Whoever takes it next ends the attempt of the events left in flight, once.
		process.once("exit", () => queue?.release(threadId));
	});

	// The session takes events only once every extension has started: Pi sends this right after all `session_start` handlers have finished.
	// An agent's own extensions load after the package and may await there, such as to register an MCP server after a network call;
	// they are done before the first run. It adds no resources.
	pi.on("resources_discover", (_event, ctx) => {
		if (queue) timer = setInterval(tick, tickMs, ctx);
	});

	// Records which session entry each delivered event became. Pi saves a user message after its own events;
	// by the next model call, which this event precedes, it has its entry. The event's id is in its text.
	pi.on("context", (_event, ctx) => {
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
		if (event.outcome === "completed" && !ctx.signal?.aborted) await deliver(ctx, true);
	});

	// The run is over but for turns that other extensions may add, and Pi sends this again after each of those: the events the model has seen
	// are settled now, done or failed as Pi judged it. Not sent for an aborted run. One still on its way into Pi is settled by the run it starts or joins.
	pi.on("agent_before_settle", (event, ctx) => {
		const last = ctx.sessionManager.getLeafEntry();
		const reason = last?.type === "message" && last.message.role === "assistant" ? last.message.errorMessage : undefined;
		queue?.settle(threadId, event.outcome === "error" ? (reason ?? "The run failed.") : undefined);
	});

	// An aborted run has no settle before: its events get another attempt. What aborts a run is Pi closing the session, when the agent's process
	// stops or dies or the process is told to end, or an extension. Any other run was settled before, unless Pi's own loop broke: then what the model saw is done.
	pi.on("agent_settled", (event) => {
		if (event.aborted) queue?.fail(threadId, "The session was closed during the run.");
		else queue?.settle(threadId);
	});

	pi.on("session_shutdown", () => {
		clearInterval(timer);
		queue?.release(threadId);
		letGo();
	});
}
