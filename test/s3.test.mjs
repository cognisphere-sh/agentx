// Tests of agentx's way to an S3 store, the AWS SDK set for stores that copy S3, against a fake S3: a file up and back, in parts when large, a listing,
// a check and a delete, presigned links, the parts a killed upload left, and a store that fails now and then.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { abortUploads, deleteObject, exists, getFile, list, presignedUrl, putFile } from "../dist/coordinator-runtime/services/shared/s3.js";
import { startFakeS3 } from "./fake-s3.mjs";

test("a file goes up and comes back, by a key of any characters, in parts when it is large; a listing, a check and a delete see it; presigned links get and put one", async (t) => {
	const s3 = await startFakeS3("a");
	t.after(() => s3.close());
	const bucket = { endpoint: s3.url, bucket: "b", accessKey: "a", secretKey: "s" };
	const dir = mkdtempSync(join(tmpdir(), "agentx-s3-"));
	writeFileSync(join(dir, "in"), "hello");
	const key = "main/a file & (one).txt";
	await putFile(bucket, key, join(dir, "in"), "text/plain", true);
	assert.deepEqual([s3.objects.get(`b/${key}`).headers["content-type"], s3.objects.get(`b/${key}`).headers["x-amz-acl"]], ["text/plain", "public-read"]);
	assert.deepEqual((await list(bucket, "main/")).map(({ key, size }) => [key, size]), [[key, 5]]);
	assert.equal(await exists(bucket, key), true);
	await getFile(bucket, key, join(dir, "out"));
	assert.equal(readFileSync(join(dir, "out"), "utf8"), "hello");

	// A large file goes up in parts, as the SDK splits it.
	const large = Buffer.alloc(6 * 1024 * 1024, "x");
	writeFileSync(join(dir, "large"), large);
	await putFile(bucket, "main/large", join(dir, "large"), "application/octet-stream");
	assert.equal(s3.objects.get("b/main/large").parts, 2);
	assert.ok(s3.objects.get("b/main/large").body.equals(large));

	const get = await presignedUrl(bucket, key, 60);
	assert.match(get, /\/b\/main\/a%20file%20%26%20%28one%29\.txt\?X-Amz-Algorithm=AWS4-HMAC-SHA256&.*X-Amz-Credential=a%2F\d{8}%2Fus-east-1%2Fs3%2Faws4_request&.*X-Amz-Expires=60&/);
	assert.equal(await (await fetch(get)).text(), "hello");
	assert.equal((await fetch(await presignedUrl(bucket, "main/put", 60, "PUT"), { method: "PUT", body: "put" })).status, 200);
	assert.equal(s3.objects.get("b/main/put").body.toString(), "put");

	await deleteObject(bucket, key);
	assert.equal(await exists(bucket, key), false);
	await assert.rejects(list({ ...bucket, accessKey: "another" }, ""), { status: 403, message: /^LIST : the store answered 403 InvalidAccessKeyId$/ });
});

test("the parts of an upload that never ended are aborted", async (t) => {
	const s3 = await startFakeS3("a");
	t.after(() => s3.close());
	const bucket = { endpoint: s3.url, bucket: "b", accessKey: "a", secretKey: "s" };
	s3.uploads.set("left", { key: "backups/x.tar.gz", headers: {}, parts: new Map([[1, Buffer.from("part")]]) });
	await abortUploads(bucket, "backups/");
	assert.equal(s3.uploads.size, 0);
});

test("a request the store fails with 5xx is tried again, three times in all; a refusal is not", async (t) => {
	let calls = 0;
	const server = createServer((request, response) => {
		calls++;
		if (calls === 1) return response.writeHead(503).end("<Error><Code>SlowDown</Code></Error>");
		response.writeHead(request.url.includes("refuse") ? 403 : 200, { "content-type": "application/xml" }).end("<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	const bucket = { endpoint: `http://127.0.0.1:${server.address().port}`, bucket: "b", accessKey: "a", secretKey: "s" };
	assert.deepEqual(await list(bucket, ""), []);
	assert.equal(calls, 2);
	await assert.rejects(list(bucket, "refuse"), { status: 403 });
	assert.equal(calls, 3);
});
