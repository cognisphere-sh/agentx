"use client";
// An agent's page in a sandboxed frame: it grows with the page, follows the app's light or dark, and carries the page's calls to
// /api/pages/<id>/webhook. Without allow-same-origin the frame's scripts cannot read the app's cookies or call the app as the viewer.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { shownTheme, subscribeTheme } from "./theme-toggle.tsx";

type Message = { agentx?: unknown; id?: unknown; name?: unknown; data?: unknown; form?: unknown; height?: unknown };

// A form's entries as the frame posts them: each a field's name and its text or file.
function formOf(entries: unknown): FormData | undefined {
	if (!Array.isArray(entries)) return undefined;
	const form = new FormData();
	for (const entry of entries) {
		if (!Array.isArray(entry) || typeof entry[0] !== "string" || !(typeof entry[1] === "string" || entry[1] instanceof File)) return undefined;
		form.append(entry[0], entry[1]);
	}
	return form;
}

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

		async function callWebhook(id: unknown, name: unknown, data: unknown, entries: unknown) {
			let reply: { ok?: boolean; event?: string; status?: number; answer?: unknown; error?: string };
			let form: FormData | undefined;
			if (entries !== undefined) {
				form = formOf(entries);
				if (!form) return post({ agentx: "answer", id, ok: false, error: "The form's fields are not text and files." });
			}
			try {
				// A form as multipart, which the browser makes with its files; anything else as JSON.
				const response = await fetch(`/api/pages/${encodeURIComponent(pageId)}/webhook${form ? `?name=${encodeURIComponent(String(name))}` : ""}`, {
					method: "POST",
					...(form ? { body: form } : { headers: { "content-type": "application/json" }, body: JSON.stringify({ name, data }) }),
				});
				reply = (await response.json().catch(() => ({ error: `The app answered ${response.status}.` }))) as typeof reply;
			} catch {
				reply = { error: "The app could not be reached. Check your connection and try again." };
			}
			post(reply.ok ? { agentx: "answer", id, ok: true, event: reply.event, status: reply.status, answer: reply.answer } : { agentx: "answer", id, ok: false, error: reply.error ?? "The call failed." });
		}

		// Only the frame's own window is listened to: another window's message, even of the same shape, is not the page's.
		function onMessage(event: MessageEvent) {
			if (event.source !== ref.current?.contentWindow || typeof event.data !== "object" || event.data === null) return;
			const message = event.data as Message;
			if (message.agentx === "ready") postTheme();
			if (message.agentx === "height" && typeof message.height === "number") setHeight(Math.min(Math.max(message.height, 120), 100_000));
			if (message.agentx === "webhook") void callWebhook(message.id, message.name, message.data, message.form);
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
