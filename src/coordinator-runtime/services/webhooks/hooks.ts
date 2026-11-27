// An agent's webhooks: URLs of the coordinator that outside services call, each running one of the agent's workflows. They are listed with their
// tokens in the agent's checked-in .pi/knowledge/webhooks/webhooks.json, which the webhooks service keeps for the agent and reads on every request.

import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { nameRule } from "../../../agent-runtime/events/queue.js";
import { type AuthScheme, authScheme, fields } from "../../auth.js";

/** How a webhook checks that a request is its service's: by a scheme, with a secret of the agent's that a person submitted for this webhook. */
export type Verify = AuthScheme & {
	/** The secret's name in the coordinator's store. */
	secret: string;
	/** What an HMAC signs, when not the body alone: text with `{body}` and `{header.<name>}`, such as `v0:{header.x-slack-request-timestamp}:{body}`. */
	signed?: string;
};

/** What a webhook answers: a fixed status and JSON body, or the value of a field of the JSON body (`body.<field>`) or of the query (`query.<name>`), as text, for a handshake. */
export type Respond = { status?: number; body?: unknown } | { echo: string };

/** What an agent sets of a webhook. */
export interface HookSettings {
	/** The workflow each request runs. */
	workflow: string;
	/** Who calls it and where its URL is set, so the agent can take it off there. */
	description: string;
	verify?: Verify;
	respond?: Respond;
}

/** One webhook of an agent. */
export interface Hook extends HookSettings {
	/** The secret part of its URL. */
	token: string;
}

/** The agent's webhooks by name, as its file holds them: an edit by hand may leave a field out. */
export type Hooks = Record<string, Partial<Hook>>;

// The shortest token a hook may have, so one shortened by hand cannot be guessed. A new one has 43 characters.
const minTokenLength = 32;

const hooksFile = (agentRoot: string) => join(agentRoot, ".pi", "knowledge", "webhooks", "webhooks.json");

function saveHooks(agentRoot: string, hooks: Hooks): void {
	const file = hooksFile(agentRoot);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(hooks, null, "\t")}\n`);
}

// 32 random bytes, which a URL carries as they are.
const newToken = () => randomBytes(32).toString("base64url");

/** The log of the hook `name`, a line per request, in the agent's storage folder `storage`. */
export const hookLog = (storage: string, name: string) => join(storage, "workspace", "webhook-logs", `${name}.log`);

/** The webhooks of the agent in `agentRoot`; none without the file. Throws when the file is not a JSON object. */
export function loadHooks(agentRoot: string): Hooks {
	const file = hooksFile(agentRoot);
	if (!existsSync(file)) return {};
	const hooks = JSON.parse(readFileSync(file, "utf8")) as unknown;
	if (typeof hooks !== "object" || hooks === null || Array.isArray(hooks)) throw new Error(`${file} is not a JSON object.`);
	return hooks as Hooks;
}

/** The hook `name` when it can take requests: it is in `hooks`, names a workflow and has a token long enough. */
export function usableHook(hooks: Hooks, name: string): Hook | undefined {
	const hook = Object.hasOwn(hooks, name) ? hooks[name] : undefined;
	return typeof hook?.workflow === "string" && typeof hook.token === "string" && hook.token.length >= minTokenLength ? (hook as Hook) : undefined;
}

/** The `verify` that `value` gives. Throws what is wrong with it. */
export function verifyOf(value: unknown): Verify {
	const { secret, signed } = fields(value);
	const scheme = authScheme(value);
	if (typeof secret !== "string" || !nameRule.test(secret)) throw new Error('it needs "secret", the name of a secret of yours, of letters, digits and dashes.');
	if (signed !== undefined && (typeof signed !== "string" || scheme.type !== "hmac-sha256")) throw new Error('"signed" is text, for type "hmac-sha256" only.');
	return signed === undefined ? { ...scheme, secret } : { ...scheme, secret, signed };
}

/** The `respond` that `value` gives. Throws what is wrong with it. */
export function respondOf(value: unknown): Respond {
	const { status, body, echo } = fields(value);
	if (echo !== undefined) {
		if (typeof echo !== "string" || !/^(body|query)\../.test(echo)) throw new Error('"echo" is "body.<field>" or "query.<name>".');
		return { echo };
	}
	if (status !== undefined && (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 299)) throw new Error('"status" is a number from 200 to 299.');
	if (status === undefined && body === undefined) throw new Error('it needs "status", "body" or "echo".');
	return { status: status as number | undefined, body };
}

/** Makes the hook `name` with `settings`, or gives them to the one of that name and keeps its token, so its URL stays. Returns its token and whether it was kept. */
export function setHook(agentRoot: string, name: string, settings: HookSettings): { token: string; kept: boolean } {
	const hooks = loadHooks(agentRoot);
	const old = Object.hasOwn(hooks, name) ? hooks[name].token : undefined;
	const token = typeof old === "string" && old.length >= minTokenLength ? old : newToken();
	hooks[name] = { ...settings, token };
	saveHooks(agentRoot, hooks);
	return { token, kept: token === old };
}

/** Gives the hook `name` a new token, so its old URL stops at once, and returns it. Throws when there is no such hook. */
export function rotateHook(agentRoot: string, name: string): Partial<Hook> & { token: string } {
	const hooks = loadHooks(agentRoot);
	const hook = { ...existing(hooks, name), token: newToken() };
	hooks[name] = hook;
	saveHooks(agentRoot, hooks);
	return hook;
}

/** Deletes the hook `name` and returns it. Throws when there is no such hook. */
export function deleteHook(agentRoot: string, name: string): Partial<Hook> {
	const hooks = loadHooks(agentRoot);
	const hook = existing(hooks, name);
	delete hooks[name];
	saveHooks(agentRoot, hooks);
	return hook;
}

/** The last line of the hook `name`'s log, or undefined when it has none. Read from the end, since nothing prunes the log. */
export function lastLogLine(storage: string, name: string): string | undefined {
	const file = hookLog(storage, name);
	if (!existsSync(file)) return undefined;
	const fd = openSync(file, "r");
	try {
		const size = fstatSync(fd).size;
		const tail = Buffer.alloc(Math.min(size, 4096));
		readSync(fd, tail, 0, tail.length, size - tail.length);
		return tail.toString("utf8").trimEnd().split("\n").at(-1);
	} finally {
		closeSync(fd);
	}
}

function existing(hooks: Hooks, name: string): Partial<Hook> {
	if (!Object.hasOwn(hooks, name)) throw new Error(`You have no webhook "${name}".`);
	return hooks[name];
}
