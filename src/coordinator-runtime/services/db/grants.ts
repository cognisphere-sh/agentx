// The tables each agent may use in the web app's database, as agentx.json grants them, the one rule for the private tables no grant reaches, and
// SQLite's authorizer that holds an agent's statement to them: it reads only the tables it may read, writes only those it may write, and changes
// no schema. On Postgres, the agent's role holds it to them (pg-roles.ts).

import { constants } from "node:sqlite";
import { isObject } from "../../project/config-values.js";
import { webSchema } from "../../project/project-config.js";
import { agentEntries } from "../shared/service-agents.js";

/** The tables an agent may read and write, by their names in lower case, as SQLite and Postgres match them; on Postgres, `schema.table` for another schema's. Write implies read. */
export interface Grant {
	read: Set<string>;
	write: Set<string>;
	/** The columns it may update, by table, of tables it may not write; it may read them. */
	update: Map<string, Set<string>>;
	/** Whether it reads every table of the web app's but the private ones (neverGranted): "read": "*". */
	readAll: boolean;
}

/** A grant of no table. */
export const noTables = (): Grant => ({ read: new Set(), write: new Set(), update: new Map(), readAll: false });

// The one table of the web app's own that an agent may read: who its users are. Its sessions, accounts, groups, pages and migrations hold secrets
// or decide who sees what.
const readableWeb = "web_user";

// An agent's block, agents.<agent>.services.db.
const entryShape = '{ "read"?: "*" | [tables], "write"?: [tables], "update"?: { "<table>": [columns] } }';

// Table-valued functions, which read only the value they are given, such as a list passed as one parameter.
const functionTables = new Set(["json_each", "json_tree"]);

/** The grant of each agent `config`, the db service's, names, by agent. Throws what is wrong with it; `running` is the agents agentx serve runs. */
export function grantsOf(config: unknown, running: string[]): Map<string, Grant> {
	const grants = new Map<string, Grant>();
	for (const { agent, entry, where } of agentEntries("db", config, running)) {
		const { read = [], write = [], update = {} } = isObject(entry) ? entry : {};
		if (write === "*" || (Array.isArray(write) && write.includes("*"))) throw new Error(`${where} has "*" in "write": no agent writes every table, so name each one.`);
		if (Array.isArray(read) && read.includes("*")) throw new Error(`${where} has "*" in a list: write "read": "*" to read every table.`);
		if (!isObject(entry) || (read !== "*" && !nameList(read)) || !nameList(write) || !isObject(update) || !Object.values(update).every(nameList)) {
			throw new Error(`${where} is ${entryShape}, each table and column by its name.`);
		}
		const grant: Grant = {
			read: new Set(read === "*" ? [] : read.map(lower)),
			write: new Set(write.map(lower)),
			update: new Map(Object.entries(update as Record<string, string[]>).map(([table, columns]) => [lower(table), new Set(columns.map(lower))])),
			readAll: read === "*",
		};
		for (const table of [...grant.read, ...grant.write, ...grant.update.keys()]) {
			// Postgres reads a quoted, spaced or longer name its own way, so "web_session" in quotes would get past the rules below.
			if (!plainName.test(table)) {
				throw new Error(`${where} names "${table}", which is not a plain name: letters, digits and _, starting with a letter or _, and on Postgres its schema before a dot, such as public.orders.`);
			}
			if (grant.write.has(table) && grant.update.has(table)) throw new Error(`${where} names "${table}" in "write" and in "update": "write" updates every column.`);
			const dot = table.lastIndexOf(".");
			const [schema, bare] = dot < 0 ? [webSchema, table] : [table.slice(0, dot), table.slice(dot + 1)];
			const why = neverGranted(schema, bare, grant.write.has(table) || grant.update.has(table));
			if (why !== undefined) throw new Error(`${where} names "${table}"${why}.`);
		}
		for (const [table, columns] of grant.update) {
			const wrong = [...columns].find((column) => !plainColumn.test(column));
			if (wrong !== undefined) throw new Error(`${where} names the column "${wrong}" of "${table}", which is not a plain name: letters, digits and _, starting with a letter or _.`);
		}
		for (const table of [...grant.write, ...grant.update.keys()]) grant.read.add(table);
		grants.set(agent, grant);
	}
	return grants;
}

/**
 * The one rule for the private tables: why no agent is granted `table` of `schema`, to write when `write`, to follow its name in a message:
 * SQLite's or Postgres's own, or the web app's, but web_user to read; undefined for any other. It checks a grant when it is read, a SQLite
 * statement in the authorizer, and on Postgres a table before it is granted.
 */
export function neverGranted(schema: string, table: string, write: boolean): string | undefined {
	const name = table.toLowerCase();
	if (name.startsWith("sqlite_")) return ", which is SQLite's own: the tables route lists an agent's tables";
	if (schema.startsWith("pg_") || schema === "information_schema") return ", which is Postgres's own: the tables route lists an agent's tables";
	if (schema === webSchema && name.startsWith("web_") && (name !== readableWeb || write)) {
		return `: the web app's own tables, which hold sign-in, access and pages, are never granted, but ${readableWeb} to read`;
	}
	return undefined;
}

/**
 * SQLite's authorizer for `tables`: a query, and a function, which cannot load an extension, as those are off; reading only the tables it may read;
 * inserting and deleting only in those it may write, and updating those or the columns it may update; never a private table. Everything else is
 * refused: a schema change, a pragma, ATTACH, a transaction. A trigger or a foreign key's check or action is held to the same grant, as SQLite asks
 * it for what they do.
 */
export function authorizer(tables: Grant): (action: number, table: string | null, column: string | null) => number {
	return (action, table, column) => {
		const name = (table ?? "").toLowerCase();
		const open = (write: boolean) => neverGranted(webSchema, name, write) === undefined;
		const allow = (may: boolean) => (may ? constants.SQLITE_OK : constants.SQLITE_DENY);
		switch (action) {
			case constants.SQLITE_SELECT:
			case constants.SQLITE_FUNCTION:
			case constants.SQLITE_RECURSIVE:
				return constants.SQLITE_OK;
			case constants.SQLITE_READ:
				return allow(functionTables.has(name) || (tables.read.has(name) && open(false)));
			case constants.SQLITE_INSERT:
			case constants.SQLITE_DELETE:
				return allow(tables.write.has(name) && open(true));
			case constants.SQLITE_UPDATE:
				// SQLite names the column an update sets.
				return allow((tables.write.has(name) || tables.update.get(name)?.has((column ?? "").toLowerCase()) === true) && open(true));
			default:
				return constants.SQLITE_DENY;
		}
	};
}

const nameList = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === "string" && name !== "");
const plainName = /^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;
const plainColumn = /^[a-z_][a-z0-9_]*$/;
const lower = (name: string) => name.toLowerCase();
