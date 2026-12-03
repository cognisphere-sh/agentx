// The bucket service: the agents' files in the project's S3 bucket, such as Contabo's Object Storage, through the project's keys, which no agent holds.
// Each agent has a folder of its own, `<path>/<agent>/`, and only it: it uploads a file of its directory or storage there, private or public, asks
// for a link that downloads one, or uploads one, until it expires, lists its files and deletes one. A public file is read by anyone at the bucket's
// public address, `publicUrl`, for good.

import { basename, extname } from "node:path";
import { statSync } from "node:fs";
import { isObject } from "../../project/config-values.js";
import type { ServiceAgent } from "../../agents/agent.js";
import { type AgentRequest, type ApiResponse, jsonBody, type Route } from "../../api-server.js";
import { agentFile } from "../shared/agent-file.js";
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

/** bucket: each agent's files in the project's bucket, in a folder of its own. */
export class BucketService extends Service {
	private bucket!: S3Bucket;
	// The folder the agents' folders are in, with a "/" last; "" for the bucket's top.
	private path = "";
	private publicUrl: string | undefined;

	override readonly routes: Route[] = [
		{
			method: "POST",
			path: "put",
			access: "agent",
			summary:
				'Uploads a file to your folder in the project\'s bucket: { file, name?, public?, contentType? }. "file" is a path in your directory or storage; "name", its name in your folder, such as "images/cat.png", the file\'s own name when left out; a file of that name is replaced. With "public": true, anyone can read it, for good, at the "url" the answer gives; otherwise only a link from "url" opens it. "contentType" comes from the name\'s extension when left out. Answers { name, bytes, url? }.',
			handle: (request) => this.put(request),
		},
		{
			method: "POST",
			path: "url",
			access: "agent",
			summary:
				'A link that downloads a file of your folder in the bucket: { name, seconds? }. Anyone with it can download the file until it expires, after "seconds", 3600 when left out, 604800 (7 days) at most. Answers { url, expiresAt }; refuses a name with no file.',
			handle: (request) => this.link(request, "GET"),
		},
		{
			method: "POST",
			path: "upload-url",
			access: "agent",
			summary:
				'A link with which anyone can upload one file into your folder in the bucket, by an HTTP PUT of its bytes: { name, seconds? }, which expires as a "url" link does. The file is private, and replaces one of that name. Answers { url, method: "PUT", expiresAt }.',
			handle: (request) => this.link(request, "PUT"),
		},
		{
			method: "POST",
			path: "list",
			access: "agent",
			summary: 'Your files in the bucket: { prefix? }, only those whose names start with "prefix" when given. Answers { files: [{ name, bytes, modified }] }.',
			handle: (request) => this.list(request),
		},
		{ method: "POST", path: "delete", access: "agent", summary: "Deletes a file of your folder in the bucket: { name }. Answers { deleted }.", handle: (request) => this.delete(request) },
	];

	override onStart({ config }: ServiceContext): void {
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
		this.publicUrl = publicUrl?.replace(/\/$/, "");
	}

	private async put({ agent, body }: AgentRequest): Promise<ApiResponse> {
		const given = jsonBody(body);
		if (given === undefined) return refused('The body must be JSON: { "file", "name"?, "public"?, "contentType"? }.');
		if (typeof given.file !== "string" || given.file === "") return refused('"file" is a path in your directory or storage.');
		const name = given.name ?? basename(given.file);
		const key = this.key(agent, name);
		if (typeof key !== "string") return key;
		if (given.public !== undefined && typeof given.public !== "boolean") return refused('"public" is true or false.');
		if (given.contentType !== undefined && typeof given.contentType !== "string") return refused('"contentType" is a string, such as "image/png".');
		if (given.public === true && this.publicUrl === undefined) {
			return refused("No file is public here: services.bucket.publicUrl in agentx.json has no value, which the project's developer sets. Upload it private, and give a link from url.");
		}
		let file: string;
		try {
			file = agentFile(agent, given.file);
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

	// A presigned link to a file of the agent's folder: GET downloads it, PUT uploads one. A GET link of a file that is not there would fail where
	// nobody sees why, such as at Telegram, so it is refused here.
	private async link({ agent, body }: AgentRequest, method: "GET" | "PUT"): Promise<ApiResponse> {
		const given = jsonBody(body);
		if (given === undefined) return refused('The body must be JSON: { "name", "seconds"? }.');
		const key = this.key(agent, given.name);
		if (typeof key !== "string") return key;
		const { seconds = defaultSeconds } = given;
		if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1 || seconds > maxSeconds) return refused(`"seconds" is a whole number from 1 to ${maxSeconds} (7 days).`);
		if (method === "GET") {
			try {
				if (!(await exists(this.bucket, key))) return { status: 404, body: { error: `You have no file "${given.name}" in the bucket.` } };
			} catch (error) {
				return failed(`No link to ${given.name}`, error);
			}
		}
		const now = new Date();
		const expiresAt = new Date(now.getTime() + seconds * 1000).toISOString();
		return { status: 200, body: { url: await presignedUrl(this.bucket, key, seconds, method, now), ...(method === "PUT" ? { method } : {}), expiresAt } };
	}

	private async list({ agent, body }: AgentRequest): Promise<ApiResponse> {
		const given = jsonBody(body) ?? {};
		const { prefix = "" } = given;
		if (typeof prefix !== "string") return refused('"prefix" is the start of the names to list, such as "images/".');
		const folder = this.folder(agent);
		try {
			const files = await list(this.bucket, `${folder}${prefix}`);
			return { status: 200, body: { files: files.map(({ key, size, modified }) => ({ name: key.slice(folder.length), bytes: size, modified })) } };
		} catch (error) {
			return failed("Your files were not listed", error);
		}
	}

	private async delete({ agent, body }: AgentRequest): Promise<ApiResponse> {
		const given = jsonBody(body);
		if (given === undefined) return refused('The body must be JSON: { "name" }.');
		const key = this.key(agent, given.name);
		if (typeof key !== "string") return key;
		try {
			await deleteObject(this.bucket, key);
		} catch (error) {
			return failed(`${given.name} was not deleted`, error);
		}
		return { status: 200, body: { deleted: given.name } };
	}

	private folder = (agent: ServiceAgent) => `${this.path}${agent.name}/`;

	// The key of the file `name` in the agent's folder, or why `name` is none: a path of plain parts, so no name leads out of the folder.
	private key(agent: ServiceAgent, name: unknown): string | ApiResponse {
		if (typeof name !== "string" || name === "") return refused('"name" is the file\'s name in your folder, such as "images/cat.png".');
		if (name.length > 512 || name.split("/").some((part) => part === "" || part === "." || part === "..")) {
			return refused(`"${name}" is no plain name: at most 512 characters, no "/" first or last, and no empty, "." or ".." part.`);
		}
		return `${this.folder(agent)}${name}`;
	}
}

const refused = (error: string): ApiResponse => ({ status: 400, body: { error } });

// The answer to a call the bucket failed, for the agent to tell a person.
const failed = (what: string, error: unknown): ApiResponse => ({ status: 502, body: { error: `${what}: ${(error as Error).message}.` } });
