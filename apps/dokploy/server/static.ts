import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

const MIME_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".ico": "image/x-icon",
	".txt": "text/plain; charset=utf-8",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".map": "application/json; charset=utf-8",
	".wasm": "application/wasm",
	".webmanifest": "application/manifest+json",
};

// Siblings written at build time by scripts/compress-assets.ts, in order of preference.
const PRECOMPRESSED = [
	["br", ".br"],
	["gzip", ".gz"],
] as const;

const acceptsEncoding = (header: string | undefined, encoding: string) =>
	(header ?? "").split(",").some((part) => {
		const [name, ...params] = part.trim().split(";");
		if (name?.trim().toLowerCase() !== encoding) return false;
		const q = params.find((param) => param.trim().startsWith("q="));
		return !q || Number(q.trim().slice(2)) > 0;
	});

export const createStaticHandler = (distDir: string) => {
	return (req: IncomingMessage, res: ServerResponse, url: URL) => {
		if (req.method !== "GET" && req.method !== "HEAD") {
			res.writeHead(404).end();
			return;
		}

		const pathname = decodeURIComponent(url.pathname);
		const filePath = path.join(distDir, pathname);
		if (!filePath.startsWith(distDir)) {
			res.writeHead(403).end();
			return;
		}

		if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
			res.writeHead(404).end();
			return;
		}

		const cacheControl = pathname.startsWith("/assets/")
			? "public, max-age=31536000, immutable"
			: "public, max-age=0, must-revalidate";
		const variant = PRECOMPRESSED.find(
			([encoding, suffix]) =>
				acceptsEncoding(req.headers["accept-encoding"], encoding) &&
				fs.existsSync(filePath + suffix),
		);
		const servedPath = variant ? filePath + variant[1] : filePath;
		res.writeHead(200, {
			"content-type":
				MIME_TYPES[path.extname(filePath).toLowerCase()] ??
				"application/octet-stream",
			"cache-control": cacheControl,
			"content-length": fs.statSync(servedPath).size,
			vary: "accept-encoding",
			...(variant ? { "content-encoding": variant[0] } : {}),
		});
		fs.createReadStream(servedPath).pipe(res);
	};
};
