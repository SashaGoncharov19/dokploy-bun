// Bundles the API server and the CLI entrypoints with Bun.build - the Bun
// counterpart of upstream's esbuild.config.ts. The UI is built separately by
// `vite build` into dist/client and dist/server; server.ts loads that SSR bundle
// at runtime from ../dist/server/server.js, so it lands in dist-server/ next to it.
//
// Nothing is external. Upstream keeps the app's dependencies out of the bundle
// and ships node_modules with them; here the image ships no node_modules at all,
// like the api and schedules images. That drops ~880MB, about 300MB of it a
// Next.js install that only arrives as an optional peer of better-auth. Native
// addons (ssh2's sshcrypto, cpu-features) are copied next to the bundle by
// Bun.build and loaded from there.
//
// No build-time env inlining: Bun reads .env itself, and the Docker image ships
// one at runtime.
//
// Excluded from tsconfig.json like migration.ts and setup.ts, so Bun globals do
// not leak into the app's type program (pulling in bun-types globally rewrites
// `fetch` and breaks the test suite's fetch mocks).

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
