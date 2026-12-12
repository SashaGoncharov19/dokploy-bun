// Bundles the API server and the CLI entrypoints with Bun.build - the Bun
// counterpart of upstream's esbuild.config.ts. The UI is built separately by
// `vite build` into dist/client and dist/server; server.ts loads that SSR bundle
// at runtime from ../dist/server/server.js, so it lands in dist-server/ next to it.
//
// No build-time env inlining: Bun reads .env itself, and the Docker image ships
// one at runtime.
//
// Excluded from tsconfig.json like migration.ts and setup.ts, so Bun globals do
// not leak into the app's type program (pulling in bun-types globally rewrites
// `fetch` and breaks the test suite's fetch mocks).

import fs from "node:fs";
import path from "node:path";
import type { BunPlugin } from "bun";

const appDir = path.resolve(import.meta.dir, "..");

const runtimeDependencies = new Set(
	Object.keys(
		JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"))
			.dependencies ?? {},
	),
);

const isBare = (specifier: string) =>
	!specifier.startsWith(".") &&
	!path.isAbsolute(specifier) &&
	!specifier.startsWith("node:") &&
	!specifier.startsWith("bun:") &&
	!specifier.startsWith("@/") &&
	!specifier.startsWith("~/") &&
	!specifier.startsWith("@dokploy/server");

const packageName = (specifier: string) =>
	specifier.startsWith("@")
		? specifier.split("/").slice(0, 2).join("/")
		: (specifier.split("/")[0] ?? specifier);

const resolveFrom = (specifier: string, dir: string) => {
	try {
		return fs.realpathSync(Bun.resolveSync(specifier, dir));
	} catch {
		return null;
	}
};

// Bun installs isolated: the bundle in dist-server/ resolves bare imports from
// this app's node_modules only, and the image keeps just its `dependencies`.
// So exactly those stay external and everything else is bundled - the same rule
// as upstream's esbuild plugin. A dependency is bundled too when the importing
// workspace (packages/server) resolves a different copy than this app would, so
// it runs against the same version as in development.
const externalizeRuntimeDependencies: BunPlugin = {
	name: "externalize-runtime-dependencies",
	setup(build) {
		build.onResolve({ filter: /.*/ }, (args) => {
			if (!isBare(args.path) || !args.importer) return undefined;
			if (!runtimeDependencies.has(packageName(args.path))) return undefined;
			const fromImporter = resolveFrom(args.path, path.dirname(args.importer));
			const fromApp = resolveFrom(args.path, appDir);
			if (fromImporter === null || fromImporter === fromApp) {
				return { path: args.path, external: true };
			}
			return undefined;
		});
	},
};

const output = await Bun.build({
	entrypoints: [
		"server/server.ts",
		"migration.ts",
		"wait-for-postgres.ts",
		"reset-password.ts",
		"reset-2fa.ts",
		"transfer-ownership.ts",
		"scripts/migrate-auth-secret.ts",
	],
	outdir: "dist-server",
	target: "bun",
	format: "esm",
	// Keeps the lazily imported API routes and their dependencies out of startup.
	splitting: true,
	minify: true,
	sourcemap: "external",
	plugins: [externalizeRuntimeDependencies],
	// Bun.build inlines the build machine's NODE_ENV by default, folding
	// server.ts's `isProd` to false in any build not run under NODE_ENV=production.
	// The runtime decides instead, as it does under node.
	define: { "process.env.NODE_ENV": "process.env.NODE_ENV" },
	naming: {
		entry: "[name].mjs",
		chunk: "chunks/[name]-[hash].mjs",
	},
});

if (!output.success) {
	for (const log of output.logs) {
		console.error(log);
	}
	process.exit(1);
}
