import { readdirSync } from "node:fs";
import path from "node:path";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";
import { BUN_DIRS, BUN_FILES, VITEST_ONLY } from "./runners";

const bunOwnedFiles = () =>
	[
		...BUN_DIRS.flatMap((dir) =>
			readdirSync(path.resolve(__dirname, "..", dir), { recursive: true })
				.map(String)
				.filter((file) => /\.test\.tsx?$/.test(file))
				.map((file) => `${dir}${file}`),
		),
		...BUN_FILES,
	].filter((file) => !VITEST_ONLY.includes(file));

// *.real.test.ts run Docker, git and builders for real and take minutes, so they get their own command.
const realTests = "**/*.real.test.ts";
const onlyRealTests = process.env.VITEST_REAL === "true";

export default defineConfig({
	test: {
		include: onlyRealTests
			? [`__test__/${realTests}`]
			: ["__test__/**/*.test.ts"],
		// Everything bun test owns - see runners.ts, which both runners read.
		// Listed per file so the VITEST_ONLY suites inside bun directories stay here.
		exclude: [
			"**/node_modules/**",
			"**/dist/**",
			"**/.docker/**",
			...bunOwnedFiles().map((file) => `**/${file}`),
			...(onlyRealTests ? [] : [realTests]),
		],
		pool: "forks",
		// Reloading node_modules for every file was most of the run time; setup.ts
		// resets the module graph and env between files instead.
		isolate: false,
		// The first test of a file pays for importing @dokploy/server after resetModules.
		testTimeout: 20_000,
		setupFiles: [path.resolve(__dirname, "setup.ts")],
	},
	define: {
		"process.env": {
			NODE: "test",
			GITHUB_CLIENT_ID: "test",
			GITHUB_CLIENT_SECRET: "test",
			GOOGLE_CLIENT_ID: "test",
			GOOGLE_CLIENT_SECRET: "test",
		},
	},
	plugins: [
		tsconfigPaths({
			projects: [path.resolve(__dirname, "../tsconfig.json")],
		}),
	],
	resolve: {
		alias: {
			"@dokploy/server": path.resolve(
				__dirname,
				"../../../packages/server/src",
			),
		},
	},
});
