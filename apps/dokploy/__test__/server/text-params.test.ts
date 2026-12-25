import { describe, expect, it } from "bun:test";
import "@dokploy/server/db/text-params";
import { boolean, integer, pgTable, text } from "drizzle-orm/pg-core";

// Asks the columns directly, as drizzle does for every parameter: other suites
// in this process mock both the schema and drizzle-orm's operators.
const table = pgTable("t", {
	installationId: text("installationId"),
	limit: integer("limit"),
	active: boolean("active"),
});

describe("text column parameters", () => {
	it("binds the numeric ids GitHub sends as strings", () => {
		// Bun.sql would send these as int4/int8, and Postgres has no text = integer.
		const { installationId } = table;

		expect(installationId.mapToDriverValue(424242)).toBe("424242");
		expect(installationId.mapToDriverValue(3141592653)).toBe("3141592653");
	});

	it("leaves strings, and columns of other types, alone", () => {
		expect(table.installationId.mapToDriverValue("42")).toBe("42");
		expect(table.limit.mapToDriverValue(3)).toBe(3);
		expect(table.active.mapToDriverValue(true)).toBe(true);
	});
});
