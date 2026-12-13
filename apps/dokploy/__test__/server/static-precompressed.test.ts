import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createStaticHandler } from "@/server/static";

const source = "console.log('dokploy');\n".repeat(200);
let dir: string;
let server: http.Server;
let base: string;

beforeAll(async () => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "static-"));
	fs.mkdirSync(path.join(dir, "assets"));
	const file = path.join(dir, "assets", "app.js");
	fs.writeFileSync(file, source);
	fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(source));
	fs.writeFileSync(`${file}.gz`, zlib.gzipSync(source));
	fs.writeFileSync(path.join(dir, "assets", "plain.css"), "body{}");

	const serve = createStaticHandler(dir);
	server = http.createServer((req, res) =>
		serve(req, res, new URL(req.url ?? "/", "http://localhost")),
	);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
	server.close();
	fs.rmSync(dir, { recursive: true, force: true });
});

// `decompress: false` keeps Bun's fetch from undoing the encoding under test.
const get = (pathname: string, acceptEncoding?: string) =>
	fetch(base + pathname, {
		headers: acceptEncoding ? { "accept-encoding": acceptEncoding } : {},
		decompress: false,
	} as RequestInit);

describe("createStaticHandler precompressed assets", () => {
	test("serves the brotli sibling when the browser accepts br", async () => {
		const res = await get("/assets/app.js", "gzip, deflate, br");
		expect(res.headers.get("content-encoding")).toBe("br");
		expect(res.headers.get("content-type")).toBe(
			"text/javascript; charset=utf-8",
		);
		expect(res.headers.get("vary")).toBe("accept-encoding");
		const body = Buffer.from(await res.arrayBuffer());
		expect(Number(res.headers.get("content-length"))).toBe(body.length);
		expect(zlib.brotliDecompressSync(body).toString()).toBe(source);
	});

	test("falls back to gzip when br is not accepted", async () => {
		const res = await get("/assets/app.js", "gzip");
		expect(res.headers.get("content-encoding")).toBe("gzip");
		const body = Buffer.from(await res.arrayBuffer());
		expect(zlib.gunzipSync(body).toString()).toBe(source);
	});

	test("honours q=0 as a refusal", async () => {
		const res = await get("/assets/app.js", "br;q=0, gzip;q=0.5");
		expect(res.headers.get("content-encoding")).toBe("gzip");
	});

	test("serves the original file when no encoding is accepted", async () => {
		const res = await get("/assets/app.js");
		expect(res.headers.get("content-encoding")).toBeNull();
		expect(await res.text()).toBe(source);
	});

	test("serves files that have no compressed sibling unchanged", async () => {
		const res = await get("/assets/plain.css", "br, gzip");
		expect(res.headers.get("content-encoding")).toBeNull();
		expect(await res.text()).toBe("body{}");
		expect(res.headers.get("cache-control")).toBe(
			"public, max-age=31536000, immutable",
		);
	});
});
