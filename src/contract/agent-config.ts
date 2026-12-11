// agent.json, in an agent's storage: what the coordinator gives the agent, readable by its owner alone. The coordinator writes it when agentx serve starts, before it
// starts the agent, and again when the project's models change (coordinator-runtime/agents/agent-config.ts), and the agent's process reads it
// (agent-runtime/utils/agent-config.ts) and no other config. The rule for which model an agent runs on is here, as the agent applies it and the CLI checks its login.

import { join } from "node:path";

/** The storage of the agent in `agentRoot`: `storage/` in its directory, which holds every file through which it and the coordinator talk. */
export const storageOf = (agentRoot: string) => join(agentRoot, "storage");

/** The file's name, in the agent's storage. */
export const agentConfigFile = "agent.json";

/** What the coordinator gives an agent. */
export interface AgentConfig {
	/** Where the agent reaches the coordinator. */
	url: string;
	/** The agent's own token for it, new at each start of agentx serve. */
	token: string;
	/** The agents it may send events to. */
	canSendTo: { name: string; description: string }[];
	/** The variables of its processes. */
	env: Record<string, string>;
	/** The values its developer set for its system prompt, after its notes, by name. */
	promptVars: Record<string, string>;
	runner: RunnerLimits;
	/** The project's models, from `models` in agentx.json; none when it sets none, and the agent then runs on its own model. Read again at each Pi process's start. */
	models?: ProjectModels;
}

/** The models the project enables, each `<provider>/<model id>`, and the one of them an agent runs on when its own model is not enabled. */
export interface ProjectModels {
	enabled: string[];
	default: string;
}

/** The model an agent runs on, as `<provider>/<model id>`: its own, `own`, when the project enables it or sets no models, else the project's default. */
export function modelToRun(own: string | undefined, models: ProjectModels | undefined): string | undefined {
	if (models === undefined) return own;
	return own !== undefined && models.enabled.includes(own) ? own : models.default;
}

/** A model's provider and id from `<provider>/<model id>`: the id may hold slashes, as OpenRouter's do, and a provider's never does. Undefined when it is not of that form. */
export function splitModel(model: string): { provider: string; id: string } | undefined {
	const slash = model.indexOf("/");
	return slash > 0 && slash < model.length - 1 ? { provider: model.slice(0, slash), id: model.slice(slash + 1) } : undefined;
}

/** Whether `value` is a project's `models`: a list of `<provider>/<model id>`, with no space, and a default that is one of them. */
export function isProjectModels(value: unknown): value is ProjectModels {
	if (typeof value !== "object" || value === null) return false;
	const { enabled, default: fallback } = value as Record<string, unknown>;
	return Array.isArray(enabled) && enabled.every((model) => typeof model === "string" && !/\s/.test(model) && splitModel(model) !== undefined) && typeof fallback === "string" && enabled.includes(fallback);
}

/** The limits of an agent's process. */
export interface RunnerLimits {
	/** Pi threads that run at once. */
	maxThreads: number;
	/** A Pi process that writes nothing this many seconds is stopped. */
	stallSeconds: number;
}
