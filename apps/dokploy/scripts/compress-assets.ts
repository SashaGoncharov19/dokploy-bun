// Writes .br and .gz siblings for the client build, which server/static.ts serves
// to browsers that accept them. Compressing once at build time costs nothing per
// request, and nothing in front of the panel compresses: the server streams files
// as they are, and the default Traefik setup adds no compress middleware.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const clientDir = path.resolve(import.meta.dir, "../dist/client");
const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|txt|xml|webmanifest|wasm)$/;
// Below this a compressed response saves less than its own headers cost.
const MIN_SIZE = 1024;

const walk = (dir: string): string[] =>
	fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		return entry.isDirectory() ? walk(full) : [full];
	});

let raw = 0;
let brotli = 0;
let count = 0;
for (const file of walk(clientDir)) {
	if (!COMPRESSIBLE.test(file)) continue;
	const data = fs.readFileSync(file);
	if (data.length < MIN_SIZE) continue;
	const br = zlib.brotliCompressSync(data, {
		params: {
			[zlib.constants.BROTLI_PARAM_QUALITY]: zlib.constants.BROTLI_MAX_QUALITY,
			[zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
		},
	});
	const gz = zlib.gzipSync(data, { level: zlib.constants.Z_BEST_COMPRESSION });
	if (br.length < data.length) fs.writeFileSync(`${file}.br`, br);
	if (gz.length < data.length) fs.writeFileSync(`${file}.gz`, gz);
	raw += data.length;
	brotli += Math.min(br.length, data.length);
	count++;
}

console.log(
	`Compressed ${count} assets: ${(raw / 1024 / 1024).toFixed(1)}MB -> ${(brotli / 1024 / 1024).toFixed(1)}MB brotli`,
);
