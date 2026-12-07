// The db service: an agent's SQL on the web app's database, agentx/storage/web/.app.db, on the tables agentx.json grants it. The web app makes the
// file and owns its schema, through its migrations; the service never creates it, and refuses any schema change. Each call runs in a process of
// its own, run-sql.ts, in the queue of the web app's database (web-db.ts).

import { fileURLToPath } from "node:url";
import { webApp } from "../../project/project-config.js";
import { type ApiResponse, jsonBody, refused, type Route } from "../../api-server.js";
import { type Grant, grantsOf } from "./grants.js";
import type { SqlCall } from "./run-sql.js";
import { deadlineMs, queued, runCall } from "../shared/web-db.js";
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
			summary: 'The tables you may use: { tables: [{ name, access: "read" | "write", sql }], missing: [names granted that the database has not yet] }.',
			handle: ({ agent }) => this.run(agent.name, "tables", undefined),
		},
		{
			method: "POST",
			path: "query",
			access: "agent",
			summary: 'Runs one SQL statement on the tables you may use: { sql, params? }, "params" a list for ? or an object for :name; the db skill says how. Answers { rows, more? } for a statement that returns rows, at most 1000, else { changes, lastInsertRowid }.',
			handle: ({ agent, body }) => this.run(agent.name, "query", jsonBody(body)),
		},
	];
	private file = "";
	private grants = new Map<string, Grant>();

	override onStart({ config, agents, storage }: ServiceContext): void {
		this.grants = grantsOf(config, agents.map(({ name }) => name));
		this.file = webApp(storage).db;
	}

	// Runs the call in its turn, in a process of its own, and answers what it writes. One past the deadline is killed: SQLite rolls back what it had
	// not committed.
	private async run(agent: string, route: SqlCall["route"], body: SqlCall["body"]): Promise<ApiResponse> {
		const { read, write } = this.grants.get(agent) ?? { read: new Set<string>(), write: new Set<string>() };
		const call: SqlCall = { file: this.file, grant: { read: [...read], write: [...write] }, route, body };
		const answer = await queued(() => runCall<ApiResponse>(script, call));
		return answer ?? refused(`The statement ran over ${deadlineMs / 1000} s and was stopped. Make it do less: a WHERE on an indexed column, a LIMIT, or a WITH RECURSIVE that ends.`);
	}
}
