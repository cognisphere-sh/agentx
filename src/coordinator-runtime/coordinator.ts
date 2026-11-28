// Coordinator: the one always-running process of a project, which `agentx serve` starts. It runs every agent with an AgentManager, and the services:
// agentx's, such as the relay that delivers between agents and the scheduler, always on (services/), and the project's own in agentx/services/,
// which agentx.json turns on (project-services.ts). Each one's config is its entry in agentx.json, with its "$NAME" values (config-values.ts). It
// owns the API server: its own routes, which control the agents, and each service's routes under /services/<name>/. It is
// the only way into an agent from outside it, and its agent routes are an agent's way to the services: at each start it makes every
// agent a token of its own.

import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentConfig, agentConfigFile, type RunnerLimits } from "../agent-runtime/coordinator-call.js";
import { agentFolders, agentIn, canSendTo, configFile, type ProjectConfig, projectConfig } from "./project-config.js";
import { centralStorage, ensureStorage, storageProblem } from "../agent-runtime/storage.js";
import { agentEnv } from "./agent-env.js";
import { AgentManager } from "./agent-manager.js";
import { deliverTo } from "./deliver-event.js";
import { type ApiResponse, ApiServer, type Route } from "./api-server.js";
import { nameRule } from "../agent-runtime/events/queue.js";
import { configVariables, envValues, publicUrl, resolved } from "./config-values.js";
import { loadProjectService, projectServices } from "./project-services.js";
import type { ServiceAgent, ServiceContext } from "./service.js";
import { ServiceRunner } from "./service-runner.js";
import { builtInServices, type ServiceClass } from "./services/services.js";

/** Runs the agents and the services of the project's `agentx/` directory, and serves on 127.0.0.1. */
export class Coordinator {
	readonly agents: AgentManager[];
	private services: ServiceRunner[] = [];
	private readonly config: ProjectConfig;
	private readonly serviceConfig: Record<string, unknown>;
	private readonly publicUrl: string | undefined;
	private readonly api = new ApiServer();
	// Every route of the API, the coordinator's and the services', set at start.
	private routes: Route[] = [];
	private stopping: Promise<void> | undefined;

	/** `builtIn` is agentx's services; a test gives its own. */
	constructor(
		private readonly agentX: string,
		private readonly builtIn: Record<string, ServiceClass> = builtInServices,
	) {
		const config = (this.config = projectConfig(agentX));
		// The project's time zone, for this process and every one it starts: every time an agent sees is in it.
		if (typeof config.timezone === "string") {
			try {
				new Intl.DateTimeFormat("en-US", { timeZone: config.timezone });
				process.env.TZ = config.timezone;
			} catch {
				console.error(`${configFile(agentX)}: unknown "timezone" ${JSON.stringify(config.timezone)}, so times are the machine's. Use a name such as "Asia/Kolkata".`);
			}
		}
		// The agents agentx.json lists, found once, so adding one means starting agentx serve again. A folder it does not list is not run.
		const listed = Object.keys(config.agents).sort();
		const folders = agentFolders(agentX);
		for (const name of listed) if (!folders.includes(name)) console.error(`${configFile(agentX)} lists agent "${name}", which has no folder in agents/; it is not run.`);
		for (const name of folders) if (!listed.includes(name)) console.error(`agents/${name} is not listed in ${configFile(agentX)}; it is not run.`);
		const roots = listed.flatMap((name) => agentIn(agentX, name) ?? []).filter((root) => usesCentralStorage(root));
		this.agents = roots.map((root) => new AgentManager(root, centralStorage(root)));

		const { services = {} } = config;
		this.serviceConfig = typeof services === "object" && services !== null && !Array.isArray(services) ? services : {};
		if (this.serviceConfig !== services) console.error(`${configFile(agentX)}: "services" must be an object; the services start without their config.`);
		this.publicUrl = publicUrl(agentX);
		if (config.publicUrl !== undefined && typeof config.publicUrl !== "string") console.error(`${configFile(agentX)}: "publicUrl" must be a URL, as text; it is left out.`);
	}

	/** Starts the services, then the API server, on 127.0.0.1 at `port`, and the agents; resolves to the address it listens on. */
	async start(port: number): Promise<string> {
		this.services = await this.chooseServices();
		const agents = this.serviceAgents();
		// Read at start, as agentx dev writes agentx/.env after it makes the coordinator.
		const values = envValues(this.agentX);
		const variables = configVariables(this.config);
		for (const { name, at } of variables) if (!values[name]) console.error(`${at} in agentx.json has no value: ${name} is not set, in the environment or agentx/.env.`);
		// One at a time, in order.
		for (const runner of this.services) await runner.start(this.contextFor(runner, values));
		this.routes = this.routesNow();
		const token = resolved(this.config.apiToken, values);
		// A token per agent, new at each start, so an agent's route knows its caller and one agent cannot call as another.
		const tokens = agents.map((agent) => ({ agent, token: randomBytes(32).toString("hex") }));
		const url = await this.api.listen(port, this.routes, typeof token === "string" ? token : undefined, tokens);
		// Written before the agents start, so their first call finds it; only the agent's own processes read its storage.
		for (const { agent, token } of tokens) {
			const env = agentEnv(agent.root, resolved(this.config.agents[agent.name]?.env ?? {}, values) as Record<string, string>);
			writeFileSync(agentConfigFile(agent.storage), JSON.stringify({ url, token, canSendTo: canSendTo(agent.root), env, runner: this.runnerOf(agent.name) } satisfies AgentConfig), { mode: 0o600 });
		}
		for (const agent of this.agents) agent.start();
		return url;
	}

	// The limits of the process of the agent `name`: its `runner` in agentx.json over the defaults, key by key. A value that is not a number above 0 is
	// reported, and the default used.
	private runnerOf(name: string): RunnerLimits {
		const limits: RunnerLimits = { maxThreads: 4, stallSeconds: 600 };
		for (const key of Object.keys(limits) as (keyof RunnerLimits)[]) {
			const given = this.config.agents[name]?.runner?.[key];
			if (given === undefined) continue;
			if (typeof given === "number" && given > 0) limits[key] = given;
			else console.error(`${configFile(this.agentX)}: agents.${name}.runner.${key} must be a number above 0; ${limits[key]} is used.`);
		}
		return limits;
	}

	// The agents as a service knows them.
	private serviceAgents(): ServiceAgent[] {
		return this.agents.map(({ agent, root }) => ({ name: agent, root, storage: centralStorage(root) }));
	}

	// What the service of `runner` starts with: its config, with the values in `values` it names, and only those.
	private contextFor(runner: ServiceRunner, values: Record<string, string>): Omit<ServiceContext, "every"> {
		return {
			config: resolved(this.serviceConfig[runner.name] ?? {}, values),
			agents: this.serviceAgents(),
			storage: join(this.agentX, "storage"),
			publicUrl: this.publicUrl,
			stopping: () => this.stopping !== undefined,
			deliver: (agent, event, files = []) => deliverTo(this.agentX, agent, event, { facts: { "agentX-Service": runner.name }, files }),
		};
	}

	// The coordinator's routes and those of the services that are on. An agent's route of a service that is off answers why, so the agent that
	// calls it can tell a person.
	private routesNow(): Route[] {
		const under = (name: string, route: Route) => ({ ...route, path: `services/${name}/${route.path}` });
		const off = ({ name, service, problem }: ServiceRunner) =>
			(service.routes ?? [])
				.filter((route) => route.access === "agent")
				.map((route) => under(name, { ...route, handle: () => ({ status: 503, body: { error: `Service "${name}" is off: ${problem ?? "it did not start."}` } }) }));
		const chosen = this.services.flatMap((runner) => (runner.on ? (runner.service.routes ?? []).map((route) => under(runner.name, route)) : off(runner)));
		return [...this.ownRoutes(), ...chosen];
	}

	// agentx's services, then the project's own that agentx.json lists, each with its config there. A project's service that cannot be loaded is off, alone.
	private async chooseServices(): Promise<ServiceRunner[]> {
		const builtIn = (name: string) => Object.hasOwn(this.builtIn, name);
		const listed = (name: string) => Object.hasOwn(this.serviceConfig, name);
		const runners = Object.entries(this.builtIn).map(([name, Class]) => new ServiceRunner(name, new Class()));
		const own = projectServices(this.agentX);
		for (const name of own) {
			if (builtIn(name)) console.error(`agentx/services/${name} has the name of one of agentx's services; it is not run.`);
			else if (!nameRule.test(name)) console.error(`agentx/services/${name}: a service's name has only letters, digits and dashes; it is not run.`);
			else if (!listed(name)) console.error(`agentx/services/${name} is not listed under "services" in ${configFile(this.agentX)}; it is not run.`);
			else {
				try {
					runners.push(new ServiceRunner(name, await loadProjectService(this.agentX, name)));
				} catch (error) {
					console.error(`Service "${name}" is off: ${(error as Error).message}`);
				}
			}
		}
		for (const name of Object.keys(this.serviceConfig)) {
			if (!builtIn(name) && !own.includes(name)) console.error(`${configFile(this.agentX)} names service "${name}", which neither agentx nor agentx/services/ has; it is skipped.`);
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
			for (const runner of [...this.services].reverse()) await runner.stop();
			await this.api.close();
			for (const { root } of this.agents) rmSync(agentConfigFile(centralStorage(root)), { force: true });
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
