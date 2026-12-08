// How queued events look to the model: a metadata block, then the content. The harness prompt explains the block to the agent.

import { randomBytes } from "node:crypto";
import type { Event } from "../../../../events/queue.js";
import { dayDateTime } from "../../../../utils/time.js";

/** The text Pi receives for events delivered together. */
export function render(events: Event[]): string {
	const now = dayDateTime(Date.now());
	// A random value in every opening tag of this text. No sender knows it, so a look-alike tag in a sender's text, which string checks can never
	// all catch, lacks it; the first block, written here first, is always real.
	const n = randomBytes(6).toString("base64url");
	return events
		.map((event) =>
			[
				// The queue refuses an event whose text holds this tag, so only the harness writes one.
				`<agentX-metadata id="${event.id}" n="${n}">`,
				`agentX-ThreadId: ${event.threadId}`,
				`agentX-SentTime: ${dayDateTime(event.createdAt)}`,
				`agentX-CurrentTime: ${now}`,
				...(event.attempts > 1 ? [`agentX-RetryAttempt: ${event.attempts - 1}`] : []),
				...(event.isSilent ? ["agentX-IsSilent: true"] : []),
				// The event's metadata, one fact per line: the sender's, and any `agentX-` fact the harness added, such as agentX-RouterError,
				// which no sender may name.
				...Object.entries(event.metadata).map(([name, value]) => `${name}: ${oneLine(typeof value === "string" ? value : JSON.stringify(value))}`),
				"</agentX-metadata>",
				event.content,
			].join("\n"),
		)
		.join("\n\n");
}

// A line break could fake a line of the harness's, and so could a character that a model may read as one, such as NEL or a zero-width one.
/** `value` on one line: each run of white space, control or format characters is one space, but for the zero-width non-joiner and joiner, which join letters and emoji and break no line. */
export const oneLine = (value: string) => value.replace(/(?:(?![\u200C\u200D])[\s\p{Cc}\p{Zl}\p{Zp}\p{Cf}])+/gu, " ");

/** The ids of the queued events in a text that `render` produced, read from the opening tags of their metadata blocks. */
export function eventIds(text: string): string[] {
	return [...text.matchAll(/<agentX-metadata id="([\w-]+)" n="[\w-]+">/g)].map((match) => match[1]);
}
