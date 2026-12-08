// The tables each agent may use in the web app's database, as services.db in agentx.json grants them, and SQLite's authorizer that holds an agent's
// statement to them: it reads only the tables it may read, writes only those it may write, and changes no schema. On Postgres, the agent's role
// holds it to them (pg-roles.ts).

import { constants } from "node:sqlite";
import { isObject } from "../../project/config-values.js";
import { webSchema } from "../../project/project-config.js";
import { agentEntries } from "../shared/service-agents.js";

/** The tables an agent may read and write, by their names in lower case, as SQLite and Postgres match them; on Postgres, `schema.table` for another schema's. Write implies read. */
export interface Grant {
	read: Set<string>;
	write: Set<string>;
}

// The one table of the web app's own that an agent may read: who its users are. Its sessions, accounts, groups and pages hold secrets or decide
// who sees what.
const readableWeb = "web_user";

// An agent's entry in services.db.agents.
const entryShape = '{ "read"?: [tables], "write"?: [tables] }';

// Table-valued functions, which read only the value they are given, such as a list passed as one parameter.
const functionTables = new Set(["json_each", "json_tree"]);

/** The grant of each agent `config`, services.db in agentx.json, names, by agent. Throws what is wrong with it; `running` is the agents agentx serve runs. */
export function grantsOf(config: unknown, running: string[]): Map<string, Grant> {
	const grants = new Map<string, Grant>();
	for (const { agent, entry, where } of agentEntries("db", config, running, entryShape)) {
		const { read = [], write = [] } = isObject(entry) ? entry : {};
		if (!isObject(entry) || !tableList(read) || !tableList(write)) throw new Error(`${where} is ${entryShape}, each table by its name.`);
		const grant = { read: new Set(read.map(lower)), write: new Set(write.map(lower)) };
		for (const table of [...grant.read, ...grant.write]) {
			// Postgres reads a quoted, spaced or longer name its own way, so "web_session" in quotes would get past the rules below.
			if (!plainName.test(table)) {
				throw new Error(`${where} names "${table}", which is not a plain name: letters, digits and _, starting with a letter or _, and on Postgres its schema before a dot, such as public.orders.`);
			}
			const dot = table.lastIndexOf(".");
			const [schema, bare] = dot < 0 ? [webSchema, table] : [table.slice(0, dot), table.slice(dot + 1)];
			const why = neverGranted(schema, bare, grant.write.has(table));
			if (why !== undefined) throw new Error(`${where} names "${table}"${why}.`);
		}
		for (const table of grant.write) grant.read.add(table);
		grants.set(agent, grant);
	}
	return grants;
}

/**
 * Why no agent is granted `table` of `schema`, to write when `write`, to follow its name in a message: SQLite's or Postgres's own, or the web
 * app's, but web_user to read; undefined for any other.
 */
export function neverGranted(schema: string, table: string, write: boolean): string | undefined {
	if (table.startsWith("sqlite_")) return ", which is SQLite's own: the tables route lists an agent's tables";
	if (schema.startsWith("pg_") || schema === "information_schema") return ", which is Postgres's own: the tables route lists an agent's tables";
	if (schema === webSchema && table.startsWith("web_") && (table !== readableWeb || write)) {
		return `: the web app's own tables, which hold sign-in, access and pages, are never granted, but ${readableWeb} to read`;
	}
	return undefined;
}

/**
 * SQLite's authorizer for `tables`: a query, and a function, which cannot load an extension, as those are off; reading only the tables it may read;
 * inserting, updating and deleting only in those it may write. Everything else is refused: a schema change, a pragma, ATTACH, a transaction. A
 * trigger or a foreign key's check or action is held to the same grant, as SQLite asks it for what they do.
 */
export function authorizer(tables: Grant): (action: number, table: string | null) => number {
	return (action, table) => {
		const name = (table ?? "").toLowerCase();
		switch (action) {
			case constants.SQLITE_SELECT:
			case constants.SQLITE_FUNCTION:
			case constants.SQLITE_RECURSIVE:
				return constants.SQLITE_OK;
			case constants.SQLITE_READ:
				return tables.read.has(name) || functionTables.has(name) ? constants.SQLITE_OK : constants.SQLITE_DENY;
			case constants.SQLITE_INSERT:
			case constants.SQLITE_UPDATE:
			case constants.SQLITE_DELETE:
				return tables.write.has(name) ? constants.SQLITE_OK : constants.SQLITE_DENY;
			default:
				return constants.SQLITE_DENY;
		}
	};
}

const tableList = (value: unknown): value is string[] => Array.isArray(value) && value.every((table) => typeof table === "string" && table !== "");
const plainName = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;
const lower = (table: string) => table.toLowerCase();
