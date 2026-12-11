// The coordinator's private routes for the web app's Settings › Models: the providers and the project's logins, a sign-in (model-sign-in.ts), signing
// out, and the models the project enables with its default (project-models.ts). A change to the models is handed to the coordinator, which gives it
// to every agent.

import { type ProjectModels, splitModel } from "../../contract/agent-config.js";
import { type ApiResponse, jsonBody, refused, type Route } from "../api-server.js";
import { ModelSignIn, type SignInMethod } from "./model-sign-in.js";
import { addModelId, piModels, projectModels, saveProjectModels } from "./project-models.js";

/** A provider Pi signs in to, as Settings lists it. */
interface ProviderEntry {
	id: string;
	name: string;
	/** How the project is signed in to it, in agentx/.pi/auth.json; null when it is not. */
	signedIn: SignInMethod | null;
	/** The label of its sign-in with an account, when it has one. */
	account?: string;
	/** The label of its key, when it takes one. */
	key?: string;
	/** Its models: the ids Pi knows and those added. */
	models: { id: string; name: string }[];
}

// The longest model id a person may add.
const maxIdLength = 200;

/** The routes, below `models/`, for the project in `agentX`; `changed` gets the project's models after each change, once saved. */
export function modelRoutes(agentX: string, changed: (models: ProjectModels) => void): { routes: Route[]; signIn: ModelSignIn } {
	const signIn = new ModelSignIn(agentX);

	// Saves `models` and hands them on, answering them.
	const save = (models: ProjectModels): ApiResponse => {
		saveProjectModels(agentX, models);
		changed(models);
		return { status: 200, body: { enabled: models.enabled, default: models.default } };
	};

	// The model a body names, `<provider>/<model id>`; or why not.
	const modelOf = (body: Buffer): { model: string; provider: string; id: string } | string => {
		const model = jsonBody(body)?.model;
		const parts = typeof model === "string" && !/\s/.test(model) && model.length <= maxIdLength ? splitModel(model) : undefined;
		if (parts === undefined) return `"model" must be "<provider>/<model id>", with no space, ${maxIdLength} characters at most.`;
		return { model: model as string, ...parts };
	};

	const routes: Route[] = [
		{
			method: "GET",
			path: "models",
			summary: "The providers, the project's logins and its models, the enabled ones with the default, and the sign-in.",
			handle: async () => {
				const runtime = await piModels(agentX);
				const stored = new Map((await runtime.listCredentials()).map((credential) => [credential.providerId, credential.type]));
				const providers: ProviderEntry[] = runtime
					.getProviders()
					.filter((provider) => provider.auth.oauth !== undefined || provider.auth.apiKey?.login !== undefined)
					.map((provider) => {
						const signedIn = stored.get(provider.id) ?? null;
						return {
							id: provider.id,
							name: provider.name,
							signedIn,
							account: provider.auth.oauth === undefined ? undefined : (provider.auth.oauth.loginLabel ?? provider.auth.oauth.name),
							key: provider.auth.apiKey?.login === undefined ? undefined : provider.auth.apiKey.name,
							models: runtime.getModels(provider.id).map((model) => ({ id: model.id, name: model.name })),
						};
					});
				const models = projectModels(agentX);
				return { status: 200, body: { providers, enabled: models?.enabled ?? [], default: models?.default ?? null, signIn: signIn.state() ?? null } };
			},
		},
		{
			method: "GET",
			path: "models/sign-in",
			summary: "The sign-in that runs, or the last one; null when none has since agentx serve started.",
			handle: () => ({ status: 200, body: signIn.state() ?? null }),
		},
		{
			method: "POST",
			path: "models/sign-in",
			summary: "Starts signing the project in to a provider: { provider, method: oauth | api_key }. Cancels one that runs.",
			handle: async ({ body }) => {
				const { provider, method } = jsonBody(body) ?? {};
				if (method !== "oauth" && method !== "api_key") return refused(`"method" must be "oauth" or "api_key".`);
				const known = typeof provider === "string" ? (await piModels(agentX)).getProvider(provider) : undefined;
				if (known === undefined) return refused(`Pi has no provider ${JSON.stringify(provider)}.`);
				if (method === "oauth" ? known.auth.oauth === undefined : known.auth.apiKey?.login === undefined) return refused(`${known.name} has no sign-in ${method === "oauth" ? "with an account" : "with a key"}.`);
				return { status: 200, body: await signIn.start(known.id, method) };
			},
		},
		{
			method: "POST",
			path: "models/sign-in/answer",
			summary: "Answers the sign-in's question: { prompt, value }.",
			handle: async ({ body }) => {
				const { prompt, value } = jsonBody(body) ?? {};
				if (typeof prompt !== "number" || typeof value !== "string") return refused(`The body is { "prompt": <its id>, "value": "<the answer>" }.`);
				try {
					return { status: 200, body: await signIn.answer(prompt, value) };
				} catch (error) {
					return refused((error as Error).message);
				}
			},
		},
		{
			method: "POST",
			path: "models/sign-in/cancel",
			summary: "Stops the sign-in that runs.",
			handle: () => {
				signIn.cancel();
				return { status: 200, body: signIn.state() ?? null };
			},
		},
		{
			method: "POST",
			path: "models/sign-out",
			summary: "Removes the project's login to a provider: { provider }.",
			handle: async ({ body }) => {
				const { provider } = jsonBody(body) ?? {};
				const runtime = await piModels(agentX);
				if (typeof provider !== "string" || runtime.getProvider(provider) === undefined) return refused(`Pi has no provider ${JSON.stringify(provider)}.`);
				await runtime.logout(provider);
				return { status: 200, body: { ok: true } };
			},
		},
		{
			method: "POST",
			path: "models/enable",
			summary: "Enables a model: { model: <provider>/<model id> }. An id Pi does not list for the provider is added to agentx/.pi/models.json. The first is the default.",
			handle: async ({ body }) => {
				const asked = modelOf(body);
				if (typeof asked === "string") return refused(asked);
				const runtime = await piModels(agentX);
				if (runtime.getProvider(asked.provider) === undefined) return refused(`Pi has no provider "${asked.provider}".`);
				if (!runtime.getModels(asked.provider).some((model) => model.id === asked.id)) addModelId(agentX, asked.provider, asked.id);
				const models = projectModels(agentX);
				if (models === undefined) return save({ enabled: [asked.model], default: asked.model });
				return save({ enabled: models.enabled.includes(asked.model) ? models.enabled : [...models.enabled, asked.model], default: models.default });
			},
		},
		{
			method: "POST",
			path: "models/disable",
			summary: "Disables a model: { model }. Not the default.",
			handle: async ({ body }) => {
				const asked = modelOf(body);
				if (typeof asked === "string") return refused(asked);
				const models = projectModels(agentX);
				if (models === undefined || !models.enabled.includes(asked.model)) return refused(`${asked.model} is not enabled.`);
				if (models.default === asked.model) return refused(`${asked.model} is the default: make another model the default first.`);
				return save({ enabled: models.enabled.filter((model) => model !== asked.model), default: models.default });
			},
		},
		{
			method: "POST",
			path: "models/default",
			summary: "Makes an enabled model the default: { model }.",
			handle: async ({ body }) => {
				const asked = modelOf(body);
				if (typeof asked === "string") return refused(asked);
				const models = projectModels(agentX);
				if (models === undefined || !models.enabled.includes(asked.model)) return refused(`${asked.model} is not enabled: enable it first.`);
				return save({ enabled: models.enabled, default: asked.model });
			},
		},
	];
	return { routes, signIn };
}
