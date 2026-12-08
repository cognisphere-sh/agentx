// The web app's files in the agents' bucket, in its folder web/, through agentx serve, which holds the S3 keys.
import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CoordinatorError, callCoordinator } from "./coordinator.ts";
import { storageDir } from "./storage.ts";

/** The folder whose files the bucket takes, agentx/storage/web/files/. */
export const filesDir = join(storageDir, "files");

/** A file put in the bucket: its name, its size, and its lasting address when it is public. */
export type PutFile = { name: string; bytes: number; url?: string };

/** A file of the web app's folder in the bucket. */
export type BucketFile = { name: string; bytes: number; modified: string };

/** How a file is put: its name in the bucket, the file's own when left out; public; its type, from the name's when left out. */
export type PutOptions = { name?: string; public?: boolean; contentType?: string };

/** Puts a file of filesDir, given by its path in it or whole, in the bucket. A file of that name there is replaced. */
export function putFile(file: string, options: PutOptions = {}): Promise<PutFile> {
	return callCoordinator("services/bucket/web/put", { file, ...options });
}

// The caller picks the name, as a file of that name is replaced. The bucket takes a file by its path, so the upload is written
// to filesDir first, and removed after: the bucket keeps it, and the backups take filesDir.
/** Puts a file a person uploaded, such as from a server action's form, under the name given. */
export async function uploadFile(upload: File, options: { name: string; public?: boolean }): Promise<PutFile> {
	await mkdir(filesDir, { recursive: true });
	// A name of its own, so two uploads at once never write the same copy.
	const copy = join(filesDir, `upload-${randomUUID()}`);
	try {
		await writeFile(copy, upload.stream());
		return await putFile(copy, { ...options, contentType: upload.type || undefined });
	} finally {
		await rm(copy, { force: true });
	}
}

/** A link that downloads a file until it expires, or null when there is none; with agent, a file of that agent's, for a preview. */
export async function fileUrl(name: string, options: { seconds?: number; agent?: string } = {}): Promise<{ url: string; expiresAt: string } | null> {
	try {
		return await callCoordinator("services/bucket/web/url", { name, ...options });
	} catch (error) {
		if (error instanceof CoordinatorError && error.status === 404) return null;
		throw error;
	}
}

/** The web app's files in the bucket, those whose names start with prefix when given. */
export async function listFiles(prefix?: string): Promise<BucketFile[]> {
	const { files } = await callCoordinator<{ files: BucketFile[] }>("services/bucket/web/list", { prefix });
	return files;
}

/** Deletes a file of the web app's folder in the bucket. */
export async function deleteFile(name: string): Promise<void> {
	await callCoordinator("services/bucket/web/delete", { name });
}
