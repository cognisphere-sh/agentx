// The bucket service: each agent's files in a folder of its own in the project's S3 bucket, through the project's keys, which no agent holds; and the
// web app's, in its folder web/, through private routes, so the web app's server holds no key either.

import { basename, extname } from "node:path";
import { statSync } from "node:fs";
import { isObject } from "../../project/config-values.js";
import type { ServiceAgent } from "../../agents/agent.js";
import { webApp, webStorage } from "../../project/project-config.js";
import { type ApiResponse, jsonBody, refused, type Route } from "../../api-server.js";
import { agentFile, fileIn } from "../shared/agent-file.js";
import { deleteObject, encodeKey, exists, list, presignedUrl, putFile, type S3Bucket } from "../shared/s3.js";
import { Service, type ServiceContext } from "../service.js";

// A link lasts an hour unless the call says otherwise, and 7 days at most, as S3 allows.
const defaultSeconds = 3600;
const maxSeconds = 7 * 24 * 3600;

// The content type of a file by its extension, so a browser shows a public image or page; any other is application/octet-stream.
const contentTypes: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".svg": "image/svg+xml",
	".pdf": "application/pdf",
	".json": "application/json",
	".txt": "text/plain; charset=utf-8",
	".md": "text/markdown; charset=utf-8",
	".csv": "text/csv; charset=utf-8",
	".html": "text/html; charset=utf-8",
	".mp3": "audio/mpeg",
	".mp4": "video/mp4",
};

// Who a call uploads for: its folder's name in the bucket, the real path of a file it names, which throws why it may not upload it, and where its
// files are, for a refusal.
interface Owner {
	folder: string;
	file(path: string): string;
	files: string;
}

/** bucket: each agent's files in the project's bucket, in a folder of its own, and the web app's in its folder web/. */
export class BucketService extends Service {
	private bucket!: S3Bucket;
	// The folder the agents' folders and the web app's are in, with a "/" last; "" for the bucket's top.
	private path = "";
	private publicUrl: string | undefined;
	// The agents the coordinator runs, by name, whose files the web app may link to.
	private agents: string[] = [];
	// The web app uploads only from agentx/storage/web/files/, never its database, its auth secret or .api.json beside it.
	private web!: Owner;

	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "put",
			access: "agent",
			summary:
				"Uploads a file of your directory or storage to your folder in the project's bucket: { file, name?, public?, contentType? }; the bucket skill says how. Answers { name, bytes, url? }.",
			handle: ({ agent, body }) => this.put(agentOwner(agent), body),
		},
		{
			method: "POST",
			path: "url",
			access: "agent",
			summary:
				"A link that downloads a file of your folder until it expires: { name, seconds? }. Answers { url, expiresAt }.",
			handle: ({ agent, body }) => this.link(agent.name, body),
		},
		{
			method: "POST",
			path: "list",
			access: "agent",
			summary: "Your files in the bucket: { prefix? }. Answers { files: [{ name, bytes, modified }] }.",
			handle: ({ agent, body }) => this.list(agent.name, body),
		},
		{ method: "POST", path: "delete", access: "agent", summary: "Deletes a file of your folder in the bucket: { name }. Answers { deleted }.", handle: ({ agent, body }) => this.delete(agent.name, body) },
		{
			method: "POST",
			path: "web/put",
			access: "private",
			summary: "For the web app: uploads a file of agentx/storage/web/files/ to its folder: { file, name?, public?, contentType? }. Answers { name, bytes, url? }.",
			handle: ({ body }) => this.put(this.web, body),
		},
		{
			method: "POST",
			path: "web/url",
			access: "private",
			summary: 'For the web app: a link that downloads a file of its folder, or of an agent\'s with "agent": { name, seconds?, agent? }. Answers { url, expiresAt }.',
			handle: ({ body }) => this.webLink(body),
		},
		{
			method: "POST",
			path: "web/list",
			access: "private",
			summary: "For the web app: its files in the bucket: { prefix? }. Answers { files: [{ name, bytes, modified }] }.",
			handle: ({ body }) => this.list(webStorage, body),
		},
		{ method: "POST", path: "web/delete", access: "private", summary: "For the web app: deletes a file of its folder: { name }. Answers { deleted }.", handle: ({ body }) => this.delete(webStorage, body) },
	];

	override onStart({ config, agents, storage }: ServiceContext): void {
		const { url, accessKey, secretKey, publicUrl } = isObject(config) ? config : {};
		if (url === undefined) throw new Error("services.bucket.url in agentx.json has no value: the project's developer sets the variable it names in agentx/.env to the bucket's address.");
		const parts = typeof url === "string" ? /^(https?:\/\/[^/]+)\/([^/]+)(?:\/(.+?))?\/?$/.exec(url) : null;
		if (parts === null) throw new Error(`services.bucket.url in agentx.json is ${JSON.stringify(url)}: it is https://<endpoint>/<bucket>, with a path in it if you like, such as https://eu2.contabostorage.com/my-bucket/agents.`);
		if (typeof accessKey !== "string" || typeof secretKey !== "string") throw new Error("services.bucket.accessKey and secretKey in agentx.json need values: the project's developer sets the variables they name in agentx/.env to the bucket's S3 keys.");
		if (publicUrl !== undefined && (typeof publicUrl !== "string" || !/^https?:\/\/[^/]+\/./.test(publicUrl))) {
			throw new Error(`services.bucket.publicUrl in agentx.json is ${JSON.stringify(publicUrl)}: it is the bucket's public address, such as https://eu2.contabostorage.com/<tenant id>:<bucket> on Contabo.`);
		}
		this.bucket = { endpoint: parts[1], bucket: parts[2], accessKey, secretKey };
		this.path = parts[3] === undefined ? "" : `${parts[3]}/`;
		this.publicUrl = bucketPublicUrl(config);
		this.agents = agents.map(({ name }) => name);
		const { files } = webApp(storage);
		const where = `agentx/storage/${webStorage}/files/`;
		this.web = { folder: webStorage, file: (path) => fileIn([files], path, where), files: where };
	}

	private async put(owner: Owner, body: Buffer): Promise<ApiResponse> {
		const given = jsonBody(body);
		if (given === undefined) return refused('The body must be JSON: { "file", "name"?, "public"?, "contentType"? }.');
		if (typeof given.file !== "string" || given.file === "") return refused(`"file" is a path in ${owner.files}.`);
		const name = given.name ?? basename(given.file);
		const key = this.key(owner.folder, name);
		if (typeof key !== "string") return key;
		if (given.public !== undefined && typeof given.public !== "boolean") return refused('"public" is true or false.');
		if (given.contentType !== undefined && typeof given.contentType !== "string") return refused('"contentType" is a string, such as "image/png".');
		if (given.public === true && this.publicUrl === undefined) {
			return refused("No file is public here: services.bucket.publicUrl in agentx.json has no value, which the project's developer sets. Upload it private, and give a link from url.");
		}
		let file: string;
		try {
			file = owner.file(given.file);
		} catch (error) {
			return refused((error as Error).message);
		}
		const type = (given.contentType as string | undefined) ?? contentTypes[extname(name as string).toLowerCase()] ?? "application/octet-stream";
		try {
			await putFile(this.bucket, key, file, type, given.public === true);
		} catch (error) {
			return failed(`${name} was not uploaded`, error);
		}
		return { status: 200, body: { name, bytes: statSync(file).size, ...(given.public === true ? { url: `${this.publicUrl}/${encodeKey(key)}` } : {}) } };
	}

	// The web app's link: to a file of its folder, or of the folder of the agent it names, for a preview.
	private webLink(body: Buffer): Promise<ApiResponse> | ApiResponse {
		const { agent } = jsonBody(body) ?? {};
		if (agent === undefined) return this.link(webStorage, body);
		if (typeof agent !== "string" || !this.agents.includes(agent)) return refused(`"agent" is the name of an agent agentx serve runs: ${this.agents.join(", ") || "none"}.`);
		return this.link(agent, body);
	}

	// A presigned link that downloads a file of the folder. One of a file that is not there would fail where nobody sees why, such as at Telegram,
	// so it is refused here. No link uploads: bucket.md says why.
	private async link(folder: string, body: Buffer): Promise<ApiResponse> {
		const given = jsonBody(body);
		if (given === undefined) return refused('The body must be JSON: { "name", "seconds"? }.');
		const key = this.key(folder, given.name);
		if (typeof key !== "string") return key;
		const { seconds = defaultSeconds } = given;
		if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1 || seconds > maxSeconds) return refused(`"seconds" is a whole number from 1 to ${maxSeconds} (7 days).`);
		try {
			if (!(await exists(this.bucket, key))) return { status: 404, body: { error: `You have no file "${given.name}" in the bucket.` } };
		} catch (error) {
			return failed(`No link to ${given.name}`, error);
		}
		const expiresAt = new Date(Date.now() + seconds * 1000).toISOString();
		return { status: 200, body: { url: await presignedUrl(this.bucket, key, seconds), expiresAt } };
	}

	private async list(folder: string, body: Buffer): Promise<ApiResponse> {
		const given = jsonBody(body) ?? {};
		const { prefix = "" } = given;
		if (typeof prefix !== "string") return refused('"prefix" is the start of the names to list, such as "images/".');
		const path = this.folder(folder);
		try {
			const files = await list(this.bucket, `${path}${prefix}`);
			return { status: 200, body: { files: files.map(({ key, size, modified }) => ({ name: key.slice(path.length), bytes: size, modified })) } };
		} catch (error) {
			return failed("Your files were not listed", error);
		}
	}

	private async delete(folder: string, body: Buffer): Promise<ApiResponse> {
		const given = jsonBody(body);
		if (given === undefined) return refused('The body must be JSON: { "name" }.');
		const key = this.key(folder, given.name);
		if (typeof key !== "string") return key;
		try {
			await deleteObject(this.bucket, key);
		} catch (error) {
			return failed(`${given.name} was not deleted`, error);
		}
		return { status: 200, body: { deleted: given.name } };
	}

	// The folder `name` in the bucket: an agent's or the web app's.
	private folder = (name: string) => `${this.path}${name}/`;

	// The key of the file `name` in the folder, or why `name` is none: a path of plain parts, so no name leads out of the folder.
	private key(folder: string, name: unknown): string | ApiResponse {
		if (typeof name !== "string" || name === "") return refused('"name" is the file\'s name in your folder, such as "images/cat.png".');
		if (name.length > 512 || name.split("/").some((part) => part === "" || part === "." || part === "..")) {
			return refused(`"${name}" is no plain name: at most 512 characters, no "/" first or last, and no empty, "." or ".." part.`);
		}
		return `${this.folder(folder)}${name}`;
	}
}

/** The bucket's public address in `config`, services.bucket in agentx.json, without a "/" last; undefined when it has none. */
export function bucketPublicUrl(config: unknown): string | undefined {
	const { publicUrl } = isObject(config) ? config : {};
	return typeof publicUrl === "string" && publicUrl !== "" ? publicUrl.replace(/\/$/, "") : undefined;
}

// An agent uploads from its directory and storage.
const agentOwner = (agent: ServiceAgent): Owner => ({ folder: agent.name, file: (path) => agentFile(agent, path), files: "your directory or storage" });

// The answer to a call the bucket failed, for the agent to tell a person.
const failed = (what: string, error: unknown): ApiResponse => ({ status: 502, body: { error: `${what}: ${(error as Error).message}.` } });
