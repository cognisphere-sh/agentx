// The project's secret store: one file of the project's central storage, outside every agent's own folder, for the secrets people submit. An agent
// asks for one with what it is for, and a person submits its value through a link. A secret is the project's, one a service declares, which the
// coordinator gives that service beside those of agent-x/.env; or an agent's, kept with the use the person saw, and given only for that use.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameRule } from "../agent-runtime/events/queue.js";
import { type AuthScheme, authScheme, fields } from "./auth.js";

/**
 * What a secret is for: calls to an API below a base URL, authenticated one way; checking the requests of one of the agent's webhooks; or a service
 * of the project, which declares it and uses it as agentx.json sets it up.
 */
export type SecretUse = { api: string; auth: AuthScheme } | { webhook: string } | { service: string };

/** A secret an agent asked for, which waits for a person. */
export interface SecretRequest {
	agent: string;
	name: string;
	description: string;
	use: SecretUse;
	/** The agent's thread that hears when it is submitted. */
	thread: string;
	/** When its link stops, in ms. */
	expires: number;
}

interface Stored {
	description: string;
	use: SecretUse;
	value: string;
}

interface Store {
	/** The project's secrets, by the variable's name, as agent-x/.env has them. */
	project: Record<string, string>;
	/** The agents' secrets: by agent, then by name. */
	secrets: Record<string, Record<string, Stored>>;
	/** By the hash of each link's token, so the file opens no link. */
	requests: Record<string, SecretRequest>;
}

// How long a link is good for.
const linkMs = 24 * 60 * 60 * 1000;

// The store's file in the project's central storage folder `storage`. Its name starts with a dot, which no agent's does, so it is no agent's storage.
const fileIn = (storage: string) => join(storage, ".secrets.json");

// The store as the file has it. One that cannot be read counts as empty, unless `changing`: a change would then write over what a person can still mend.
function load(storage: string, changing = false): Store {
	const file = fileIn(storage);
	let kept: Partial<Store> = {};
	try {
		if (existsSync(file)) kept = JSON.parse(readFileSync(file, "utf8")) as Partial<Store>;
	} catch (error) {
		if (changing) throw new Error(`${file} cannot be read: ${(error as Error).message}`);
		// A file broken by hand must not stop agentx serve: its secrets are missing until a person mends it.
		console.error(`${file} is not read, so the secrets in it are missing: ${(error as Error).message}`);
	}
	const { project = {}, secrets = {}, requests = {} } = kept;
	for (const [hash, request] of Object.entries(requests)) if (request.expires < Date.now()) delete requests[hash];
	return { project, secrets, requests };
}

// Written beside the file and moved over it, so a stop midway leaves the old one; readable by the coordinator's user alone.
function save(storage: string, store: Store): void {
	const file = fileIn(storage);
	writeFileSync(`${file}.new`, JSON.stringify(store, null, "\t"), { mode: 0o600 });
	renameSync(`${file}.new`, file);
}

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const own = <Value>(record: Record<string, Value> | undefined, key: string): Value | undefined => (record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined);

/** The use of an agent's secret that `value` gives. Throws what is wrong with it. */
export function secretUse(value: unknown): SecretUse {
	const { api, auth, webhook } = fields(value);
	const shape = '"use" is { "api": "<https base URL>", "auth": { "type", … } } or { "webhook": "<name>" }';
	if (typeof webhook === "string" && api === undefined) {
		if (!nameRule.test(webhook)) throw new Error(`${shape}: "${webhook}" is no webhook's name.`);
		return { webhook };
	}
	if (typeof api !== "string") throw new Error(`${shape}.`);
	let scheme: AuthScheme;
	try {
		scheme = authScheme(auth);
	} catch (error) {
		throw new Error(`${shape}: for "auth", ${(error as Error).message}`);
	}
	return { api: baseUrl(api), auth: scheme };
}

// The base URL `text` as an API's calls start with it, without a slash at its end. Throws unless it is https, or http on this machine, with no
// user, query or fragment: what a person reads is then where the secret goes.
function baseUrl(text: string): string {
	const url = URL.canParse(text) ? new URL(text) : undefined;
	const local = url?.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
	if (url === undefined || (url.protocol !== "https:" && !local)) throw new Error(`"${text}" is not an https address.`);
	if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") throw new Error(`"${text}" must have no user, query or fragment.`);
	return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** Keeps the request of `agent` for the secret `name`, in place of an earlier one for that name, and returns the token of its link. */
export function requestSecret(storage: string, agent: string, asked: Omit<SecretRequest, "agent" | "expires">): string {
	const store = load(storage, true);
	for (const [hash, request] of Object.entries(store.requests)) if (request.agent === agent && request.name === asked.name) delete store.requests[hash];
	const token = randomBytes(32).toString("base64url");
	store.requests[hashOf(token)] = { ...asked, agent, expires: Date.now() + linkMs };
	save(storage, store);
	return token;
}

/** The request whose link has `token`, while it waits. */
export const pendingSecret = (storage: string, token: string): SecretRequest | undefined => own(load(storage).requests, hashOf(token));

/** Keeps `value` as the secret the link with `token` asks for, with the use the request named, and ends the link. Returns the request, or undefined when no such link waits. */
export function submitSecret(storage: string, token: string, value: string): SecretRequest | undefined {
	const store = load(storage, true);
	const request = own(store.requests, hashOf(token));
	if (request === undefined) return undefined;
	delete store.requests[hashOf(token)];
	if ("service" in request.use) store.project[request.name] = value;
	else store.secrets[request.agent] = { ...store.secrets[request.agent], [request.name]: { description: request.description, use: request.use, value } };
	save(storage, store);
	return request;
}

/** The project's secrets the store holds, by name. */
export const projectSecrets = (storage: string): Record<string, string> => load(storage).project;

/** The secrets of `agent`, submitted or asked for, without their values. */
export function listSecrets(storage: string, agent: string): { name: string; description: string; use: SecretUse; status: "submitted" | "waits for a person" }[] {
	const store = load(storage);
	const submitted = Object.entries(store.secrets[agent] ?? {}).map(([name, { description, use }]) => ({ name, description, use, status: "submitted" as const }));
	const waiting = Object.values(store.requests)
		.filter((request) => request.agent === agent)
		.map(({ name, description, use }) => ({ name, description, use, status: "waits for a person" as const }));
	return [...submitted, ...waiting];
}

/** Deletes the secret `name` of `agent` and a request for it. Returns whether there was either. */
export function deleteSecret(storage: string, agent: string, name: string): boolean {
	const store = load(storage, true);
	const asked = Object.entries(store.requests).filter(([, request]) => request.agent === agent && request.name === name);
	const stored = own(store.secrets[agent], name) !== undefined;
	if (!stored && asked.length === 0) return false;
	for (const [hash] of asked) delete store.requests[hash];
	if (stored) delete store.secrets[agent][name];
	save(storage, store);
	return true;
}

/** The API that the secret `name` of `agent` was submitted for, with the secret: undefined when the agent has no such secret, or it is for something else. */
export function apiSecret(storage: string, agent: string, name: string): { baseUrl: string; auth: AuthScheme; secret: string } | undefined {
	const stored = own(load(storage).secrets[agent], name);
	return stored !== undefined && "api" in stored.use ? { baseUrl: stored.use.api, auth: stored.use.auth, secret: stored.value } : undefined;
}

/** The secret `name` of `agent`, when it was submitted for the agent's webhook `hook`. */
export function webhookSecret(storage: string, agent: string, name: string, hook: string): string | undefined {
	const stored = own(load(storage).secrets[agent], name);
	return stored !== undefined && "webhook" in stored.use && stored.use.webhook === hook ? stored.value : undefined;
}
