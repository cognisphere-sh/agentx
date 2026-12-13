// Coordinator: the one always-running process of a project, which `agentx serve` starts. It runs every agent with an AgentManager, and the services:
// agentx's, such as the relay that delivers between agents and the scheduler, always on (services/), and the project's own in agentx/services/,
// which agentx.json turns on (project-services.ts). Each one's config is its entry in agentx.json, with each agent's block for it (service-config.ts),
// and its "$NAME" values (config-values.ts). It owns the API server: its own routes, which say how the agents are, and each service's routes under
// /services/<name>/. It is the only way into an agent from outside it, and its agent routes are an agent's way to the services: at each start it
// makes every agent a token of its own, and it gives the web app its address, the API token and the secret with which the proxy service calls the web
// app (web-app-api.ts). Its routes for Settings › Models sign the project in to model providers and change its models (models/), which it gives
// every agent in its agent.json.

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { agentFolders, agentIn, agentxPath, configFile, isWebName, publicUrlVariable, type ProjectConfig, projectConfig, webStorage } from "./project/project-config.js";
import type { ServiceAgent } from "./agents/agent.js";
import type { AgentConfig, ProjectModels } from "../contract/agent-config.js";
import { agentConfig, writeAgentConfig } from "./agents/agent-config.js";
import { centralStorage, usesCentralStorage } from "./agents/central-storage.js";
import { AgentManager } from "./agents/agent-manager.js";
import { deliverEvent } from "./agents/deliver-event.js";
import { type ApiResponse, ApiServer, type Route } from "./api-server.js";
import { nameRule } from "../contract/event-and-inbox.js";
import { configVariables, databaseUrl, envValues, publicUrl, resolved } from "./project/config-values.js";
import { projectPorts } from "./project/ports.js";
import { blocksNotRead, serviceConfig } from "./project/service-config.js";
import { loadProjectService, projectServices } from "./services/project-services.js";
import type { ServiceContext } from "./services/service.js";
import { ServiceRunner } from "./services/service-runner.js";
import { bucketPublicUrl } from "./services/bucket/bucket.js";
import { builtInServices, type ServiceClass } from "./services/services.js";
import { writeWebAppApi } from "./web-app-api.js";
import { modelRoutes } from "./models/model-routes.js";
import { projectModels } from "./models/project-models.js";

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
	// Settings › Models' routes, which change the project's models.
	private readonly modelSettings: ReturnType<typeof modelRoutes>;
	// The agents' agent.json, as written at start, so a change of the models writes them again with it.
	private agentConfigs: { agent: ServiceAgent; config: AgentConfig }[] = [];

	/** `builtIn` is agentx's services; a test gives its own. */
	constructor(
		/** The project's agentx/ folder. */
		readonly agentX: string,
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
		for (const name of Object.keys(config.agents).filter(isWebName)) {
			console.error(`${configFile(agentX)} lists agent "${name}": agentx/storage/${webStorage}/ is the web app's storage, so no agent may have that name; it is not run.`);
		}
		const listed = Object.keys(config.agents).filter((name) => !isWebName(name)).sort();
		const folders = agentFolders(agentX).filter((name) => !isWebName(name));
		for (const name of listed) if (!folders.includes(name)) console.error(`${configFile(agentX)} lists agent "${name}", which has no folder in agents/; it is not run.`);
		for (const name of folders) if (!listed.includes(name)) console.error(`agents/${name} is not listed in ${configFile(agentX)}; it is not run.`);
		const roots = listed.flatMap((name) => agentIn(agentX, name) ?? []).filter((root) => usesCentralStorage(root));
		this.agents = roots.map((root) => new AgentManager(root, centralStorage(root)));

		const { services = {} } = config;
		this.serviceConfig = typeof services === "object" && services !== null && !Array.isArray(services) ? services : {};
		if (this.serviceConfig !== services) console.error(`${configFile(agentX)}: "services" must be an object; the services start without their config.`);
		for (const why of blocksNotRead(config)) console.error(why);
		this.publicUrl = publicUrl(agentX);
		this.modelSettings = modelRoutes(agentX, (models) => this.giveModels(models));
		if (config.publicUrl !== undefined && typeof config.publicUrl !== "string") console.error(`${configFile(agentX)}: "publicUrl" must be a URL, as text; it is left out.`);
	}

	/** Opens the API server on 127.0.0.1 at `port`, then starts the services and the agents; resolves to the address it listens on. */
	async start(port: number): Promise<string> {
		// Where the proxy service calls the web app for the agents. A wrong "ports" stops agentx serve here, before anything starts.
		const webUrl = `http://127.0.0.1:${projectPorts(this.agentX).web}`;
		this.services = await this.chooseServices();
		const agents = this.serviceAgents();
		// Read at start, as agentx dev writes agentx/.env after it makes the coordinator.
		const values = envValues(this.agentX);
		// Not backup's, which only the CLI reads, so a laptop's agentx serve does not log them; nor ports' or database's, where none is the default port or the SQLite file.
		const variables = configVariables({ ...this.config, backup: undefined, ports: undefined, database: undefined });
		for (const { name, at } of variables) if (!values[name]) console.error(`${at} in agentx.json has no value: ${name} is not set, in the environment or agentx/.env.`);
		const token = resolved(this.config.apiToken, values);
		// A token per agent, new at each start of agentx serve, so an agent's route knows its caller and one agent cannot call as another.
		const tokens = agents.map((agent) => ({ agent, token: randomBytes(32).toString("hex") }));
		// Open first, so a port that is taken stops agentx serve before any service starts.
		this.routes = this.routesNow();
		const apiToken = typeof token === "string" ? token : undefined;
		const url = await this.api.listen(port, this.routes, apiToken, tokens);
		// The bucket's public address, so the web app lets an agent's page show the bucket's public files.
		const webSecret = writeWebAppApi(this.agentX, url, apiToken, bucketPublicUrl(resolved(this.serviceConfig.bucket ?? {}, values)));
		const web = { database: databaseUrl(this.agentX, values), webUrl, webSecret };
		// One at a time, in order.
		for (const runner of this.services) await runner.start(() => this.contextFor(runner, values, web));
		this.api.serve((this.routes = this.routesNow()));
		// Written before the agents start, so their first call finds it; only the agent's own processes read its storage. "$AGENTX_PUBLIC_URL" in an
		// agent's env or promptVars is the project's address as the coordinator has it, publicUrl given as a URL too.
		const agentValues = this.publicUrl === undefined ? values : { ...values, [publicUrlVariable]: this.publicUrl };
		const models = projectModels(this.agentX);
		this.agentConfigs = tokens.map(({ agent, token }) => ({ agent, config: agentConfig(agent, url, token, this.config.agents[agent.name], agentValues, models) }));
		for (const { agent, config } of this.agentConfigs) writeAgentConfig(agent, config);
		for (const agent of this.agents) agent.start();
		return url;
	}

	// The project's models changed, from Settings: each agent's next Pi process runs on them, as it reads them from its agent.json.
	private giveModels(models: ProjectModels): void {
		for (const { agent, config } of this.agentConfigs) writeAgentConfig(agent, { ...config, models });
	}

	// The agents as a service knows them.
	private serviceAgents(): ServiceAgent[] {
		return this.agents.map(({ agent, root }) => ({ name: agent, root, storage: centralStorage(root) }));
	}

	// What the service of `runner` starts with: its config, with the agents' blocks for it and the values in `values` it names, and only those; the
	// web app's address; and, if it is agentx's own, the web app's database and secret. Throws, so the service is off, when agentx.json lists its
	// agents under "services".
	private contextFor(runner: ServiceRunner, values: Record<string, string>, web: Pick<ServiceContext, "database" | "webUrl" | "webSecret">): Omit<ServiceContext, "every"> {
		const own = Object.hasOwn(this.builtIn, runner.name);
		return {
			config: resolved(serviceConfig(this.config, runner.name), values),
			agents: this.serviceAgents(),
			database: own ? web.database : undefined,
			webUrl: web.webUrl,
			webSecret: own ? web.webSecret : undefined,
			storage: join(this.agentX, "storage"),
			publicUrl: this.publicUrl,
			routesUrl: this.publicUrl === undefined ? undefined : `${this.publicUrl}${agentxPath}/services/${runner.name}`,
			stopping: () => this.stopping !== undefined,
			deliver: (agent, event, files = [], sentAt) => {
				const root = agentIn(this.agentX, agent);
				if (root === undefined) throw new Error(`This project has no agent "${agent}".`);
				return deliverEvent(root, event, { facts: { "agentX-Service": runner.name }, files, sentAt });
			},
		};
	}

	// The coordinator's routes and the services'. Each route of a service that is not on, as it starts or once it failed to, answers 503 with why:
	// an outside service sends again, and an agent can tell a person.
	private routesNow(): Route[] {
		const routes = this.services.flatMap(({ name, service, on, problem }) =>
			(service.routes ?? []).map((route) => {
				const error = problem === undefined ? `Service "${name}" is starting: try again.` : `Service "${name}" is off: ${problem}`;
				// Not on, it keeps only what says what it is: a hook of its own, such as its body's limit, may need what only a started service has.
				// A stream route stays one, so its body, of any size, is not read for the answer.
				const off = { status: 503, body: { error } };
				return under(name, on ? route : { ...route, maxBody: undefined, handle: async () => off });
			}),
		);
		return [...this.ownRoutes(), ...routes];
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
		this.modelSettings.signIn.cancel();
		this.stopping = (async () => {
			await Promise.all(this.agents.map((agent) => agent.stop(force)));
			for (const runner of [...this.services].reverse()) await runner.stop();
			await this.api.close();
		})();
		return this.stopping;
	}

	// The coordinator's own routes: its health, open to the host's health check; how each agent is, for the project's own systems; and the list of every route.
	private ownRoutes(): Route[] {
		return [
			{ method: "GET", path: "health", access: "public", summary: "200 while agentx serve runs.", handle: () => ({ status: 200, body: { ok: true } }) },
			{ method: "GET", path: "agents", summary: "Each agent's state; 503 unless every agent is running or stopped.", handle: () => this.agentStates() },
			{ method: "GET", path: "routes", summary: "Every route of the API.", handle: () => ({ status: 200, body: { routes: this.routes.map(describe) } }) },
			{
				method: "GET",
				path: "agent/routes",
				access: "agent",
				summary: "The routes an agent may call.",
				handle: () => ({ status: 200, body: { routes: this.agentRoutes() } }),
			},
			...this.modelSettings.routes,
		];
	}

	// The routes of the services that an agent may call, each as a call names it: the service, then its route. One of a service that is off says so.
	private agentRoutes(): { service: string; route: string; summary: string }[] {
		return this.services.flatMap(({ name, service, on, problem }) =>
			(service.routes ?? []).filter((route) => route.access === "agent").map(({ path, summary }) => ({ service: name, route: path, summary: on ? summary : `Off: ${problem ?? "it did not start."} Call it to see what to do.` })),
		);
	}

	// For a monitor that alerts a person: an agent that agentx serve has stopped, as it stops itself, is not a fault.
	private agentStates(): ApiResponse {
		const agents = this.agents.map((agent) => agent.status());
		return { status: agents.every((agent) => agent.state === "running" || agent.state === "stopped") ? 200 : 503, body: { agents } };
	}
}

// `route` of the service `name`, served under /services/<name>/.
const under = (name: string, route: Route): Route => ({ ...route, path: `services/${name}/${route.path}` });

// A route as `GET /routes` lists it.
const describe = ({ method, path, access = "private", summary }: Route) => ({ method, path: `/${path}`, access, summary });
