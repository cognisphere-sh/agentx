// The pages service: an agent's web pages, each one of the web app's templates filled with the agent's HTML, kept in the web app's database and
// shown by the web app at /pages/<id>, public or for the groups it names. A page calls only the agent's webhooks it lists, which put checks
// against the agent's webhooks; the web app takes the call and hands it to the webhooks service. Its SQL runs in a process per call
// (run-statements.ts); a write waits its turn in the queue of the web app's database, and a read does not (web-db.ts).

import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { nameRule } from "../../../contract/event-and-inbox.js";
import { type AgentRequest, type ApiResponse, jsonBody, notFound, refused, type Route } from "../../api-server.js";
import { isObject } from "../../project/config-values.js";
import { webApp } from "../../project/project-config.js";
import type { Statement, StatementsAnswer, StatementsCall } from "../shared/run-statements.js";
import { agentEntries } from "../shared/service-agents.js";
import { deadlineMs, noDatabase, queued, runCall } from "../shared/web-db.js";
import { loadHooks, pageHook } from "../webhooks/hooks.js";
import { Service, type ServiceContext } from "../service.js";

// The script of a call's process.
const script = fileURLToPath(new URL("../shared/run-statements.js", import.meta.url));

// The most a page's title and HTML may be, so the database does not fill up.
const maxTitle = 200;
const maxHtml = 512 * 1024;
// The longest webhook name a page can call: the web app's callName (web/lib/page-document.ts) takes no longer.
const maxHookName = 100;

/** pages: an agent's web pages, made from the web app's templates, shown at /pages/<id>; a page calls the agent's webhooks it lists. */
export class PagesService extends Service {
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "groups",
			access: "agent",
			summary: "The web app's groups of people, for a private page: { groups: [{ id, name }] }.",
			handle: (request) => this.listed(request, () => this.groups()),
		},
		{
			method: "POST",
			path: "templates",
			access: "agent",
			summary: "The web app's page templates: { templates: [{ name, description, html }] }; the description says what each is for and its kit.",
			handle: (request) => this.listed(request, () => this.templates()),
		},
		{
			method: "POST",
			path: "put",
			access: "agent",
			summary:
				'Makes a page, or replaces yours of that id: { id?, title, template?, html, public, groups?, webhooks? }, "webhooks" the names of your webhooks the page may call; the pages skill says how. Answers { id, path, url? }.',
			handle: (request) => this.listed(request, () => this.put(request)),
		},
		{
			method: "POST",
			path: "list",
			access: "agent",
			summary: "Your pages: { pages: [{ id, title, template, public, groups, webhooks, active, path, updated }] }.",
			handle: (request) => this.listed(request, () => this.list(request.agent.name)),
		},
		{ method: "POST", path: "deactivate", access: "agent", summary: "Takes a page of yours down: { id }. Answers { id, active }.", handle: (request) => this.listed(request, () => this.activate(request, false)) },
		{ method: "POST", path: "activate", access: "agent", summary: "Puts a page of yours up again: { id }. Answers { id, active }.", handle: (request) => this.listed(request, () => this.activate(request, true)) },
	];
	private context!: ServiceContext;
	private file = "";
	private folder = "";
	// The agents agentx.json lets make pages.
	private agents = new Set<string>();

	override onStart(context: ServiceContext): void {
		this.agents = pageAgents(context.config, context.agents.map(({ name }) => name));
		this.context = context;
		const web = webApp(context.storage);
		this.file = web.db;
		this.folder = web.templates;
	}

	// Runs `work` for an agent agentx.json lists; another gets the answer of a route that is not there.
	private listed({ agent }: AgentRequest, work: () => Promise<ApiResponse> | ApiResponse): Promise<ApiResponse> | ApiResponse {
		return this.agents.has(agent.name) ? this.answered(work) : notFound;
	}

	// The answer of `work`, or the refusal it threw.
	private async answered(work: () => Promise<ApiResponse> | ApiResponse): Promise<ApiResponse> {
		try {
			return await work();
		} catch (error) {
			if (error instanceof Refused) return error.response;
			throw error;
		}
	}

	private async groups(): Promise<ApiResponse> {
		const [groups] = await this.sql({ sql: "SELECT id, name FROM web_group ORDER BY name" });
		return { status: 200, body: { groups } };
	}

	private templates(): ApiResponse {
		const names = existsSync(this.folder) ? readdirSync(this.folder).filter((name) => name.endsWith(".html")) : [];
		const templates = names.sort().map((name) => {
			const html = readFileSync(join(this.folder, name), "utf8");
			return { name: name.slice(0, -".html".length), description: /<!--([\s\S]*?)-->/.exec(html)?.[1].trim() ?? "", html };
		});
		return { status: 200, body: { templates } };
	}

	private async put({ agent, body }: AgentRequest): Promise<ApiResponse> {
		const given = jsonBody(body);
		if (given === undefined) return refused('The body must be JSON: { "id"?, "title", "template"?, "html", "public", "groups"?, "webhooks"? }.');
		const { id, title, template = "default", html, public: open, groups = [], webhooks = [] } = given;
		if (id !== undefined && typeof id !== "string") return refused('"id" is the id of a page of yours, as put or list gave it.');
		if (typeof title !== "string" || title.trim() === "" || title.length > maxTitle) return refused(`"title" is the page's title, at most ${maxTitle} characters.`);
		if (typeof template !== "string" || !nameRule.test(template) || !existsSync(join(this.folder, `${template}.html`))) {
			return refused(`The web app has no template ${JSON.stringify(template)}: the templates route lists them.`);
		}
		if (typeof html !== "string" || html.trim() === "") return refused('"html" is the page\'s body: HTML that uses the template\'s kit.');
		if (Buffer.byteLength(html) > maxHtml) return refused(`"html" is over ${maxHtml / 1024} KB: make the page smaller, or make several.`);
		if (typeof open !== "boolean") return refused('"public" is true, for anyone with the link, or false, for the groups it names and admins.');
		if (!Array.isArray(groups) || !groups.every((group) => typeof group === "string")) return refused('"groups" is a list of the ids of groups, as the groups route lists them.');
		if (open && groups.length > 0) return refused("A public page is for anyone with the link: it names no groups.");
		if (!Array.isArray(webhooks) || !webhooks.every((name) => typeof name === "string" && nameRule.test(name))) return refused('"webhooks" is a list of the names of webhooks of yours, as the webhooks service lists them.');
		let hooks: ReturnType<typeof loadHooks>;
		try {
			hooks = loadHooks(agent.root);
		} catch (error) {
			return refused(`Your webhooks cannot be read: ${(error as Error).message}`);
		}
		for (const name of webhooks) {
			if (name.length > maxHookName) return refused(`A page calls only a webhook whose name is at most ${maxHookName} characters: make one with a shorter name for the page.`);
			const hook = pageHook(hooks, name);
			if (hook === "missing") return refused(`You have no webhook "${name}": make it with the webhooks service's route create first.`);
			if (hook === "verify") return refused(`Webhook "${name}" has "verify": it takes its own service's signed calls, and a page may not make them. Make another, without "verify", for the page.`);
		}
		// The check and the write in one turn of the queue, so no slow call ahead makes the check old.
		return queued(async () => {
			const [known, owner] = await this.sql(
				{ sql: "SELECT id FROM web_group WHERE id IN (SELECT value FROM json_each(?))", params: [JSON.stringify(groups)] },
				{ sql: "SELECT agent FROM web_page WHERE id = ?", params: [id ?? ""] },
			);
			if (id !== undefined && (owner as { agent: string }[])[0]?.agent !== agent.name) return noPage(id);
			const unknown = groups.filter((group) => !(known as { id: string }[]).some((row) => row.id === group));
			if (unknown.length > 0) return refused(`The web app has no group ${unknown.map((group) => JSON.stringify(group)).join(", ")}: the groups route lists them.`);

			const page = id ?? randomBytes(12).toString("base64url");
			const now = new Date().toISOString();
			const write: Statement =
				id === undefined
					? {
							sql: "INSERT INTO web_page (id, agent, title, template, html, public, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)",
							params: [page, agent.name, title, template, html, open ? 1 : 0, now, now],
						}
					: { sql: "UPDATE web_page SET title = ?, template = ?, html = ?, public = ?, updated_at = ? WHERE id = ?", params: [title, template, html, open ? 1 : 0, now, page] };
			await this.sql(
				write,
				{ sql: "DELETE FROM web_page_group WHERE page_id = ?", params: [page] },
				{ sql: "INSERT INTO web_page_group (page_id, group_id) SELECT DISTINCT ?, value FROM json_each(?)", params: [page, JSON.stringify(groups)] },
				{ sql: "DELETE FROM web_page_webhook WHERE page_id = ?", params: [page] },
				{ sql: "INSERT INTO web_page_webhook (page_id, name) SELECT DISTINCT ?, value FROM json_each(?)", params: [page, JSON.stringify(webhooks)] },
			);
			const path = `/pages/${page}`;
			return { status: 200, body: { id: page, path, ...(this.context.publicUrl === undefined ? {} : { url: `${this.context.publicUrl}${path}` }) } };
		});
	}

	private async list(agent: string): Promise<ApiResponse> {
		const [rows] = await this.sql({
			sql: `SELECT id, title, template, public, active, updated_at AS updated,
				(SELECT json_group_array(group_id) FROM web_page_group WHERE page_id = web_page.id) AS groups,
				(SELECT json_group_array(name ORDER BY name) FROM web_page_webhook WHERE page_id = web_page.id) AS webhooks
				FROM web_page WHERE agent = ? ORDER BY updated_at DESC`,
			params: [agent],
		});
		const pages = (rows as Record<string, unknown>[]).map(({ id, title, template, public: open, active, updated, groups, webhooks }) => ({
			id,
			title,
			template,
			public: open === 1,
			groups: JSON.parse(String(groups)) as string[],
			webhooks: JSON.parse(String(webhooks)) as string[],
			active: active === 1,
			path: `/pages/${String(id)}`,
			updated,
		}));
		return { status: 200, body: { pages } };
	}

	private async activate({ agent, body }: AgentRequest, active: boolean): Promise<ApiResponse> {
		const { id } = jsonBody(body) ?? {};
		if (typeof id !== "string") return refused('The body must be JSON: { "id" }, the id of a page of yours.');
		const [{ changes }] = (await queued(() => this.sql({ sql: "UPDATE web_page SET active = ? WHERE id = ? AND agent = ?", params: [active ? 1 : 0, id, agent.name] }))) as { changes: number }[];
		if (changes === 0) return noPage(id);
		return { status: 200, body: { id, active } };
	}

	// Runs `statements` in one transaction in a process of its own, now, and resolves to each one's rows, or changes. A route that writes runs it in
	// its turn of the queue. Throws the refusal for a database the web app has not made yet, or a call that ran too long.
	private async sql(...statements: Statement[]): Promise<unknown[]> {
		const call: StatementsCall = { file: this.file, statements };
		const answer = await runCall<StatementsAnswer>(script, call);
		if (answer === undefined) throw new Refused({ status: 503, body: { error: `The web app's database did not answer in ${deadlineMs / 1000} s: try again.` } });
		if ("results" in answer) return answer.results;
		if ("missing" in answer) throw new Refused(refused(noDatabase));
		throw new Error(answer.error);
	}
}

// The agents `config`, services.pages in agentx.json, lets make pages. Throws what is wrong with it; `running` is the agents agentx serve runs.
function pageAgents(config: unknown, running: string[]): Set<string> {
	const entries = agentEntries("pages", config, running, "{}");
	for (const { entry, where } of entries) if (!isObject(entry)) throw new Error(`${where} is {}.`);
	return new Set(entries.map(({ agent }) => agent));
}

// The answer for a page that is not the agent's.
const noPage = (id: string): ApiResponse => ({ status: 404, body: { error: `You have no page ${JSON.stringify(id)}: the list route lists yours.` } });

// A refusal, thrown from deep in a route, as its answer.
class Refused extends Error {
	constructor(readonly response: ApiResponse) {
		super();
	}
}
