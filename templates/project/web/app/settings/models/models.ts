// What agentx serve's routes for Settings › Models answer, in a plain module so the page, its actions and its client parts share it.

import type { FormState } from "../../../lib/form.ts";

/** How a provider is signed in to: with an account, or with a key. */
export type SignInMethod = "oauth" | "api_key";

/** A provider Pi signs in to. */
export type Provider = {
	id: string;
	name: string;
	/** How the project is signed in to it; null when it is not. */
	signedIn: SignInMethod | null;
	/** The label of its sign-in with an account, when it has one. */
	account?: string;
	/** The label of its key, when it takes one. */
	key?: string;
	/** Its models: those Pi lists and those added. */
	models: { id: string; name: string }[];
};

/** A step Pi shows during a sign-in. */
export type SignInStep =
	| { type: "info"; message: string; links?: { url: string; label?: string }[] }
	| { type: "auth_url"; url: string; instructions?: string }
	| { type: "device_code"; userCode: string; verificationUri: string }
	| { type: "progress"; message: string };

/** What Pi waits for during a sign-in. */
export type SignInPrompt = { id: number; message: string; placeholder?: string } & (
	| { type: "text" | "secret" | "manual_code" }
	| { type: "select"; options: { id: string; label: string; description?: string }[] }
);

/** A sign-in, the one running or the last. */
export type SignIn = {
	provider: string;
	method: SignInMethod;
	status: "running" | "done" | "failed" | "cancelled";
	steps: SignInStep[];
	prompt?: SignInPrompt;
	error?: string;
};

/** The providers, the models the project enables with its default, and the sign-in. */
export type ModelsState = { providers: Provider[]; enabled: string[]; default: string | null; signIn: SignIn | null };

/** What an action answers: the sign-in when it has one, or why it failed. */
export type ActionResult = FormState & { signIn?: SignIn | null };
