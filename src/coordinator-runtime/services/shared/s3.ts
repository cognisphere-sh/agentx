// agentx's way to an S3 store, such as Contabo's Object Storage, through the AWS SDK set for stores that copy S3: for agentx's backups and its bucket
// service. Put a file, get one into a file, check, list and delete objects, and sign a link.

import {
	AbortMultipartUploadCommand,
	DeleteObjectCommand,
	GetObjectCommand,
	HeadObjectCommand,
	ListMultipartUploadsCommand,
	paginateListObjectsV2,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, createWriteStream, rmSync } from "node:fs";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** A bucket of an S3 store, and the keys to it. */
export interface S3Bucket {
	/** The store's address, such as `https://eu2.contabostorage.com`. */
	endpoint: string;
	bucket: string;
	accessKey: string;
	secretKey: string;
}

/** An object a listing gives: its key, its size in bytes, and when it was last written. */
export interface S3Object {
	key: string;
	size: number;
	modified: string;
}

/** Uploads the file `file` as `key`, replacing an object with that key: in parts, when it is large. `type` is its content type; `publicRead` lets anyone read it. */
export async function putFile(bucket: S3Bucket, key: string, file: string, type: string, publicRead = false): Promise<void> {
	await attempt(`PUT ${key}`, () =>
		new Upload({ client: client(bucket), params: { Bucket: bucket.bucket, Key: key, Body: createReadStream(file), ContentType: type, ...(publicRead ? { ACL: "public-read" } : {}) } }).done(),
	);
}

/** Downloads the object `key` into the file `file`. */
export async function getFile(bucket: S3Bucket, key: string, file: string): Promise<void> {
	await attempt(`GET ${key}`, async () => {
		const { Body } = await client(bucket).send(new GetObjectCommand({ Bucket: bucket.bucket, Key: key }));
		try {
			await pipeline(Body as Readable, createWriteStream(file));
		} catch (error) {
			rmSync(file, { force: true });
			throw error;
		}
	});
}

/** Whether the bucket has an object `key`. */
export async function exists(bucket: S3Bucket, key: string): Promise<boolean> {
	try {
		await client(bucket).send(new HeadObjectCommand({ Bucket: bucket.bucket, Key: key }));
		return true;
	} catch (error) {
		if (statusOf(error) === 404) return false;
		throw failure(`HEAD ${key}`, error);
	}
}

/** Deletes the object `key`; one that is not there is no error. */
export const deleteObject = (bucket: S3Bucket, key: string) => attempt(`DELETE ${key}`, () => client(bucket).send(new DeleteObjectCommand({ Bucket: bucket.bucket, Key: key })));

/** The objects whose keys start with `prefix`, in the order of their keys, at most `max` of them. */
export async function list(bucket: S3Bucket, prefix: string, max = Number.POSITIVE_INFINITY): Promise<S3Object[]> {
	return attempt(`LIST ${prefix}`, async () => {
		const objects: S3Object[] = [];
		for await (const page of paginateListObjectsV2({ client: client(bucket) }, { Bucket: bucket.bucket, Prefix: prefix, MaxKeys: Math.min(max, 1000) })) {
			for (const { Key, Size, LastModified } of page.Contents ?? []) {
				if (Key !== undefined) objects.push({ key: Key, size: Size ?? 0, modified: LastModified?.toISOString() ?? "" });
			}
			if (objects.length >= max) break;
		}
		return objects.slice(0, max);
	});
}

/** Aborts each upload in parts under `prefix` that never ended, as one a killed process left, which the store keeps, unseen, until then. */
export async function abortUploads(bucket: S3Bucket, prefix: string): Promise<void> {
	await attempt(`ABORT ${prefix}`, async () => {
		const { Uploads = [] } = await client(bucket).send(new ListMultipartUploadsCommand({ Bucket: bucket.bucket, Prefix: prefix }));
		for (const { Key, UploadId } of Uploads) await client(bucket).send(new AbortMultipartUploadCommand({ Bucket: bucket.bucket, Key, UploadId }));
	});
}

/** A URL with which anyone can GET the object `key`, or PUT one there with `method` PUT, for `seconds` from `now`, at most 7 days, as S3 allows. */
export function presignedUrl(bucket: S3Bucket, key: string, seconds: number, method: "GET" | "PUT" = "GET", now = new Date()): Promise<string> {
	const command = method === "GET" ? new GetObjectCommand({ Bucket: bucket.bucket, Key: key }) : new PutObjectCommand({ Bucket: bucket.bucket, Key: key });
	return getSignedUrl(client(bucket), command, { expiresIn: seconds, signingDate: now });
}

/** `key` as a URL's path writes it: each part between slashes encoded, as S3 signs it. */
export const encodeKey = (key: string) => key.split("/").map(encode).join("/");

// S3's encoding: every byte but letters, digits and -_.~, so also !'()* which encodeURIComponent keeps.
const encode = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

// One client per bucket, kept while the bucket's settings are.
const clients = new WeakMap<S3Bucket, S3Client>();

// The bucket's client, set for stores that copy S3:
// - path-style requests, <endpoint>/<bucket>/<key>, as Contabo serves no bucket at a host of its own;
// - the region us-east-1, which the SDK needs and Contabo takes, as any;
// - checksums only where S3 requires them, as such stores may refuse the ones the SDK adds by default;
// - three tries of a request that fails or stalls, as Contabo's stalls on some and fails others now and then: a try ends when the store sends
//   nothing for a minute, however long a large upload takes.
function client(bucket: S3Bucket): S3Client {
	let made = clients.get(bucket);
	if (made === undefined) {
		made = new S3Client({
			endpoint: bucket.endpoint,
			region: "us-east-1",
			forcePathStyle: true,
			credentials: { accessKeyId: bucket.accessKey, secretAccessKey: bucket.secretKey },
			requestChecksumCalculation: "WHEN_REQUIRED",
			responseChecksumValidation: "WHEN_REQUIRED",
			maxAttempts: 3,
			requestHandler: { connectionTimeout: 10_000, socketTimeout: 60_000 },
		});
		clients.set(bucket, made);
	}
	return made;
}

// Runs `work`, a request named `what`, and throws what the store answered in words a person reads.
async function attempt<T>(what: string, work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		throw failure(what, error);
	}
}

/** A request the store refused or never answered: `status` is the store's answer, absent when there was none. */
export class S3Error extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message);
	}
}

const statusOf = (error: unknown) => (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

function failure(what: string, error: unknown): S3Error {
	const status = statusOf(error);
	const { name, message } = error as Error;
	return new S3Error(`${what}: ${status === undefined ? `the store did not answer (${message || name})` : `the store answered ${status} ${name}`}`, status);
}
