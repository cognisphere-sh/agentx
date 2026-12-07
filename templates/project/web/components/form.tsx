"use client";
// The parts the Settings forms and the sign-in form share: what an action says back, a list of checkboxes, and sending a form
// that keeps its fields.
import { type FormEvent, type ReactNode, startTransition, useActionState } from "react";
import type { FormState } from "../lib/form.ts";

/** An action's error or what it did, read out when it appears. */
export function Status({ state }: { state: FormState }) {
	if (state.error)
		return (
			<p className="alert" role="alert">
				{state.error}
			</p>
		);
	if (state.done)
		return (
			<p className="notice" role="status">
				{state.done}
			</p>
		);
	return null;
}

/** A choice a form ticks: a user, with their email as detail, a group or an app. */
export type Choice = { id: string; name: string; detail?: string };

/** A box to tick for each choice, sent as name; hint above them, or empty when there are none. */
export function Choices({
	legend,
	name,
	choices,
	checked,
	hint,
	empty,
}: {
	legend: string;
	name: string;
	choices: Choice[];
	checked: string[];
	hint?: ReactNode;
	empty: ReactNode;
}) {
	return (
		<fieldset className="choices">
			<legend>{legend}</legend>
			{hint && <p className="hint">{hint}</p>}
			{choices.length === 0 ? (
				<p className="hint">{empty}</p>
			) : (
				choices.map((choice) => (
					<label className="check" key={choice.id}>
						<input type="checkbox" name={name} value={choice.id} defaultChecked={checked.includes(choice.id)} />
						<span>
							{choice.name}
							{choice.detail && <span className="hint">{choice.detail}</span>}
						</span>
					</label>
				))
			)}
		</fieldset>
	);
}

/** An action's state, a submit handler for the form, and whether it is running. */
export function useFormAction(
	action: (state: FormState, form: FormData) => Promise<FormState>,
): [FormState, (event: FormEvent<HTMLFormElement>) => void, boolean] {
	const [state, formAction, pending] = useActionState(action, {});
	// Called from the form's submit event rather than as its action, which would clear the fields after an error.
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		startTransition(() => formAction(form));
	}
	return [state, submit, pending];
}
