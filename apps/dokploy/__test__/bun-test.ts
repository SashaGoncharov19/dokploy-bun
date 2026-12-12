import { readdirSync } from "node:fs";
import path from "node:path";
import { BUN_DIRS, BUN_FILES, VITEST_ONLY } from "./runners";

const root = path.resolve(import.meta.dir, "..");
const isReal = (file: string) => file.endsWith(".real.test.ts");

// *.real.test.ts drive Docker, git and the builders for real, so like vitest
// they only run under VITEST_REAL=true (`test:real`), and then nothing else does.
const targets =
	process.env.VITEST_REAL === "true"
		? [
				...BUN_DIRS.flatMap((dir) =>
					readdirSync(path.join(root, dir), { recursive: true })
						.map(String)
						.map((file) => `${dir}${file}`),
				),
				...BUN_FILES,
			]
				.filter((file) => isReal(file) && !VITEST_ONLY.includes(file))
				.map((file) => `./${file}`)
		: [
				// bun test treats path arguments as substring filters, so each directory keeps
				// its trailing slash: "__test__/logs" alone would also pick up logs-and-metrics.
				...BUN_DIRS.map((dir) => `./${dir}`),
				...BUN_FILES.map((file) => `./${file}`),
				"--path-ignore-patterns=**/*.real.test.ts",
			];

const proc = Bun.spawn(
	[
		process.execPath,
		"test",
		...targets,
		...VITEST_ONLY.map((file) => `--path-ignore-patterns=${file}`),
		...process.argv.slice(2),
	],
	{ cwd: root, stdio: ["inherit", "inherit", "inherit"] },
);

process.exit(await proc.exited);
