// The db service: an agent's SQL on the web app's database, on the tables agentx.json grants it. The web app makes the database and owns its
// schema, through its migrations; the service never creates it, and refuses any schema change. On the SQLite file, agentx/storage/web/.app.db,
// each call runs in a process of its own, run-sql.ts, in the queue of the web app's database (web-db.ts); on Postgres, as the agent's own role
// (pg-sql.ts).

import { fileURLToPath } from "node:url";
import { webApp } from "../../project/project-config.js";
import { type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { type Grant, grantsOf, noTables } from "./grants.js";
import type { SqlCall } from "./run-sql.js";
import { queued, runCall } from "../shared/web-db.js";
import { loginRefused, notAnswered, sentence } from "../shared/web-pg.js";
import { noGrant, ranOver } from "./answers.js";
import { CannotMakeRoles } from "./pg-roles.js";
import { PgAgents } from "./pg-sql.js";
import { Service, type ServiceContext } from "../service.js";

// The script of a call's process, built beside this file.
const script = fileURLToPath(new URL("./run-sql.js", import.meta.url));

/** db: runs an agent's SQL on the web app's database, on the tables agentx.json grants it. */
export class DbService extends Service {
	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "tables",
			access: "agent",
			summary:
				'The tables you may use: { database: "sqlite" | "postgres", tables: [{ name, access: "read" | "write", update?: [the columns you may update], sql }], missing: [names granted that the database has not yet] }.',
			handle: ({ agent }) => this.run(agent.name, "tables", undefined),
		},
		{
			method: "POST",
			path: "query",
			access: "agent",
			summary:
				'Runs SQL on the tables you may use: { sql, params?, expect? }, or { statements: [{ sql, params?, expect? }] }, at most 20, as one transaction; "params" a list for ? on SQLite, or $1, $2 on Postgres; "expect" { changes: n }, { rows: n } or { minRows: n }, which undoes the call when it fails; the db skill says how. Answers { rows, more? } for a statement that returns rows, at most 1000 in a call, else { changes }, and lastInsertRowid on SQLite; for statements, { results }, one of those each.',
			handle: ({ agent, body }) => this.run(agent.name, "query", jsonBody(body)),
		},
	];
	private file = "";
	private grants = new Map<string, Grant>();
	private database: string | undefined;
	// The agents' roles on Postgres, once made: one attempt at a time, and another at the next call after the database did not answer.
	private pg: Promise<PgAgents> | undefined;

	override async onStart({ config, agents, storage, database }: ServiceContext): Promise<void> {
		this.grants = grantsOf(config, agents.map(({ name }) => name));
		this.file = webApp(storage).db;
		this.database = database;
		// With no agent granted, as in a new project, there is no role to make, and no connection.
		if (database === undefined || this.grants.size === 0) return;
		// A database that does not answer, such as one still starting, is tried again at the next call; the project's config to fix leaves the
		// service off.
		await this.agentsOnPostgres(database).catch((error: Error) => {
			if (toFix(error)) throw error;
			console.error(`db: the web app's database did not answer: ${sentence(error)} The service tries again at the next call.`);
		});
	}

	override async onStop(): Promise<void> {
		const opened = await this.pg?.catch(() => undefined);
		this.pg = undefined;
		await opened?.close();
	}

	// The agents' roles on the database at `url`, made at the first call that finds none. The project's config to fix fails every call after, with
	// no new try.
	private agentsOnPostgres(url: string): Promise<PgAgents> {
		this.pg ??= PgAgents.open(url, this.grants).catch((error: Error) => {
			if (!toFix(error)) this.pg = undefined;
			throw error;
		});
		return this.pg;
	}

	// Runs the call: on Postgres as the agent's role; on SQLite in its turn, in a process of its own, answering what it writes. One past the deadline
	// is killed: SQLite rolls back what it had not committed.
	private async run(agent: string, route: SqlCall["route"], body: SqlCall["body"]): Promise<ApiResponse> {
		const { database } = this;
		if (database !== undefined) {
			if (this.grants.size === 0) return route === "tables" ? { status: 200, body: { database: "postgres", tables: [], missing: [] } } : noGrant;
			try {
				const pg = await this.agentsOnPostgres(database);
				return await (route === "tables" ? pg.tables(agent) : pg.query(agent, body));
			} catch (error) {
				if (!toFix(error as Error)) return notAnswered(error as Error);
				return { status: 503, body: { error: `The web app's database refused the db service: ${sentence(error as Error)} A person fixes it, then starts agentx serve again.` } };
			}
		}
		const { read, write, update, readAll } = this.grants.get(agent) ?? noTables();
		const grant = { read: [...read], write: [...write], update: Object.fromEntries([...update].map(([table, columns]) => [table, [...columns]])), readAll };
		const call: SqlCall = { file: this.file, grant, route, body };
		const answer = await queued(() => runCall<ApiResponse>(script, call));
		return answer ?? ranOver;
	}
}

// Whether `error` is the project's config for a person to fix: a database user that cannot make roles, or a login the database refused.
const toFix = (error: Error) => error instanceof CannotMakeRoles || loginRefused(error);
