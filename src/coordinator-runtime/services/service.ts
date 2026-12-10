// A coordinator service: a part of `agentx serve` besides running the agents, such as the relay between agents or the scheduler. Each one is set up in
// onStart, polls with `context.every`, declares its API in `routes`, served under /services/<name>/, and stops in onStop, after the agents have stopped. Its config
// is its entry in agentx.json, whose "$NAME" values, its secrets among them, come from the environment or agentx/.env.

import type { ServiceAgent } from "../agents/agent.js";
import type { EventFile } from "../agents/deliver-event.js";
import type { NewEvent } from "../../contract/event-and-inbox.js";
import type { Route } from "../api-server.js";

/** What a service is given at start. */
export interface ServiceContext {
	/**
	 * Its config, `services.<name>` in agentx.json with `agents`, each agent's block for it, `agents.<agent>.services.<name>`; `{}` when `services` does
	 * not list it. Each "$NAME" in it has its value: from the coordinator's environment, or `agentx/.env`. One without a value is left out. The service checks it.
	 */
	config: unknown;
	/** The agents the coordinator runs. */
	agents: ServiceAgent[];
	/** The project's central storage folder, `agentx/storage/`, where a service keeps what is the project's, in a file whose name starts with a dot. */
	storage: string;
	/**
	 * The web app's database when it is Postgres: its postgres:// URL, `database` in agentx.json, password and all; undefined for the SQLite file. Given
	 * to agentx's own services only, such as db and pages, never to a project's.
	 */
	database?: string;
	/** The web app's address on this machine, `http://127.0.0.1:<ports.web>`. */
	webUrl: string;
	/** The secret the web app takes from the coordinator, new at each start, as in .api.json. Given to agentx's own services only, such as api. */
	webSecret?: string;
	/** The project's public address, `publicUrl` in agentx.json: the web app's, as a page's link. */
	publicUrl?: string;
	/** The public address of the service's own routes, `<publicUrl>/agentx/services/<name>`, for a service that tells an external service where to send; with `publicUrl` only. */
	routesUrl?: string;
	/** Whether the coordinator is stopping: the agents drain, and the services still run. */
	stopping(): boolean;
	/**
	 * Delivers `event` into the inbox of the agent `agent`, with `agentX-Service: <the service's name>`, so no sender can claim a service sent it, and
	 * returns its id. Its key is the service's own id for what it delivers, such as a webhook's delivery id, so the same one delivered again is one event.
	 * `files` go into the event's folder: a path is copied, and a name with its content, such as a download or a webhook's body, is written there with no
	 * temporary file. Throws when the project has no such agent, or the event is refused.
	 */
	deliver(agent: string, event: NewEvent & { key: string }, files?: EventFile[], sentAt?: number): string;
	/** Runs `work` every `ms` until the service stops. Never two runs at once; a failure is logged, and the next run goes on. */
	every(ms: number, work: () => void | Promise<void>): void;
}

/**
 * The shape of every service: agentx's own and the project's, which its developer writes in `agentx/services/<name>/index.ts` with
 * `export default class implements ServiceDefinition`. Each member may be left out.
 */
export interface ServiceDefinition {
	/** Its routes, below `/services/<name>/`, served while it is on. */
	routes?: Route[];
	/** Sets it up; a throw leaves it off. */
	onStart?(context: ServiceContext): void | Promise<void>;
	/** Runs once its polling has ended, after the agents have stopped. */
	onStop?(): void | Promise<void>;
}

/** A part of the coordinator that ships with agentx, in a folder of its own under services/. Each hook may be left out. */
export abstract class Service implements ServiceDefinition {
	/** Its API contract: each route, with its path below `/services/<name>/`, who may call it, and its handler. Served only while the service is on. */
	readonly routes: Route[] = [];

	/** Sets the service up: checks its config, and starts its polling. A throw leaves it off; the coordinator goes on. */
	onStart(_context: ServiceContext): void | Promise<void> {}

	/** Runs once the service's polling has ended, after the agents have stopped. */
	onStop(): void | Promise<void> {}
}

/** Runs `work` for each agent. A failure is logged for that agent, and the others go on. */
export function forEachAgent<Agent extends { name: string }>(agents: Agent[], failed: string, work: (agent: Agent) => void): void {
	for (const agent of agents) {
		try {
			work(agent);
		} catch (error) {
			console.error(`${agent.name}: ${failed}: ${(error as Error).message}`);
		}
	}
}
