import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const drizzleDir = path.join(import.meta.dir, "../../drizzle");
const { entries } = JSON.parse(
	readFileSync(path.join(drizzleDir, "meta/_journal.json"), "utf8"),
) as { entries: { tag: string; when: number }[] };

// Upstream generated it and never listed it; it has never run anywhere.
const ORPHANS = ["0130_abandoned_dagger"];

// Drizzle runs what the journal lists and nothing else. An upstream sync once
// brought seven SQL files and lost their entries, which no other check noticed.
describe("migrations journal", () => {
	it("lists every migration file exactly once", () => {
		const files = readdirSync(drizzleDir)
			.filter((file) => file.endsWith(".sql"))
			.map((file) => file.slice(0, -".sql".length))
			.filter((tag) => !ORPHANS.includes(tag));

		expect(entries.map(({ tag }) => tag).sort()).toEqual(files.sort());
	});

	it("is ordered by date, or existing installations skip entries", () => {
		const dates = entries.map(({ when }) => when);

		expect(dates).toEqual([...new Set(dates)].sort((a, b) => a - b));
	});
});
