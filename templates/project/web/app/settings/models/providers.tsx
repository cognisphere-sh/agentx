"use client";
// A card per provider Pi signs in to: whether the project is signed in, Sign in or Sign out, the steps of a sign-in that runs, and, opened, its
// models to enable (model-list.tsx). A sign-in is Pi's own, whose steps agentx serve holds while the page polls them and sends the answers; one
// runs at a time.
import { type FormEvent, useEffect, useState, useTransition } from "react";
import { answerSignIn, cancelSignIn, readSignIn, signOut, startSignIn } from "./actions.ts";
import { ModelList } from "./model-list.tsx";
import type { ActionResult, Provider, SignIn, SignInMethod, SignInPrompt, SignInStep } from "./models.ts";

// How often a running sign-in is read again.
const pollMs = 1500;

/** The cards, those signed in to first, with a search when there are many. */
export function Providers({ providers, enabled, fallback, signIn: first }: { providers: Provider[]; enabled: string[]; fallback: string | null; signIn: SignIn | null }) {
	// One that ended is shown where it ended only: agentx serve keeps the last, which a later visit does not need.
	const [signIn, setSignIn] = useState(first?.status === "running" ? first : null);
	const [error, setError] = useState<{ provider: string; text: string }>();
	const [query, setQuery] = useState("");
	const [pending, startTransition] = useTransition();
	const running = signIn?.status === "running";

	useEffect(() => {
		if (!running) return;
		const timer = setInterval(async () => {
			const result = await readSignIn();
			if (result.signIn !== undefined) setSignIn(result.signIn);
		}, pollMs);
		return () => clearInterval(timer);
	}, [running]);

	// Runs an action for `provider`, keeping the sign-in it answers, or its error; with `forget`, dropping the provider's sign-in that ended.
	function run(provider: string, action: () => Promise<ActionResult>, forget = false) {
		startTransition(async () => {
			const result = await action();
			setError(result.error === undefined ? undefined : { provider, text: result.error });
			if (result.signIn !== undefined) setSignIn(result.signIn);
			else if (forget) setSignIn((last) => (last?.provider === provider && last.status !== "running" ? null : last));
		});
	}

	const wanted = query.trim().toLowerCase();
	const shown = providers
		.filter((provider) => wanted === "" || provider.name.toLowerCase().includes(wanted) || provider.id.includes(wanted))
		.sort((a, b) => Number(b.signedIn !== null) - Number(a.signedIn !== null));

	return (
		<section className="stack" aria-labelledby="providers">
			<div className="page-head providers-head">
				<div>
					<h2 className="title" id="providers">
						Providers
					</h2>
					<p className="caption">
						{providers.some((provider) => provider.signedIn) ? "Every agent uses the project's logins." : "The project is signed in to no provider yet, so no agent can think."}
					</p>
				</div>
				<div className="field providers-search">
					<label htmlFor="provider-search" className="sr-only">
						Find a provider
					</label>
					<input id="provider-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Find one of ${providers.length} providers`} autoComplete="off" />
				</div>
			</div>
			{shown.map((provider) => (
				<ProviderCard
					key={provider.id}
					provider={provider}
					enabled={enabled.filter((model) => model.startsWith(`${provider.id}/`))}
					fallback={fallback}
					signIn={signIn?.provider === provider.id ? signIn : undefined}
					busy={running && signIn?.provider !== provider.id}
					pending={pending}
					error={error?.provider === provider.id ? error.text : undefined}
					run={(action, forget) => run(provider.id, action, forget)}
				/>
			))}
			{shown.length === 0 && <p className="caption">No provider is named so.</p>}
		</section>
	);
}

// One provider: its status and buttons, its sign-in, and its models when opened.
function ProviderCard({
	provider,
	enabled,
	fallback,
	signIn,
	busy,
	pending,
	error,
	run,
}: {
	provider: Provider;
	enabled: string[];
	fallback: string | null;
	signIn: SignIn | undefined;
	busy: boolean;
	pending: boolean;
	error: string | undefined;
	run: (action: () => Promise<ActionResult>, forget?: boolean) => void;
}) {
	const [open, setOpen] = useState(false);
	const running = signIn?.status === "running";
	const status = provider.signedIn === "oauth" ? "Signed in with an account" : provider.signedIn === "api_key" ? "Signed in with a key" : "Not signed in";
	const start = (method: SignInMethod) => run(() => startSignIn(provider.id, method));
	// Its sign-in's "Signed in." would stay beside "Not signed in".
	const signOutOf = () => run(() => signOut(provider.id), true);

	return (
		<article className="card provider-card" aria-labelledby={`provider-${provider.id}`}>
			<div className="provider-head">
				<div className="provider-name">
					<h3 className="title" id={`provider-${provider.id}`}>
						{provider.name}
					</h3>
					<p className="caption">
						<span className={provider.signedIn ? "pill ok" : "pill"}>{status}</span>
						{enabled.length > 0 && ` ${enabled.length} enabled`}
					</p>
				</div>
				<div className="provider-actions">
					{provider.signedIn ? (
						<button type="button" className="button small danger" disabled={pending || running} onClick={signOutOf}>
							Sign out
						</button>
					) : (
						!running && (
							<>
								{provider.account && (
									<button type="button" className="button small primary" disabled={pending || busy} onClick={() => start("oauth")}>
										{provider.account}
									</button>
								)}
								{provider.key && (
									<button type="button" className="button small" disabled={pending || busy} onClick={() => start("api_key")}>
										{provider.account ? "Use a key" : "Add a key"}
									</button>
								)}
							</>
						)
					)}
					<button type="button" className="button small" aria-expanded={open} aria-controls={`models-${provider.id}`} onClick={() => setOpen(!open)}>
						{open ? "Hide models" : `Models (${provider.models.length})`}
					</button>
				</div>
			</div>
			{running && <Running signIn={signIn} pending={pending} run={run} />}
			{signIn?.status === "done" && (
				<p className="notice" role="status">
					Signed in.
				</p>
			)}
			{signIn?.status === "failed" && (
				<p className="alert" role="alert">
					The sign-in failed: {signIn.error}
				</p>
			)}
			{signIn?.status === "cancelled" && <p className="caption">The sign-in was cancelled{signIn.error ? `: ${signIn.error}` : "."}</p>}
			{error && (
				<p className="alert" role="alert">
					{error}
				</p>
			)}
			{open && <ModelList id={`models-${provider.id}`} provider={provider} enabled={enabled} fallback={fallback} />}
		</article>
	);
}

// A sign-in that runs: what Pi said to show, what it waits for, and Cancel.
function Running({ signIn, pending, run }: { signIn: SignIn; pending: boolean; run: (action: () => Promise<ActionResult>) => void }) {
	// Of Pi's progress lines, the last says where it is.
	const progress = signIn.steps.findLast((step) => step.type === "progress");
	return (
		<div className="stack sign-in" aria-live="polite">
			{signIn.steps.map((step, i) => (step.type === "progress" ? null : <Step key={i} step={step} />))}
			{progress && <p className="caption">{progress.message}</p>}
			{signIn.prompt && <Prompt key={signIn.prompt.id} prompt={signIn.prompt} pending={pending} answer={(value) => run(() => answerSignIn(signIn.prompt?.id ?? 0, value))} />}
			<div className="actions">
				<button type="button" className="button" disabled={pending} onClick={() => run(cancelSignIn)}>
					Cancel
				</button>
			</div>
		</div>
	);
}

// A step Pi shows: a link to open, a device code, a line.
function Step({ step }: { step: Exclude<SignInStep, { type: "progress" }> }) {
	if (step.type === "auth_url")
		return (
			<p className="caption">
				<a href={step.url} target="_blank" rel="noreferrer">
					Open the sign-in page
				</a>
				{step.instructions ? ` · ${step.instructions}` : ""}
			</p>
		);
	if (step.type === "device_code")
		return (
			<p className="caption">
				Open{" "}
				<a href={step.verificationUri} target="_blank" rel="noreferrer">
					{step.verificationUri}
				</a>{" "}
				and enter the code <b className="device-code">{step.userCode}</b>
			</p>
		);
	return (
		<p className="caption">
			{step.message}
			{step.links?.map((link) => (
				<span key={link.url}>
					{" "}
					<a href={link.url} target="_blank" rel="noreferrer">
						{link.label ?? link.url}
					</a>
				</span>
			))}
		</p>
	);
}

// What Pi waits for: a choice, a key, or text such as the address the browser ended on.
function Prompt({ prompt, pending, answer }: { prompt: SignInPrompt; pending: boolean; answer: (value: string) => void }) {
	const [value, setValue] = useState("");
	if (prompt.type === "select")
		return (
			<fieldset className="choices">
				<legend>{prompt.message}</legend>
				<div className="actions">
					{prompt.options.map((option) => (
						<button key={option.id} type="button" className="button" disabled={pending} onClick={() => answer(option.id)} title={option.description}>
							{option.label}
						</button>
					))}
				</div>
			</fieldset>
		);

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		answer(value);
	}

	return (
		<form className="form" onSubmit={submit}>
			<div className="field">
				<label htmlFor={`answer-${prompt.id}`}>{prompt.message}</label>
				<input
					id={`answer-${prompt.id}`}
					type={prompt.type === "secret" ? "password" : "text"}
					value={value}
					onChange={(event) => setValue(event.target.value)}
					placeholder={prompt.placeholder}
					autoComplete="off"
					required
					aria-describedby={prompt.type === "manual_code" ? `answer-hint-${prompt.id}` : undefined}
				/>
				{prompt.type === "manual_code" && (
					<p className="hint" id={`answer-hint-${prompt.id}`}>
						When agentx runs on a server, the browser ends on a page that does not load: copy its whole address here.
					</p>
				)}
			</div>
			<div className="actions">
				<button type="submit" className="button primary" disabled={pending}>
					{pending ? "Sending…" : prompt.type === "secret" ? "Save" : "Send"}
				</button>
			</div>
		</form>
	);
}
