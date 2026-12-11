// Settings › Models: the project's logins to model providers, which every agent uses, and the models agents may run on, with the default: a
// card per provider, which opens to its models.
import type { Metadata } from "next";
import { requireAdmin } from "../../../lib/access.ts";
import { CoordinatorError, getFromCoordinator } from "../../../lib/coordinator.ts";
import { DefaultModel } from "./default-model.tsx";
import type { ModelsState } from "./models.ts";
import { Providers } from "./providers.tsx";

/** The tab's title. */
export const metadata: Metadata = { title: "Models" };

/** The default model, then a card per provider with its models; or why agentx serve could not say. */
export default async function ModelsPage() {
	await requireAdmin();
	let state: ModelsState;
	try {
		state = await getFromCoordinator<ModelsState>("models");
	} catch (error) {
		return (
			<>
				<Head />
				<p className="alert" role="alert">
					{error instanceof CoordinatorError ? error.reason : (error as Error).message}
				</p>
			</>
		);
	}
	return (
		<>
			<Head />
			<div className="stack">
				<DefaultModel providers={state.providers} enabled={state.enabled} fallback={state.default} />
				<Providers providers={state.providers} enabled={state.enabled} fallback={state.default} signIn={state.signIn} />
			</div>
		</>
	);
}

function Head() {
	return (
		<div className="page-head">
			<div>
				<h1 className="title-lg">Models</h1>
				<p className="caption">
					The project's logins, which every agent uses, and the models agents may run on. An agent names its own model; one the project does not
					enable runs on the default.
				</p>
			</div>
		</div>
	);
}
