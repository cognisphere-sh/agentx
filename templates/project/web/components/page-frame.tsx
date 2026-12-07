"use client";
// An agent's page in a sandboxed frame: it grows with the page, follows the app's light or dark, and carries the page's calls to
// /api/pages/<id>/webhook. Without allow-same-origin the frame's scripts cannot read the app's cookies or call the app as the viewer.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { shownTheme, subscribeTheme } from "./theme-toggle.tsx";

type Message = { agentx?: unknown; id?: unknown; name?: unknown; data?: unknown; height?: unknown };

// The shell's frame-src header, which keeps the frame from going elsewhere, comes with the document. A page reached by a link
// within the app is in a document loaded at another path, without it: such a page is loaded anew instead of shown.
function loadedAtPages(): boolean {
	const entry = performance.getEntriesByType("navigation")[0];
	return entry !== undefined && new URL(entry.name).pathname.startsWith("/pages/");
}

function noChanges(): () => void {
	return () => {};
}

/** The frame of the page of this id, showing doc, the document lib/page-document.ts made. */
export function PageFrame({ pageId, title, doc }: { pageId: string; title: string; doc: string }) {
	const ref = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState(480);
	// The server renders only a document's first load, which is at /pages/.
	const guarded = useSyncExternalStore(noChanges, loadedAtPages, () => true);

	useEffect(() => {
		if (!guarded) window.location.reload();
	}, [guarded]);

	useEffect(() => {
		const post = (message: object) => ref.current?.contentWindow?.postMessage(message, "*");
		const postTheme = () => post({ agentx: "theme", theme: shownTheme() });

		async function callWebhook(id: unknown, name: unknown, data: unknown) {
			let reply: { ok?: boolean; event?: string; error?: string };
			try {
				const response = await fetch(`/api/pages/${encodeURIComponent(pageId)}/webhook`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name, data }),
				});
				reply = (await response.json().catch(() => ({ error: `The app answered ${response.status}.` }))) as typeof reply;
			} catch {
				reply = { error: "The app could not be reached. Check your connection and try again." };
			}
			post(reply.ok ? { agentx: "answer", id, ok: true, event: reply.event } : { agentx: "answer", id, ok: false, error: reply.error ?? "The call failed." });
		}

		// Only the frame's own window is listened to: another window's message, even of the same shape, is not the page's.
		function onMessage(event: MessageEvent) {
			if (event.source !== ref.current?.contentWindow || typeof event.data !== "object" || event.data === null) return;
			const message = event.data as Message;
			if (message.agentx === "ready") postTheme();
			if (message.agentx === "height" && typeof message.height === "number") setHeight(Math.min(Math.max(message.height, 120), 100_000));
			if (message.agentx === "webhook") void callWebhook(message.id, message.name, message.data);
		}

		addEventListener("message", onMessage);
		// The frame's document starts in the theme of the page's first load (lib/page-document.ts). A page shown again from the
		// router's cache, as after Back, may show another since: the frame gets the one shown when it says ready, or now, should it
		// have said so before this ran; and each change after. The bridge holds the page's calls until this first message, which
		// comes only once this listens.
		postTheme();
		const stop = subscribeTheme(postTheme);
		return () => {
			removeEventListener("message", onMessage);
			stop();
		};
	}, [pageId]);

	if (!guarded) return null;
	return <iframe ref={ref} className="page-frame" title={title} sandbox="allow-scripts allow-forms" srcDoc={doc} style={{ height }} />;
}
