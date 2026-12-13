// An agent's webhooks: URLs of the coordinator that outside services call, each an event for a workflow or a thread of the agent. What each one does is in the
// agent's checked-in .pi/knowledge/webhooks/webhooks.json, which the webhooks service keeps for the agent and reads on every request. Its URL's token
// is this machine's, in the project's central storage, .webhook-tokens.json, with the address it was last given out at, so no token is checked in.

import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ownValue } from "../../project/config-values.js";
import { type AuthScheme, authScheme, fields } from "../shared/auth.js";
import { writePrivate } from "../../project/private-file.js";
import { readPrivate } from "../shared/secret-store.js";

/** How a webhook checks that a request is its service's: by a scheme, with its signing secret, which a person submitted for it. */
export type Verify = AuthScheme & {
	/** What an HMAC signs, when not the body alone: text with `{body}` and `{header.<name>}`, such as `v0:{header.x-slack-request-timestamp}:{body}`. */
	signed?: string;
};

/** The files a webhook takes, in a multipart form: of the content types `types`, such as `image/*`, in a request of `maxMB` at most, its files together. */
export interface Files {
	types: string[];
	maxMB: number;
}

/** The largest request a webhook that takes files may set, in MB: agentx serve holds the whole body. */
export const filesCeilingMB = 25;

/**
 * What a webhook answers: a fixed status and JSON body; the value of a field of the JSON body (`body.<field>`) or of the query (`query.<name>`), as
 * text, for a handshake; or `"workflow"`, what its workflow answers, for which the request waits.
 */
export type Respond = { status?: number; body?: unknown } | { echo: string } | "workflow";

/** The field or the query value a webhook's `respond` echoes, as `body.<field>` or `query.<name>`, when it echoes one. */
export const echoOf = (respond: Respond | undefined): string | undefined => (typeof respond === "object" && "echo" in respond ? respond.echo : undefined);

/** What an agent sets of a webhook. */
export interface HookSettings {
	/** The workflow each request runs. */
	workflow?: string;
	/** The thread each request's event goes to, when it names no workflow. With neither, the agent's router picks. */
	threadId?: string;
	/** Who calls it and where its URL is set, so the agent can set it again or take it off there. */
	description: string;
	verify?: Verify;
	respond?: Respond;
	/** Whether it takes files, and which; without it, none. */
	files?: Files;
}

/** The agent's webhooks by name, as its file holds them: an edit by hand may leave a field out. */
export type Hooks = Record<string, Partial<HookSettings>>;

// Each agent's webhooks' tokens on this machine, by agent, then by webhook, each with the project's address it was last given out at.
type Tokens = Record<string, Record<string, { token: string; publicUrl: string }>>;

const hooksFile = (agentRoot: string) => join(agentRoot, ".pi", "knowledge", "webhooks", "webhooks.json");

const tokensFile = (storage: string) => join(storage, ".webhook-tokens.json");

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

function saveHooks(agentRoot: string, hooks: Hooks): void {
	const file = hooksFile(agentRoot);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(hooks, null, "\t")}\n`);
}

/** The settings of the hook `name` when it can take requests: it is in `hooks`, with its settings. */
export function usableHook(hooks: Hooks, name: string): HookSettings | undefined {
	const hook: unknown = ownValue(hooks, name);
	return typeof hook === "object" && hook !== null && !Array.isArray(hook) ? (hook as HookSettings) : undefined;
}

/** `hook` with its `verify`, `respond` and `files` checked, once for a request. Throws what is wrong with one, as after an edit by hand. */
export function checkedHook(hook: HookSettings): HookSettings {
	const checked = { ...hook };
	const check = <T>(key: "verify" | "respond" | "files", parse: (value: unknown) => T): T => {
		try {
			return parse(hook[key]);
		} catch (error) {
			throw new Error(`its "${key}" is wrong: ${(error as Error).message}`);
		}
	};
	if (hook.verify !== undefined) checked.verify = check("verify", verifyOf);
	if (hook.respond !== undefined) checked.respond = check("respond", respondOf);
	if (hook.files !== undefined) checked.files = check("files", filesOf);
	return checked;
}

/**
 * The hook `name` of `hooks`, checked, when a page may call it; else why not: `missing`, or `verify`, as a hook that checks a signing secret takes an
 * outside service's signed calls, whose events a page must never be able to make. Throws what is wrong with its settings.
 */
export function pageHook(hooks: Hooks, name: string): HookSettings | "missing" | "verify" {
	const hook = usableHook(hooks, name);
	if (hook === undefined) return "missing";
	const checked = checkedHook(hook);
	return checked.verify === undefined ? checked : "verify";
}

/** The token of the hook `name` of `agent` on this machine, when it has one. */
export const hookToken = (storage: string, agent: string, name: string): string | undefined => ownValue(ownValue(readPrivate<Tokens>(tokensFile(storage)), agent), name)?.token;

/**
 * The token of the hook `name` of `agent`, made when it has none on this machine, as given out at the project's address `publicUrl`; and whether its
 * URL is another than the one given out before, so the agent sets it where the hook's service calls it.
 */
export function issueHook(storage: string, agent: string, name: string, publicUrl: string): { token: string; changed: boolean } {
	const tokens = readPrivate<Tokens>(tokensFile(storage), true);
	const issued = ownValue(ownValue(tokens, agent), name);
	if (issued?.publicUrl === publicUrl) return { token: issued.token, changed: false };
	const token = issued?.token ?? randomBytes(32).toString("base64url");
	tokens[agent] = { ...ownValue(tokens, agent), [name]: { token, publicUrl } };
	writePrivate(tokensFile(storage), tokens);
	return { token, changed: true };
}

/** Takes the token of the hook `name` of `agent` away, so its URL stops at once; `issueHook` gives it a new one. */
export function dropToken(storage: string, agent: string, name: string): void {
	const tokens = readPrivate<Tokens>(tokensFile(storage), true);
	delete ownValue(tokens, agent)?.[name];
	writePrivate(tokensFile(storage), tokens);
}

/** The `verify` that `value` gives. Throws what is wrong with it. */
export function verifyOf(value: unknown): Verify {
	const { signed } = fields(value);
	const scheme = authScheme(value);
	if (signed !== undefined && (typeof signed !== "string" || scheme.type !== "hmac-sha256")) throw new Error('"signed" is text, for type "hmac-sha256" only.');
	return signed === undefined ? scheme : { ...scheme, signed };
}

/** `value` as a status from 200 to `max`. Throws what is wrong with it. */
export function statusOf(value: unknown, max: number): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 200 || value > max) throw new Error(`"status" is a number from 200 to ${max}.`);
	return value;
}

/** The `respond` that `value` gives. Throws what is wrong with it. */
export function respondOf(value: unknown): Respond {
	if (value === "workflow") return value;
	const { status, body, echo } = fields(value);
	if (echo !== undefined) {
		if (typeof echo !== "string" || !/^(body|query)\../.test(echo)) throw new Error('"echo" is "body.<field>" or "query.<name>".');
		return { echo };
	}
	if (status !== undefined) statusOf(status, 299);
	if (status === undefined && body === undefined) throw new Error('it needs "status", "body" or "echo".');
	return { status: status as number | undefined, body };
}

/** The `files` that `value` gives, `maxMB` 10 when it has none. Throws what is wrong with it. */
export function filesOf(value: unknown): Files {
	const { types, maxMB = 10 } = fields(value);
	const type = /^([a-z0-9][\w.+-]*\/([a-z0-9][\w.+-]*|\*)|\*\/\*)$/;
	if (!Array.isArray(types) || types.length === 0 || !types.every((one) => typeof one === "string" && type.test(one.toLowerCase())))
		throw new Error('"types" is a list of the content types it takes, such as "application/pdf" or "image/*", or ["*/*"] for any.');
	if (typeof maxMB !== "number" || !(maxMB > 0) || maxMB > filesCeilingMB) throw new Error(`"maxMB" is the largest request, its files together, in MB: more than 0, ${filesCeilingMB} at most.`);
	return { types: types.map((one: string) => one.toLowerCase()), maxMB };
}

/** Whether `files` takes a file of the content type `type`, as its sender gives it; a part sent with none is `text/plain`, as a form's rules say. */
export function takes(files: Files, type: string): boolean {
	const given = type.split(";")[0].trim().toLowerCase();
	return files.types.some((one) => one === "*/*" || one === given || (one.endsWith("/*") && given.startsWith(one.slice(0, -1))));
}

/** Makes the hook `name` with `settings`, or gives them to the one of that name, in the agent's file. Its token is `issueHook`'s. */
export function setHook(agentRoot: string, name: string, settings: HookSettings): void {
	const hooks = loadHooks(agentRoot);
	hooks[name] = settings;
	saveHooks(agentRoot, hooks);
}

/** Deletes the hook `name` from the agent's file, and returns it. Throws when there is no such hook. */
export function deleteHook(agentRoot: string, name: string): Partial<HookSettings> {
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

/** The hook `name` of `hooks`. Throws when there is no such hook. */
export function existing(hooks: Hooks, name: string): Partial<HookSettings> {
	const hook = ownValue(hooks, name);
	if (hook === undefined) throw new Error(`You have no webhook "${name}".`);
	return hook;
}
