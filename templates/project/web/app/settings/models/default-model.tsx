"use client";
// The default model: one of those enabled, on which an agent runs when the project does not enable its own.
import { useState, useTransition } from "react";
import { Status } from "../../../components/form.tsx";
import { makeDefault } from "./actions.ts";
import type { Provider } from "./models.ts";

/** A choice of the enabled models, each named with its provider and marked when its provider has no login. */
export function DefaultModel({ providers, enabled, fallback }: { providers: Provider[]; enabled: string[]; fallback: string | null }) {
	const [error, setError] = useState<string>();
	const [pending, startTransition] = useTransition();
	const label = (model: string) => {
		const slash = model.indexOf("/");
		const provider = providers.find((one) => one.id === model.slice(0, slash));
		return `${model.slice(slash + 1)} · ${provider?.name ?? model.slice(0, slash)}${provider?.signedIn ? "" : " (no login)"}`;
	};

	return (
		<section className="card stack" aria-labelledby="default-model">
			<div>
				<h2 className="title" id="default-model">
					Default model
				</h2>
				<p className="caption">
					{fallback === null
						? "No model is enabled, so each agent runs on its own. Enable models in a provider below: the first is the default."
						: `An agent whose own model is not one of the ${enabled.length} enabled runs on this one. A change reaches each agent's next session, and is saved in agentx.json: on a server, commit it.`}
				</p>
			</div>
			{fallback !== null && (
				<div className="field">
					<label htmlFor="default-model-choice" className="sr-only">
						Default model
					</label>
					<select
						id="default-model-choice"
						value={fallback}
						disabled={pending}
						onChange={(event) => {
							const model = event.target.value;
							startTransition(async () => setError((await makeDefault(model)).error));
						}}
					>
						{enabled.map((model) => (
							<option key={model} value={model}>
								{label(model)}
							</option>
						))}
					</select>
				</div>
			)}
			<Status state={{ error }} />
		</section>
	);
}
