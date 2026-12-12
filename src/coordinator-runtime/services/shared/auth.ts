// How a request is authenticated with a secret, in either direction: the proxy service adds it to a call it passes on, and the webhooks service checks it
// on a request it takes. The secret is a bearer token, the value of a header, or the key of an HMAC-SHA256 sent in a header as hex after a prefix.

import { createHmac } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { sameText } from "../../api-server.js";

/** A way to authenticate a request with a secret. */
export type AuthScheme = { type: "bearer" } | { type: "header"; header: string } | { type: "hmac-sha256"; header: string; prefix?: string };

/** The fields of `value` when it is an object; none otherwise. For input from outside, read field by field. */
export const fields = (value: unknown) => (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;

/** The scheme `value` gives, with only a scheme's own fields. Throws what it lacks. */
export function authScheme(value: unknown): AuthScheme {
	const { type, header, prefix } = fields(value);
	if (type === "bearer") return { type };
	if (type !== "header" && type !== "hmac-sha256") throw new Error('it needs "type": "bearer", "header" or "hmac-sha256".');
	if (typeof header !== "string" || !/^[\w-]+$/.test(header)) throw new Error(`type "${type}" needs "header", the header's name.`);
	if (type === "header") return { type, header };
	if (prefix !== undefined && typeof prefix !== "string") throw new Error('"prefix" must be text, such as "sha256=".');
	return prefix === undefined ? { type, header } : { type, header, prefix };
}

/** A scheme in words, for a person. */
export function schemeText(scheme: AuthScheme): string {
	if (scheme.type === "bearer") return "as a bearer token, in the Authorization header";
	if (scheme.type === "header") return `as the value of the ${scheme.header} header`;
	return `as the key of an HMAC-SHA256 signature of each request, in the ${scheme.header} header`;
}

/** The header that authenticates a request by `scheme` with `secret`: its name, in lower case, and its value. `signed` is what an HMAC signs, the request's body unless a service says otherwise. */
export function authHeader(scheme: AuthScheme, secret: string, signed: string | Uint8Array): [name: string, value: string] {
	if (scheme.type === "bearer") return ["authorization", `Bearer ${secret}`];
	if (scheme.type === "header") return [scheme.header.toLowerCase(), secret];
	return [scheme.header.toLowerCase(), `${scheme.prefix ?? ""}${createHmac("sha256", secret).update(signed).digest("hex")}`];
}

/** Whether a request with `headers` is authenticated by `scheme` with `secret`, compared in constant time. */
export function authentic(scheme: AuthScheme, secret: string, headers: IncomingHttpHeaders, signed: string | Uint8Array): boolean {
	const [name, value] = authHeader(scheme, secret, signed);
	const given = headers[name];
	if (typeof given !== "string") return false;
	// A signature's hex may come in upper case.
	return scheme.type === "hmac-sha256" ? sameText(given.toLowerCase(), value.toLowerCase()) : sameText(given, value);
}
