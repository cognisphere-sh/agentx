// The pages service: an agent's web pages, each one of the web app's templates filled with the agent's HTML, kept in the web app's database and
// shown by the web app at /pages/<id>, public or for the groups and users it names. A page calls only the agent's webhooks it lists, which put checks
// against the agent's webhooks; the web app takes the call and hands it to the webhooks service. Its SQL is written once for SQLite and Postgres. On
// SQLite it runs in a process per call (run-statements.ts), and a write waits its turn in the queue of the web app's database (web-db.ts); on
// Postgres, on a pool of the coordinator's (web-pg.ts), and a write is one transaction.

import { randomBytes } from "node:crypto";
import type pg from "pg";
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
import { inTransaction, NotAnswered, notAnswered, pgStatements, webPool } from "../shared/web-pg.js";
import { loadHooks, pageHook } from "../webhooks/hooks.js";
import { Service, type ServiceContext } from "../service.js";
import { newPagePassword } from "./page-password.js";

// The script of a call's process.
const script = fileURLToPath(new URL("../shared/run-statements.js", import.meta.url));

// The most a page's title and HTML may be, so the database does not fill up.
const maxTitle = 200;
const maxHtml = 512 * 1024;
// The longest webhook name a page can call: the web app's callName (web/lib/page-document.ts) takes no longer.
const maxHookName = 100;

// Runs statements in one transaction, and answers each one's rows or changes; undefined when they ran past the deadline.
type Run = (statements: Statement[]) => Promise<StatementsAnswer | undefined>;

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
				'Makes a page, or replaces yours of that id: { id?, title, template?, html, public, password?, groups?, users?, webhooks? }, "password" true for a public page that asks for one, "users" the emails of the web app\'s users who see it, "webhooks" the names of your webhooks the page may call; the pages skill says how. Answers { id, path, url?, password? }.',
			handle: (request) => this.listed(request, () => this.put(request)),
		},
		{
			method: "POST",
			path: "list",
			access: "agent",
			summary: "Your pages: { pages: [{ id, title, template, public, password, groups, users, webhooks, active, path, updated }] }.",
			handle: (request) => this.listed(request, () => this.list(request.agent.name)),
		},
		{ method: "POST", path: "deactivate", access: "agent", summary: "Takes a page of yours down: { id }. Answers { id, active }.", handle: (request) => this.listed(request, () => this.activate(request, false)) },
		{ method: "POST", path: "activate", access: "agent", summary: "Puts a page of yours up again: { id }. Answers { id, active }.", handle: (request) => this.listed(request, () => this.activate(request, true)) },
	];
	private context!: ServiceContext;
	private folder = "";
	// The agents agentx.json lets make pages.
	private agents = new Set<string>();
	private run!: Run;
	// Runs `work`, which checks and then writes with the run it is given: on SQLite in its turn of the queue, on Postgres in one transaction.
	private write!: <T>(work: (run: Run) => Promise<T>) => Promise<T>;
	private pool: pg.Pool | undefined;

	override onStart(context: ServiceContext): void {
		this.agents = pageAgents(context.config, context.agents.map(({ name }) => name));
		this.context = context;
		const web = webApp(context.storage);
		this.folder = web.templates;
		if (context.database === undefined) {
			const file = web.db;
			this.run = (statements) => runCall<StatementsAnswer>(script, { file, statements } satisfies StatementsCall);
			this.write = (work) => queued(() => work(this.run));
		} else {
			// It connects at the first call.
			const pool = (this.pool = webPool(context.database, 2));
			this.run = (statements) => inTransaction(pool, (client) => pgStatements(client, statements));
			this.write = (work) => inTransaction(pool, (client) => work((statements) => pgStatements(client, statements)));
		}
	}

	override async onStop(): Promise<void> {
		await this.pool?.end();
	}

	// Runs `work` for an agent agentx.json lists; another gets the answer of a route that is not there.
	private listed({ agent }: AgentRequest, work: () => Promise<ApiResponse> | ApiResponse): Promise<ApiResponse> | ApiResponse {
		return this.agents.has(agent.name) ? this.answered(work) : notFound;
	}

	// The answer of `work`, or the refusal it threw; on Postgres, a database that did not answer as the db service says it.
	private async answered(work: () => Promise<ApiResponse> | ApiResponse): Promise<ApiResponse> {
		try {
			return await work();
		} catch (error) {
			if (error instanceof Refused) return error.response;
			if (error instanceof NotAnswered) return notAnswered(error);
			throw error;
		}
	}

	private async groups(): Promise<ApiResponse> {
		const [groups] = await this.sql(this.run, { sql: "SELECT id, name FROM web_group ORDER BY name" });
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
		if (given === undefined) return refused('The body must be JSON: { "id"?, "title", "template"?, "html", "public", "password"?, "groups"?, "users"?, "webhooks"? }.');
		const { id, title, template = "default", html, public: open, password: locked, groups = [], users = [], webhooks = [] } = given;
		if (id !== undefined && typeof id !== "string") return refused('"id" is the id of a page of yours, as put or list gave it.');
		if (typeof title !== "string" || title.trim() === "" || title.length > maxTitle) return refused(`"title" is the page's title, at most ${maxTitle} characters.`);
		if (typeof template !== "string" || !nameRule.test(template) || !existsSync(join(this.folder, `${template}.html`))) {
			return refused(`The web app has no template ${JSON.stringify(template)}: the templates route lists them.`);
		}
		if (typeof html !== "string" || html.trim() === "") return refused('"html" is the page\'s body: HTML that uses the template\'s kit.');
		if (Buffer.byteLength(html) > maxHtml) return refused(`"html" is over ${maxHtml / 1024} KB: make the page smaller, or make several.`);
		if (typeof open !== "boolean") return refused('"public" is true, for anyone with the link, or false, for the groups and users it names and admins.');
		if (!Array.isArray(groups) || !groups.every((group) => typeof group === "string")) return refused('"groups" is a list of the ids of groups, as the groups route lists them.');
		if (!Array.isArray(users) || !users.every((email) => typeof email === "string")) return refused('"users" is a list of the emails the web app\'s users sign in with, such as "ada@example.com".');
		if (open && (groups.length > 0 || users.length > 0)) return refused("A public page is for anyone with the link: it names no groups and no users.");
		if (locked !== undefined && typeof locked !== "boolean") return refused('"password" is true, for a public page that asks for its password, or false, for one that asks for none.');
		if (!open && locked === true) return refused("Only a public page asks for a password: a private one is for the people it names, who sign in.");
		const emails = [...new Set(users.map((email) => email.toLowerCase()))];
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
		const groupIds = [...new Set(groups)];
		// The check and the write together, so nothing in between makes the check old.
		return this.write(async (run) => {
			const [known, people, owner, kept] = await this.sql(
				run,
				{ sql: `SELECT id FROM web_group WHERE id IN ${inList(groupIds)}`, params: groupIds },
				{ sql: `SELECT id, lower(email) AS email FROM web_user WHERE lower(email) IN ${inList(emails)}`, params: emails },
				{ sql: "SELECT agent FROM web_page WHERE id = ?", params: [id ?? ""] },
				{ sql: "SELECT password FROM web_page_password WHERE page_id = ?", params: [id ?? ""] },
			);
			if (id !== undefined && (owner as { agent: string }[])[0]?.agent !== agent.name) return noPage(id);
			const unknown = groups.filter((group) => !(known as { id: string }[]).some((row) => row.id === group));
			if (unknown.length > 0) return refused(`The web app has no group ${unknown.map((group) => JSON.stringify(group)).join(", ")}: the groups route lists them.`);
			const found = people as { id: string; email: string }[];
			const strangers = emails.filter((email) => !found.some((row) => row.email === email));
			// No route lists the users, so the refusal says how to learn an email rather than where.
			if (strangers.length > 0) {
				return refused(`The web app has no user ${strangers.map((email) => JSON.stringify(email)).join(", ")}: name a person by the email they sign in with, which a person or a page's event gives you.`);
			}

			const page = id ?? randomBytes(12).toString("base64url");
			// A change keeps the page's password unless it says false, or makes the page private, which asks for none.
			const had = (kept as { password: string }[])[0]?.password;
			const password = !open || locked === false ? undefined : locked ? (had ?? newPagePassword()) : had;
			const now = new Date().toISOString();
			const write: Statement =
				id === undefined
					? {
							sql: "INSERT INTO web_page (id, agent, title, template, html, public, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)",
							params: [page, agent.name, title, template, html, open ? 1 : 0, now, now],
						}
					: { sql: "UPDATE web_page SET title = ?, template = ?, html = ?, public = ?, updated_at = ? WHERE id = ?", params: [title, template, html, open ? 1 : 0, now, page] };
			await this.sql(
				run,
				write,
				{ sql: "DELETE FROM web_page_group WHERE page_id = ?", params: [page] },
				...pairs("web_page_group (page_id, group_id)", page, groupIds),
				{ sql: "DELETE FROM web_page_user WHERE page_id = ?", params: [page] },
				...pairs("web_page_user (page_id, user_id)", page, [...new Set(found.map((row) => row.id))]),
				{ sql: "DELETE FROM web_page_webhook WHERE page_id = ?", params: [page] },
				...pairs("web_page_webhook (page_id, name)", page, [...new Set(webhooks)]),
				{ sql: "DELETE FROM web_page_password WHERE page_id = ?", params: [page] },
				...pairs("web_page_password (page_id, password)", page, password === undefined ? [] : [password]),
			);
			const path = `/pages/${page}`;
			const url = this.context.publicUrl === undefined ? {} : { url: `${this.context.publicUrl}${path}` };
			return { status: 200, body: { id: page, path, ...url, ...(password === undefined ? {} : { password }) } };
		});
	}

	private async list(agent: string): Promise<ApiResponse> {
		// Each page's lists come as rows of their own, as SQLite and Postgres build JSON apart.
		const ofAgent = "JOIN web_page ON web_page.id = page_id WHERE agent = ?";
		const [rows, groups, users, webhooks] = (await this.sql(
			this.run,
			{
				sql: "SELECT id, title, template, public, password, active, updated_at AS updated FROM web_page LEFT JOIN web_page_password ON page_id = id WHERE agent = ? ORDER BY updated_at DESC",
				params: [agent],
			},
			{ sql: `SELECT page_id, group_id AS value FROM web_page_group ${ofAgent} ORDER BY group_id`, params: [agent] },
			{ sql: `SELECT page_id, email AS value FROM web_page_user JOIN web_user ON web_user.id = user_id ${ofAgent} ORDER BY email`, params: [agent] },
			{ sql: `SELECT page_id, name AS value FROM web_page_webhook ${ofAgent} ORDER BY name`, params: [agent] },
		)) as Record<string, unknown>[][];
		const pages = rows.map(({ id, title, template, public: open, password, active, updated }) => ({
			id,
			title,
			template,
			public: open === 1,
			password,
			groups: valuesOf(groups, id),
			users: valuesOf(users, id),
			webhooks: valuesOf(webhooks, id),
			active: active === 1,
			path: `/pages/${String(id)}`,
			updated,
		}));
		return { status: 200, body: { pages } };
	}

	private async activate({ agent, body }: AgentRequest, active: boolean): Promise<ApiResponse> {
		const { id } = jsonBody(body) ?? {};
		if (typeof id !== "string") return refused('The body must be JSON: { "id" }, the id of a page of yours.');
		const statement = { sql: "UPDATE web_page SET active = ? WHERE id = ? AND agent = ?", params: [active ? 1 : 0, id, agent.name] };
		const [{ changes }] = (await this.write((run) => this.sql(run, statement))) as { changes: number }[];
		if (changes === 0) return noPage(id);
		return { status: 200, body: { id, active } };
	}

	// Runs `statements` with `run`, in one transaction, and resolves to each one's rows, or changes. Throws the refusal for a database the web app
	// has not made yet, or a call that ran too long.
	private async sql(run: Run, ...statements: Statement[]): Promise<unknown[]> {
		const answer = await run(statements);
		if (answer === undefined) throw new Refused({ status: 503, body: { error: `The web app's database did not answer in ${deadlineMs / 1000} s: try again.` } });
		if ("results" in answer) return answer.results;
		if ("missing" in answer) throw new Refused(refused(noDatabase));
		throw new Error(answer.error);
	}
}

// The agents `config`, the pages service's, lets make pages: those with a block for it, agents.<agent>.services.pages. Throws what is wrong with
// it; `running` is the agents agentx serve runs.
function pageAgents(config: unknown, running: string[]): Set<string> {
	const entries = agentEntries("pages", config, running);
	for (const { entry, where } of entries) if (!isObject(entry)) throw new Error(`${where} is {}.`);
	return new Set(entries.map(({ agent }) => agent));
}

// The placeholders of a list of values for IN, such as (?, ?); (NULL), which matches nothing, for none.
const inList = (values: unknown[]) => `(${values.map(() => "?").join(", ") || "NULL"})`;

// The statement that inserts a row (`page`, value) into `table` for each of `values`: none for no values.
const pairs = (table: string, page: string, values: string[]): Statement[] =>
	values.length === 0 ? [] : [{ sql: `INSERT INTO ${table} VALUES ${values.map(() => "(?, ?)").join(", ")}`, params: values.flatMap((value) => [page, value]) }];

// The values of the rows of `page`, in their order.
const valuesOf = (rows: Record<string, unknown>[], page: unknown) => rows.filter((row) => row.page_id === page).map((row) => row.value as string);

// The answer for a page that is not the agent's.
const noPage = (id: string): ApiResponse => ({ status: 404, body: { error: `You have no page ${JSON.stringify(id)}: the list route lists yours.` } });

// A refusal, thrown from deep in a route, as its answer.
class Refused extends Error {
	constructor(readonly response: ApiResponse) {
		super();
	}
}
