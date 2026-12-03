// A fake S3 on localhost for the tests of the backups and the bucket service: path-style, the calls agentx makes (ListObjectsV2, PutObject, GetObject,
// HeadObject, DeleteObject, and an upload in parts) on any bucket, objects kept in memory with the headers they were put with. It takes a request whose
// signature, or presigned URL, names its access key, and checks nothing else of the signature, which is the AWS SDK's.

import { createServer } from "node:http";

/** Starts a fake S3 that takes the access key `accessKey`; `objects` maps `<bucket>/<key>` to an object's bytes and headers. */
export async function startFakeS3(accessKey) {
	const objects = new Map();
	// Uploads in parts, by their id: the key, the headers it began with, and its parts by number.
	const uploads = new Map();
	const server = createServer(async (request, response) => {
		const url = new URL(request.url, "http://localhost");
		const [, bucket, ...rest] = url.pathname.split("/");
		const key = rest.map(decodeURIComponent).join("/");
		const chunks = [];
		for await (const chunk of request) chunks.push(chunk);
		const reply = (status, body = "", headers = {}) => response.writeHead(status, headers).end(body);
		const xml = (status, body) => reply(status, `<?xml version="1.0" encoding="UTF-8"?>${body}`, { "content-type": "application/xml" });
		const error = (status, code) => xml(status, `<Error><Code>${code}</Code><Message>${code}</Message></Error>`);
		const credential = request.headers.authorization ?? `Credential=${url.searchParams.get("X-Amz-Credential")}`;
		if (!credential.includes(`Credential=${accessKey}/`)) return error(403, "InvalidAccessKeyId");
		const uploadId = url.searchParams.get("uploadId");
		if (request.method === "POST" && url.searchParams.has("uploads")) {
			const id = `upload-${uploads.size + 1}`;
			uploads.set(id, { key, headers: request.headers, parts: new Map() });
			return xml(200, `<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
		}
		if (uploadId !== null) {
			const upload = uploads.get(uploadId);
			if (upload === undefined) return error(404, "NoSuchUpload");
			if (request.method === "PUT") {
				upload.parts.set(Number(url.searchParams.get("partNumber")), Buffer.concat(chunks));
				return reply(200, "", { etag: `"part-${url.searchParams.get("partNumber")}"` });
			}
			uploads.delete(uploadId);
			if (request.method === "DELETE") return reply(204);
			const body = Buffer.concat([...upload.parts].sort(([a], [b]) => a - b).map(([, part]) => part));
			objects.set(`${bucket}/${key}`, { body, headers: upload.headers, modified: new Date(), parts: upload.parts.size });
			return xml(200, `<CompleteMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><ETag>"x"</ETag></CompleteMultipartUploadResult>`);
		}
		if (request.method === "GET" && url.searchParams.has("uploads")) {
			const open = [...uploads].map(([id, { key }]) => `<Upload><Key>${key}</Key><UploadId>${id}</UploadId></Upload>`);
			return xml(200, `<ListMultipartUploadsResult><Bucket>${bucket}</Bucket><IsTruncated>false</IsTruncated>${open.join("")}</ListMultipartUploadsResult>`);
		}
		if (request.method === "GET" && key === "") {
			const prefix = url.searchParams.get("prefix") ?? "";
			const max = Number(url.searchParams.get("max-keys") ?? 1000);
			// In the order of their keys, as S3 lists them.
			const found = [...objects].filter(([name]) => name.startsWith(`${bucket}/${prefix}`)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, max);
			const contents = found.map(([name, { body, modified }]) => `<Contents><Key>${name.slice(bucket.length + 1)}</Key><LastModified>${modified.toISOString()}</LastModified><ETag>"x"</ETag><Size>${body.length}</Size></Contents>`);
			return xml(200, `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${bucket}</Name><Prefix>${prefix}</Prefix><KeyCount>${found.length}</KeyCount><MaxKeys>${max}</MaxKeys><IsTruncated>false</IsTruncated>${contents.join("")}</ListBucketResult>`);
		}
		const object = objects.get(`${bucket}/${key}`);
		if (request.method === "PUT") {
			objects.set(`${bucket}/${key}`, { body: Buffer.concat(chunks), headers: request.headers, modified: new Date() });
			return reply(200, "", { etag: '"x"' });
		}
		if (request.method === "GET") return object === undefined ? error(404, "NoSuchKey") : reply(200, object.body, { "content-length": object.body.length });
		if (request.method === "HEAD") return reply(object === undefined ? 404 : 200);
		if (request.method === "DELETE") {
			objects.delete(`${bucket}/${key}`);
			return reply(204);
		}
		error(405, "MethodNotAllowed");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { url: `http://127.0.0.1:${server.address().port}`, objects, uploads, close: () => server.close() };
}
