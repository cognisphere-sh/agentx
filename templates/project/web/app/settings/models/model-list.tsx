"use client";
// A provider's models, opened in its card: a search, and a box to tick for each model the project enables, in a list that scrolls. The default
// cannot be unticked. An id the provider does not list, such as a new model, is enabled from the search, which adds it on this machine.
import { useState, useTransition } from "react";
import { Status } from "../../../components/form.tsx";
import { disableModel, enableModel } from "./actions.ts";
import type { Provider } from "./models.ts";

/** The list of `provider`'s models, with those of `enabled` ticked. */
export function ModelList({ id, provider, enabled, fallback }: { id: string; provider: Provider; enabled: string[]; fallback: string | null }) {
	const [query, setQuery] = useState("");
	const [error, setError] = useState<string>();
	const [pending, startTransition] = useTransition();
	const full = (model: string) => `${provider.id}/${model}`;
	// Those enabled first; an enabled id this machine does not list, as one added on another, too.
	const listed = new Set(provider.models.map((model) => model.id));
	const extra = enabled.map((model) => model.slice(provider.id.length + 1)).filter((model) => !listed.has(model));
	const all = [...extra.map((model) => ({ id: model, name: model })), ...provider.models].sort((a, b) => Number(enabled.includes(full(b.id))) - Number(enabled.includes(full(a.id))));
	const wanted = query.trim();
	const shown = wanted === "" ? all : all.filter((model) => model.id.toLowerCase().includes(wanted.toLowerCase()) || model.name.toLowerCase().includes(wanted.toLowerCase()));
	const isNew = wanted !== "" && !/\s/.test(wanted) && !all.some((model) => model.id === wanted);

	function change(model: string, on: boolean) {
		startTransition(async () => setError((await (on ? enableModel(full(model)) : disableModel(full(model)))).error));
	}

	return (
		<div className="model-list" id={id}>
			<div className="field">
				<label htmlFor={`${id}-search`} className="sr-only">
					Search {provider.name}'s models
				</label>
				<input id={`${id}-search`} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${all.length} models, or type a new id`} autoComplete="off" spellCheck={false} />
			</div>
			<ul className="model-options" aria-label={`${provider.name}'s models`}>
				{shown.map((model) => {
					const name = full(model.id);
					const isDefault = name === fallback;
					return (
						<li key={model.id}>
							<label className="check">
								<input type="checkbox" checked={enabled.includes(name)} disabled={pending || isDefault} onChange={(event) => change(model.id, event.target.checked)} />
								<span>
									{model.id}
									{model.name !== model.id && <span className="hint">{model.name}</span>}
								</span>
								{isDefault && <span className="pill accent">Default</span>}
							</label>
						</li>
					);
				})}
				{shown.length === 0 && !isNew && <li className="caption">No model matches.</li>}
			</ul>
			{isNew && (
				<button type="button" className="button small" disabled={pending} onClick={() => change(wanted, true)}>
					Enable {wanted}, a model {provider.name} does not list
				</button>
			)}
			<Status state={{ error }} />
		</div>
	);
}
