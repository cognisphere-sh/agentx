// The episode extension, loaded by Pi into every agent: where each of Pi's runs ends, a message that gives the episode's id and the tokens it added to the
// context, which starts no model call by itself. The context extension folds episodes and the memory extension indexes them (episodes.ts).

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { newId } from "../../../../../contract/event-and-inbox.js";
import { endOf, endType, episodesIn, size, tokensOf } from "./episodes.js";

/** Ends each episode with its end message. */
export default function (pi: ExtensionAPI) {
	pi.on("agent_before_settle", (event, ctx) => {
		// The episode in progress is all after the last end message.
		const branch = ctx.sessionManager.getBranch();
		const after = branch.slice(branch.findLastIndex((entry) => endOf(entry) !== undefined) + 1);
		const [episode] = episodesIn(after);
		// None in progress: the run was a fold nudge's turn, after the episode's end.
		if (!episode) return;
		const id = newId();
		// After a compaction inside the episode its last answer read less than its first, so the count is too low: never below 0.
		const tokens = Math.max(0, tokensOf(episode));
		const content = `Episode ${id} ended. It used about ${size(tokens)} tokens of your context.`;
		return { entries: [...event.entries, { type: "custom_message", customType: endType, display: true, content, details: { id, tokens } }] };
	});
}
