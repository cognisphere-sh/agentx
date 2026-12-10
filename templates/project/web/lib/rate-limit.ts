// A count of calls per key in a fixed window, in this process's memory: enough for one web app on one machine.

type Window = { start: number; count: number };

const cache = globalThis as typeof globalThis & { rateWindows?: Map<string, Window> };
// Kept on globalThis, as next dev evaluates this file again on each reload.
const windows = (cache.rateWindows ??= new Map());
let lastSweep = 0;

/** The client's address: Caddy's X-Forwarded-For, whose first entry is the client; "unknown" without it. */
export function clientAddress(headers: Headers): string {
	return headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

/** Counts a call of this key, and answers whether it is over the limit of calls per window. */
export function overLimit(key: string, limit: number, windowMs: number): boolean {
	const now = Date.now();
	// Windows that ended are dropped, at most once a window, so the map stays about as small as the keys of the last window.
	if (windows.size > 10_000 && now - lastSweep >= windowMs) {
		lastSweep = now;
		for (const [k, w] of windows) if (now - w.start >= windowMs) windows.delete(k);
	}
	const window = windows.get(key);
	if (!window || now - window.start >= windowMs) {
		windows.set(key, { start: now, count: 1 });
		return false;
	}
	window.count++;
	return window.count > limit;
}
