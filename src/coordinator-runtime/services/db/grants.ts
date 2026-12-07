// The tables each agent may use in the web app's database, as services.db in agentx.json grants them, and SQLite's authorizer that holds an agent's
// statement to them: it reads only the tables it may read, writes only those it may write, and changes no schema.

import { constants } from "node:sqlite";
import { isObject } from "../../project/config-values.js";
import { agentEntries } from "../shared/service-agents.js";

/** The tables an agent may read and write, by their names in lower case, as SQLite matches them. Write implies read. */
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
			if (table.startsWith("sqlite_")) throw new Error(`${where} names "${table}", which is SQLite's own: the tables route lists an agent's tables.`);
			if (table.startsWith("web_") && (table !== readableWeb || grant.write.has(table))) {
				throw new Error(`${where} names "${table}": the web app's own tables, which hold sign-in, access and pages, are never granted, but ${readableWeb} to read.`);
			}
		}
		for (const table of grant.write) grant.read.add(table);
		grants.set(agent, grant);
	}
	return grants;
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
const lower = (table: string) => table.toLowerCase();
