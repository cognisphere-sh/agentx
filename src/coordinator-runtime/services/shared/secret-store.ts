// A service's store of the secrets people submit for agents, such as the api service's keys and the webhooks service's signing secrets: one file of the
// project's central storage per service, `.<service>-secrets.json`, outside every agent's own folder and readable by the coordinator's user alone. An
// agent asks for a secret with what it is for, and a person submits its value through a link, good once and for a day (secret-page.ts). Each secret is
// kept with the use the person saw, and the service gives it only for that use.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** A secret an agent asked for, which waits for a person. */
export interface SecretRequest<Use> {
	agent: string;
	name: string;
	description: string;
	use: Use;
	/** The agent's thread that hears when it is submitted. */
	thread: string;
	/** When its link stops, in ms. */
	expires: number;
}

/** A secret a person submitted, with the use they saw. */
export interface StoredSecret<Use> {
	description: string;
	use: Use;
	value: string;
}

interface Contents<Use> {
	/** By agent, then by name. */
	secrets: Record<string, Record<string, StoredSecret<Use>>>;
	/** By the hash of each link's token, so the file opens no link. */
	requests: Record<string, SecretRequest<Use>>;
}

// How long a link is good for.
const linkMs = 24 * 60 * 60 * 1000;

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const own = <Value>(record: Record<string, Value> | undefined, key: string): Value | undefined => (record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined);

/** The secrets one service keeps for the agents. */
export class SecretStore<Use> {
	private readonly file: string;

	/** The store of the service `service`, in `storage`, the project's central storage folder. Its name starts with a dot, which no agent's does. */
	constructor(storage: string, service: string) {
		this.file = join(storage, `.${service}-secrets.json`);
	}

	/** Keeps the request of `agent` for the secret `name`, in place of an earlier one for that name, and returns the token of its link. */
	request(agent: string, asked: Omit<SecretRequest<Use>, "agent" | "expires">): string {
		const store = this.load(true);
		for (const [hash, request] of Object.entries(store.requests)) if (request.agent === agent && request.name === asked.name) delete store.requests[hash];
		const token = randomBytes(32).toString("base64url");
		store.requests[hashOf(token)] = { ...asked, agent, expires: Date.now() + linkMs };
		this.save(store);
		return token;
	}

	/** The request whose link has `token`, while it waits. */
	pending(token: string): SecretRequest<Use> | undefined {
		return own(this.load().requests, hashOf(token));
	}

	/** Keeps `value` as the secret the link with `token` asks for, with the use the request named, and ends the link. Returns the request, or undefined when no such link waits. */
	submit(token: string, value: string): SecretRequest<Use> | undefined {
		const store = this.load(true);
		const request = own(store.requests, hashOf(token));
		if (request === undefined) return undefined;
		delete store.requests[hashOf(token)];
		store.secrets[request.agent] = { ...store.secrets[request.agent], [request.name]: { description: request.description, use: request.use, value } };
		this.save(store);
		return request;
	}

	/** The secret `name` of `agent`, with its use. */
	get(agent: string, name: string): StoredSecret<Use> | undefined {
		return own(this.load().secrets[agent], name);
	}

	/** The secrets of `agent`, submitted or asked for, without their values. */
	list(agent: string): { name: string; description: string; use: Use; status: "submitted" | "waits for a person" }[] {
		const store = this.load();
		const submitted = Object.entries(store.secrets[agent] ?? {}).map(([name, { description, use }]) => ({ name, description, use, status: "submitted" as const }));
		const waiting = Object.values(store.requests)
			.filter((request) => request.agent === agent)
			.map(({ name, description, use }) => ({ name, description, use, status: "waits for a person" as const }));
		return [...submitted, ...waiting];
	}

	/** Deletes the secret `name` of `agent` and a request for it. Returns whether there was either. */
	delete(agent: string, name: string): boolean {
		const store = this.load(true);
		const asked = Object.entries(store.requests).filter(([, request]) => request.agent === agent && request.name === name);
		const stored = own(store.secrets[agent], name) !== undefined;
		if (!stored && asked.length === 0) return false;
		for (const [hash] of asked) delete store.requests[hash];
		if (stored) delete store.secrets[agent][name];
		this.save(store);
		return true;
	}

	private load(changing = false): Contents<Use> {
		const { secrets = {}, requests = {} } = readPrivate<Partial<Contents<Use>>>(this.file, changing);
		for (const [hash, request] of Object.entries(requests)) if (request.expires < Date.now()) delete requests[hash];
		return { secrets, requests };
	}

	private save(store: Contents<Use>): void {
		writePrivate(this.file, store);
	}
}

/**
 * The JSON object a private file of the coordinator's holds, `{}` when it is missing. One that cannot be read counts as empty, so a file broken by hand
 * stops nothing, unless `changing`: a change would then write over what a person can still mend.
 */
export function readPrivate<Value extends object>(file: string, changing = false): Value {
	try {
		return (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}) as Value;
	} catch (error) {
		if (changing) throw new Error(`${file} cannot be read: ${(error as Error).message}`);
		console.error(`${file} is not read, so what it holds is missing: ${(error as Error).message}`);
		return {} as Value;
	}
}

/**
 * Writes `value` to the private file `file`, making its folder: beside it, then moved over it, so a stop midway leaves the old one, and a reader never
 * sees it half written; readable by the coordinator's user alone.
 */
export function writePrivate(file: string, value: unknown): void {
	mkdirSync(dirname(file), { recursive: true });
	// A leftover of a stop midway is removed first, as a mode is set only when a file is made.
	rmSync(`${file}.new`, { force: true });
	writeFileSync(`${file}.new`, JSON.stringify(value, null, "\t"), { mode: 0o600 });
	renameSync(`${file}.new`, file);
}
