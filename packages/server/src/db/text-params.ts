import { PgText } from "drizzle-orm/pg-core";

/**
 * Bun.sql types a parameter after its JS value, so comparing a text column with
 * a number fails with "operator does not exist: text = integer". postgres.js,
 * which upstream runs on, sends text and lets Postgres infer the type. Values
 * from untyped JSON reach queries this way: GitHub sends `installation.id` and
 * `pull_request.id` as numbers, and both are stored as text.
 */
PgText.prototype.mapToDriverValue = (value: unknown) =>
	typeof value === "number" ||
	typeof value === "bigint" ||
	typeof value === "boolean"
		? String(value)
		: value;
