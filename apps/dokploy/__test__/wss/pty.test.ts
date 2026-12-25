import { describe, expect, it } from "bun:test";
import { spawnPty } from "../../server/wss/pty";

const run = (script: string) =>
	new Promise<{ output: string; exitCode: number }>((resolve) => {
		let output = "";
		const pty = spawnPty("sh", ["-c", script]);
		pty.onData((data) => {
			output += data;
		});
		pty.onExit((exitCode) => resolve({ output, exitCode }));
	});

describe("spawnPty", () => {
	it("reports the exit code of the process, not the status of the PTY", async () => {
		expect((await run("exit 0")).exitCode).toBe(0);
		expect((await run("exit 7")).exitCode).toBe(7);
	});

	it("delivers all output before reporting the exit", async () => {
		const { output } = await run("seq 1 5000; echo done");
		expect(output.trimEnd().endsWith("done")).toBe(true);
	});
});
