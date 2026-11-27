// Coordinator: the one always-running process of a project, which `agentx serve` starts. It runs every agent with an AgentManager, and the services:
// the core ones, the relay that delivers between agents and the scheduler, the optional ones agentx.json turns on (services/), and the project's own
// in agent-x/services/, which agentx.json turns on too (project-services.ts). It owns the API server:
// its own routes, which control the agents, and each service's routes under /services/<name>/. With a person's `agentx event deliver`, it is the only
// way into an agent from outside it, and its agent routes are an agent's way to the services: at each start it makes every agent a token of its own.

import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withEnvFile } from "../agent-runtime/agent-env.js";
import { type Connection, connectionFile } from "../agent-runtime/coordinator-call.js";
import { agentFolders, agentIn, configFile, projectConfig, publicUrl } from "../agent-runtime/project-config.js";
import { centralStorage, ensureStorage, storageProblem } from "../agent-runtime/storage.js";
import { AgentManager } from "./agent-manager.js";
import { deliverTo } from "./deliver-event.js";
import { type AgentRequest, type ApiResponse, ApiServer, type Route } from "./api-server.js";
import { nameRule } from "../agent-runtime/events/queue.js";
import { loadProjectService, projectServices } from "./project-services.js";
import { projectSecrets } from "./secret-store.js";
import { agentVariable, isSecret, type ServiceAgent, type ServiceContext } from "./service.js";
import { ServiceRunner } from "./service-runner.js";
import { SecretsService } from "./services/secrets/secrets.js";
import { coreServices, optionalServices, type ServiceClass } from "./services/services.js";

/** Runs the agents and the services of the project's `agent-x/` directory, and serves on `host`:`port`. */
export class Coordinator {
	readonly agents: AgentManager[];
	// The services that start, chosen once, at start or when asked what they need.
	private chosen: Promise<ServiceRunner[]> | undefined;
	private services: ServiceRunner[] = [];
	private readonly serviceConfig: Record<string, unknown>;
	private readonly publicUrl: string | undefined;
	private readonly api = new ApiServer();
	// Every route of the API, the coordinator's and the services', set at start.
	private routes: Route[] = [];
	private stopping: Promise<void> | undefined;
	// The restarts of services whose secret was submitted, one after another.
	private restarting: Promise<void> = Promise.resolve();

	/** `optional` is the optional services there are; a test gives its own. */
	constructor(
		private readonly agentX: string,
		private readonly optional: Record<string, ServiceClass> = optionalServices,
	) {
		const config = projectConfig(agentX);
		// The agents agentx.json lists, found once, so adding one means starting agentx serve again. A folder it does not list is not run.
		const listed = Object.keys(config.agents).sort();
		const folders = agentFolders(agentX);
		for (const name of listed) if (!folders.includes(name)) console.error(`${configFile(agentX)} lists agent "${name}", which has no folder in agents/; it is not run.`);
		for (const name of folders) if (!listed.includes(name)) console.error(`agents/${name} is not listed in ${configFile(agentX)}; it is not run.`);
		const roots = listed.flatMap((name) => agentIn(agentX, name) ?? []).filter((root) => usesCentralStorage(root));
		this.agents = roots.map((root) => new AgentManager(root, centralStorage(root)));

		const { services = {} } = config;
		this.serviceConfig = typeof services === "object" && services !== null && !Array.isArray(services) ? services : {};
		if (this.serviceConfig !== services) console.error(`${configFile(agentX)}: "services" must be an object; no optional service is on.`);
		this.publicUrl = publicUrl(config)?.replace(/\/$/, "");
		if (config.publicUrl !== undefined && typeof config.publicUrl !== "string") console.error(`${configFile(agentX)}: "publicUrl" must be a URL, as text; it is left out.`);
	}

	/** Starts the services, then the API server and the agents; resolves to the address it listens on. */
	async start(host: string, port: number): Promise<string> {
		this.services = await this.servicesToStart();
		const agents = this.serviceAgents();
		// One at a time, in order.
		for (const runner of this.services) {
			// The secrets service asks for the project's own secrets too, which only the coordinator knows.
			if (runner.service instanceof SecretsService) {
				runner.service.project = {
					owner: (name, agent) => this.ownerOf(name, agent),
					missing: () => this.missing(),
					// One at a time, so two secrets submitted together do not start a service twice at once.
					submitted: (name) => void (this.restarting = this.restarting.then(() => this.restartFor(name))),
				};
			}
			await runner.start(this.contextFor(runner));
		}
		this.routes = this.routesNow();
		// The API token is the developer's alone: never one a person submitted through an agent's link.
		const token = withEnvFile(join(this.agentX, ".env")).AGENTX_API_TOKEN || undefined;
		if (token === undefined) console.error("AGENTX_API_TOKEN is not set, in the environment or agent-x/.env: private routes answer 503.");
		// A token per agent, new at each start, so an agent's route knows its caller and one agent cannot call as another.
		const tokens = agents.map((agent) => ({ agent, token: randomBytes(32).toString("hex") }));
		const address = await this.api.listen(host, port, this.routes, token, tokens);
		// The agents are on this host, whichever address the server listens on for others.
		const url = `http://${host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host}:${new URL(address).port}`;
		// Written before the agents start, so their first call finds it; only the agent's own processes read its storage.
		for (const { agent, token } of tokens) writeFileSync(connectionFile(agent.storage), JSON.stringify({ url, token } satisfies Connection), { mode: 0o600 });
		// What a deployment sets in the coordinator's environment for its services stays the coordinator's.
		const secret = (name: string) => name === "AGENTX_API_TOKEN" || this.services.some(({ service }) => (service.secrets ?? []).some((declared) => isSecret(declared, name)));
		for (const agent of this.agents) {
			agent.hidden = secret;
			agent.start();
		}
		return address;
	}

	// The agents as a service knows them.
	private serviceAgents(): ServiceAgent[] {
		return this.agents.map(({ agent, root }) => ({ name: agent, root, storage: centralStorage(root) }));
	}

	// The project's secrets: those people submitted, and those of the environment and agent-x/.env, which win.
	private secretsNow(): NodeJS.Dict<string> {
		const set = Object.entries(withEnvFile(join(this.agentX, ".env"))).filter(([, value]) => value);
		return { ...projectSecrets(join(this.agentX, "storage")), ...Object.fromEntries(set) };
	}

	// What the service of `runner` starts with: of the project's secrets, only its own.
	private contextFor(runner: ServiceRunner): Omit<ServiceContext, "every"> {
		const secrets: Record<string, string> = {};
		const wanted = runner.service.secrets ?? [];
		for (const [key, value] of Object.entries(this.secretsNow())) if (value !== undefined && wanted.some((name) => isSecret(name, key))) secrets[key] = value;
		return {
			config: this.serviceConfig[runner.name] ?? {},
			secrets,
			agents: this.serviceAgents(),
			storage: join(this.agentX, "storage"),
			publicUrl: this.publicUrl,
			stopping: () => this.stopping !== undefined,
			deliver: (agent, event, files = []) => deliverTo(this.agentX, agent, event, { facts: { "agentX-Service": runner.name }, files }),
		};
	}

	// The coordinator's routes and those of the services that are on. An agent's route of a service that is off, or that agentx.json does not turn
	// on, answers why, and what to do about it, so the agent that calls it can ask a person.
	private routesNow(): Route[] {
		const under = (name: string, route: Route) => ({ ...route, path: `services/${name}/${route.path}` });
		const off = (name: string, routes: Route[] = [], why: (agent: string) => string) =>
			routes.filter((route) => route.access === "agent").map((route) => under(name, { ...route, handle: ({ agent }: AgentRequest) => ({ status: 503, body: { error: why(agent.name) } }) }));
		const chosen = this.services.flatMap((runner) =>
			runner.on ? (runner.service.routes ?? []).map((route) => under(runner.name, route)) : off(runner.name, runner.service.routes, (agent) => this.whyOff(runner, agent)),
		);
		const unlisted = Object.entries(this.optional)
			.filter(([name]) => !this.services.some((runner) => runner.name === name))
			.flatMap(([name, Class]) =>
				off(name, new Class().routes, () => `Service "${name}" is not turned on in this project: a person adds "${name}": {} under "services" in agent-x/agentx.json, and starts agentx serve again.`),
			);
		return [...this.ownRoutes(), ...chosen, ...unlisted];
	}

	// Why the service of `runner` is off, for the agent `agent` that calls it, with the secret it lacks that the agent may ask a person for.
	private whyOff(runner: ServiceRunner, agent: string): string {
		const ask = this.missing().find(({ name, service }) => service === runner.name && this.ownerOf(name, agent) === runner.name)?.name;
		const how = ask === undefined || !this.services.some((one) => one.on && one.service instanceof SecretsService) ? "" : ` Ask a person for ${ask}: call the secrets service's request route with {"name": "${ask}", "description": "<what it is, and where to find it>"}.`;
		return `Service "${runner.name}" is off: ${runner.problem ?? "it did not start."}${how}`;
	}

	// The service that declares the secret `name`, when the project has no value for it and the agent `agent` may ask for it: its own of a secret
	// that is one per agent (`NAME_*`), or one of a set the service's config picks from (`NAME_*?`). Not a single secret of a service, such as one
	// every agent's events are checked with, and not another agent's.
	private ownerOf(name: string, agent: string): string | undefined {
		if (this.secretsNow()[name]) return undefined;
		const mayAsk = (secret: string) => (secret.endsWith("*?") ? isSecret(secret, name) : secret.endsWith("*") && name === agentVariable(secret.slice(0, -1), agent));
		return this.services.find(({ service }) => (service.secrets ?? []).some(mayAsk))?.name;
	}

	// The secrets the services need and the project lacks.
	private missing(): { name: string; service: string }[] {
		const set = this.secretsNow();
		const needed = this.services.flatMap(({ name, service }) => this.variablesOf(name, service.secrets ?? []).map(({ variable }) => ({ name: variable, service: name })));
		return needed.filter(({ name }) => !set[name]);
	}

	// Starts the services that declare the secret `name` again, with it, and serves the routes of those that are on now. A failure is logged.
	private async restartFor(name: string): Promise<void> {
		try {
			for (const runner of this.services) {
				if (this.stopping !== undefined || !(runner.service.secrets ?? []).some((secret) => isSecret(secret, name))) continue;
				console.log(`Service "${runner.name}" starts again: its secret ${name} was submitted.`);
				await runner.restart(this.contextFor(runner));
			}
			this.routes = this.routesNow();
			this.api.serve(this.routes);
		} catch (error) {
			console.error(`The services of secret ${name} could not be started again: ${(error as Error).message}`);
		}
	}

	// The variables the service `name` needs by its `secrets`, each with the secret that asks for it, the optional ones left out: one that is one per
	// agent (`name*`) once for each agent the service's config lists under `agents`, or else for every agent the coordinator runs.
	private variablesOf(name: string, secrets: string[]): { secret: string; variable: string }[] {
		const { agents } = (this.serviceConfig[name] ?? {}) as { agents?: unknown };
		const perAgent = typeof agents === "object" && agents !== null && !Array.isArray(agents) ? Object.keys(agents) : this.agents.map((agent) => agent.agent);
		return secrets
			.filter((secret) => !secret.endsWith("?"))
			.flatMap((secret) => (secret.endsWith("*") ? perAgent.map((agent) => agentVariable(secret.slice(0, -1), agent)) : [secret]).map((variable) => ({ secret, variable })));
	}

	/** The secrets the services that would start need, are not optional and no person has submitted, each with its service and its variable. */
	async secretsNeeded(): Promise<{ service: string; secret: string; variable: string }[]> {
		const submitted = projectSecrets(join(this.agentX, "storage"));
		return (await this.servicesToStart())
			.flatMap(({ name, service }) => this.variablesOf(name, service.secrets ?? []).map((needed) => ({ service: name, ...needed })))
			.filter(({ variable }) => !Object.hasOwn(submitted, variable));
	}

	private servicesToStart(): Promise<ServiceRunner[]> {
		this.chosen ??= this.chooseServices();
		return this.chosen;
	}

	// The core services, then the optional ones agentx.json lists, then the project's own it lists, each with its config there. A project's service
	// that cannot be loaded is off, alone.
	private async chooseServices(): Promise<ServiceRunner[]> {
		const builtIn = (name: string) => Object.hasOwn(coreServices, name) || Object.hasOwn(this.optional, name);
		const listed = (name: string) => Object.hasOwn(this.serviceConfig, name);
		const runners = [...Object.entries(coreServices), ...Object.entries(this.optional).filter(([name]) => listed(name))].map(([name, Class]) => new ServiceRunner(name, () => new Class(), new Class()));
		const own = projectServices(this.agentX);
		for (const name of own) {
			if (builtIn(name)) console.error(`agent-x/services/${name} has the name of one of agentx's services; it is not run.`);
			else if (!nameRule.test(name)) console.error(`agent-x/services/${name}: a service's name has only letters, digits and dashes; it is not run.`);
			else if (!listed(name)) console.error(`agent-x/services/${name} is not listed under "services" in ${configFile(this.agentX)}; it is not run.`);
			else {
				try {
					runners.push(new ServiceRunner(name, () => loadProjectService(this.agentX, name), await loadProjectService(this.agentX, name)));
				} catch (error) {
					console.error(`Service "${name}" is off: ${(error as Error).message}`);
				}
			}
		}
		for (const name of Object.keys(this.serviceConfig)) {
			if (!builtIn(name) && !own.includes(name)) console.error(`${configFile(this.agentX)} names service "${name}", which neither agentx nor agent-x/services/ has; it is skipped.`);
		}
		return runners;
	}

	/** The names of the services that started. */
	servicesOn(): string[] {
		return this.services.filter((running) => running.on).map((running) => running.name);
	}

	/**
	 * First call: every agent finishes its running work and stops, while the services go on. With `force`: they stop running work now. Then the
	 * services stop, the last started first, then the API server closes: the agents' calls are answered while they drain. Events that arrive meanwhile
	 * wait in the agents' inboxes.
	 */
	stop(force = false): Promise<void> {
		if (this.stopping !== undefined) {
			if (force) for (const agent of this.agents) void agent.stop(true);
			return this.stopping;
		}
		this.stopping = (async () => {
			await Promise.all(this.agents.map((agent) => agent.stop(force)));
			await this.restarting;
			for (const runner of [...this.services].reverse()) await runner.stop();
			await this.api.close();
			for (const { root } of this.agents) rmSync(connectionFile(centralStorage(root)), { force: true });
		})();
		return this.stopping;
	}

	// The coordinator's own routes: its health, open to the host's health check; the agents, which a person controls through the web app; and the list of every route.
	private ownRoutes(): Route[] {
		return [
			{ method: "GET", path: "health", access: "public", summary: "200 while agentx serve runs.", handle: () => ({ status: 200, body: { ok: true } }) },
			{ method: "GET", path: "agents", summary: "Each agent's state; 503 unless every agent is running or stopped.", handle: () => this.agentStates() },
			{ method: "POST", path: "agents/:agent/start", summary: "Starts a stopped or failed agent.", handle: ({ params }) => this.control(params.agent, (agent) => agent.start()) },
			{ method: "POST", path: "agents/:agent/stop", summary: "Stops an agent once its running work is done.", handle: ({ params }) => this.control(params.agent, (agent) => void agent.stop()) },
			{ method: "POST", path: "agents/:agent/restart", summary: "Stops an agent once its running work is done, then starts it.", handle: ({ params }) => this.control(params.agent, (agent) => agent.restart()) },
			{ method: "GET", path: "routes", summary: "Every route of the API.", handle: () => ({ status: 200, body: { routes: this.routes.map(describe) } }) },
			{
				method: "GET",
				path: "agent/routes",
				access: "agent",
				summary: "The routes an agent may call.",
				handle: () => ({ status: 200, body: { routes: this.agentRoutes() } }),
			},
		];
	}

	// The routes of the services that an agent may call, each as a call names it: the service, then its route. One of a service that is off says so.
	private agentRoutes(): { service: string; route: string; summary: string }[] {
		return this.services.flatMap(({ name, service, on, problem }) =>
			(service.routes ?? []).filter((route) => route.access === "agent").map(({ path, summary }) => ({ service: name, route: path, summary: on ? summary : `Off: ${problem ?? "it did not start."} Call it to see what to do.` })),
		);
	}

	// For a monitor that alerts a person: an agent stopped on purpose is not a fault.
	private agentStates(): ApiResponse {
		const agents = this.agents.map((agent) => agent.status());
		return { status: agents.every((agent) => agent.state === "running" || agent.state === "stopped") ? 200 : 503, body: { agents } };
	}

	// Acts on the agent `name`, and answers with its state, at once: a stop goes on in the background, as the agent drains.
	private control(name: string, act: (agent: AgentManager) => void): ApiResponse {
		const agent = this.agents.find((manager) => manager.agent === name);
		if (agent === undefined) return { status: 404, body: { error: `This project runs no agent "${name}".` } };
		if (this.stopping !== undefined) return { status: 409, body: { error: "agentx serve is stopping." } };
		act(agent);
		return { status: 202, body: agent.status() };
	}
}

// A route as `GET /routes` lists it.
const describe = ({ method, path, access = "private", summary }: Route) => ({ method, path: `/${path}`, access, summary });

// Makes the agent's storage when it is missing, and whether its storage/ is the central folder the coordinator reads. One that is a folder of its own
// is not run: the coordinator would never see its heartbeat.
function usesCentralStorage(root: string): boolean {
	ensureStorage(root);
	const problem = storageProblem(root);
	if (problem !== undefined) console.error(`${problem} The agent is not run.`);
	return problem === undefined;
}
