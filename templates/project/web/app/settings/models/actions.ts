"use server";
// Settings › Models' changes, each a call to agentx serve, which holds the project's logins and its models. A server action is a public endpoint,
// so each checks for an admin itself.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "../../../lib/access.ts";
import { CoordinatorError, callCoordinator, getFromCoordinator } from "../../../lib/coordinator.ts";
import type { ActionResult, SignIn, SignInMethod } from "./models.ts";

// Runs a call of agentx serve, answering its error as the action's, so the page shows it.
async function attempt(call: () => Promise<ActionResult>): Promise<ActionResult> {
	await requireAdmin();
	try {
		return await call();
	} catch (error) {
		return { error: error instanceof CoordinatorError ? error.reason : (error as Error).message };
	}
}

/** Starts signing in to `provider` with `method`. */
export async function startSignIn(provider: string, method: SignInMethod): Promise<ActionResult> {
	return attempt(async () => over(await callCoordinator<SignIn>("models/sign-in", { provider, method })));
}

/** The sign-in as it is now. */
export async function readSignIn(): Promise<ActionResult> {
	return attempt(async () => over(await getFromCoordinator<SignIn | null>("models/sign-in")));
}

/** Answers what the sign-in waits for. */
export async function answerSignIn(prompt: number, value: string): Promise<ActionResult> {
	return attempt(async () => over(await callCoordinator<SignIn>("models/sign-in/answer", { prompt, value })));
}

/** Stops the sign-in. */
export async function cancelSignIn(): Promise<ActionResult> {
	return attempt(async () => over(await callCoordinator<SignIn | null>("models/sign-in/cancel", {})));
}

// The sign-in; once it is over, the page is read again, for the provider it signed in to.
function over(signIn: SignIn | null): ActionResult {
	if (signIn?.status !== "running") revalidatePath("/settings/models");
	return { signIn };
}

/** Removes the project's login to `provider`. */
export async function signOut(provider: string): Promise<ActionResult> {
	return change("models/sign-out", { provider });
}

/** Enables `model`, `<provider>/<model id>`, adding an id the provider does not list. */
export async function enableModel(model: string): Promise<ActionResult> {
	return change("models/enable", { model });
}

/** Disables `model`. */
export async function disableModel(model: string): Promise<ActionResult> {
	return change("models/disable", { model });
}

/** Makes `model` the default. */
export async function makeDefault(model: string): Promise<ActionResult> {
	return change("models/default", { model });
}

// A change, after which the page is read again.
function change(route: string, body: object): Promise<ActionResult> {
	return attempt(async () => {
		await callCoordinator(route, body);
		revalidatePath("/settings/models");
		return {};
	});
}
