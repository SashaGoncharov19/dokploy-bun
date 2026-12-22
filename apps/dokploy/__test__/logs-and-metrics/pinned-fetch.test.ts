import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	jest,
	mock,
	spyOn,
} from "bun:test";
import * as nodeDns from "node:dns";
import * as constants from "@dokploy/server/constants";

/**
 * The bun half of provider-fetch.test.ts. That suite runs on vitest under Node,
 * where fetch honours an undici dispatcher, so it cannot see whether the
 * address check happens on the runtime we ship.
 */

const actualDns = { ...nodeDns };
const actualConstants = { ...constants };
const previousFetch = globalThis.fetch;

const lookup = jest.fn();
mock.module("node:dns", () => ({ ...actualDns, lookup }));

const setCloud = (isCloud: boolean) =>
	mock.module("@dokploy/server/constants", () => ({
		...actualConstants,
		IS_CLOUD: isCloud,
	}));

let guardedFetch: typeof fetch;
let providerFetch: (url: string, init?: RequestInit) => Promise<Response>;
let server: ReturnType<typeof Bun.serve>;
let requests: { host: string | null; method: string; body: string }[] = [];

const resolvesTo = (...addresses: string[]) =>
	lookup.mockImplementation(
		(_host: string, _options: unknown, callback: Function) =>
			callback(
				null,
				addresses.map((address) => ({
					address,
					family: address.includes(":") ? 6 : 4,
				})),
			),
	);

beforeAll(async () => {
	// The query forces a fresh instance: another test file may already have loaded
	// provider-fetch, and builtins such as node:dns stay bound to the real lookup.
	const freshModule: string =
		"../../../../packages/server/src/services/logs-and-metrics/provider-fetch.ts?pinned-fetch";
	({ guardedFetch, providerFetch } = await import(freshModule));
	// Suites sharing this process leave their stubbed fetch installed.
	globalThis.fetch = Bun.fetch as typeof fetch;
	server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (request) => {
			requests.push({
				host: request.headers.get("host"),
				method: request.method,
				body: await request.text(),
			});
			return new URL(request.url).pathname === "/redirect"
				? Response.redirect("http://169.254.169.254/", 302)
				: new Response("ok");
		},
	});
});

afterAll(() => {
	server.stop(true);
	globalThis.fetch = previousFetch;
	mock.module("node:dns", () => ({ ...actualDns, default: actualDns }));
	mock.module("@dokploy/server/constants", () => actualConstants);
});

beforeEach(() => {
	lookup.mockReset();
	setCloud(false);
	requests = [];
});

describe("guardedFetch under Bun", () => {
	it("rejects a hostname when any resolved address is a metadata address", async () => {
		// The reachable address comes first, so without the check the request succeeds.
		resolvesTo("127.0.0.1", "169.254.169.254");

		for (const send of [guardedFetch, providerFetch]) {
			await expect(
				send(`http://attacker.example.com:${server.port}/`),
			).rejects.toThrow(/blocked address/);
		}
		expect(lookup).toHaveBeenCalledTimes(2);
		expect(requests).toEqual([]);
	});

	it("rejects a hostname resolving to a private address in cloud", async () => {
		setCloud(true);
		for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
			resolvesTo(address);
			await expect(
				guardedFetch(`http://loki.example.com:${server.port}/`),
			).rejects.toThrow(/blocked address/);
		}
		expect(requests).toEqual([]);
	});

	it("still rejects literal blocked addresses", async () => {
		for (const url of [
			"http://169.254.169.254/",
			"http://[::ffff:169.254.169.254]/",
		]) {
			await expect(guardedFetch(url)).rejects.toThrow(/blocked address/);
		}
		expect(lookup).not.toHaveBeenCalled();
	});

	it("connects to the address it checked, resolving only once", async () => {
		resolvesTo("127.0.0.1");

		const response = await guardedFetch(
			`http://loki.example.com:${server.port}/`,
			{ method: "POST", body: "payload" },
		);

		expect(await response.text()).toBe("ok");
		expect(lookup).toHaveBeenCalledTimes(1);
		expect(requests).toEqual([
			{
				host: `loki.example.com:${server.port}`,
				method: "POST",
				body: "payload",
			},
		]);
	});

	it("guards Request objects and keeps their method and body", async () => {
		const request = () =>
			new Request(`http://loki.example.com:${server.port}/`, {
				method: "PUT",
				body: "payload",
			});

		resolvesTo("169.254.169.254");
		await expect(guardedFetch(request())).rejects.toThrow(/blocked address/);

		resolvesTo("127.0.0.1");
		await guardedFetch(request());
		expect(requests).toEqual([
			{
				host: `loki.example.com:${server.port}`,
				method: "PUT",
				body: "payload",
			},
		]);
	});

	it("verifies TLS against the hostname while connecting to the address", async () => {
		setCloud(true);
		resolvesTo("203.0.113.10");
		const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
			new Response("ok"),
		);
		try {
			await guardedFetch("https://api.example.com/v1/models");
			const [url, init] = fetchSpy.mock.calls[0] ?? [];
			expect(String(url)).toBe("https://203.0.113.10/v1/models");
			expect(init).toMatchObject({
				redirect: "error",
				tls: { serverName: "api.example.com" },
			});
			expect(new Headers(init?.headers).get("host")).toBe("api.example.com");
		} finally {
			fetchSpy.mockRestore();
		}
	});

	it("tries the next address when one cannot be connected to", async () => {
		// The server listens on 127.0.0.1 only.
		resolvesTo("127.0.0.2", "127.0.0.1");

		const response = await guardedFetch(
			`http://loki.example.com:${server.port}/`,
		);
		expect(await response.text()).toBe("ok");
	});

	it("does not follow redirects", async () => {
		resolvesTo("127.0.0.1");
		await expect(
			guardedFetch(`http://loki.example.com:${server.port}/redirect`),
		).rejects.toThrow(/redirect/i);
	});

	it("rejects protocols Node's fetch would not serve", async () => {
		await expect(guardedFetch("file:///etc/hostname")).rejects.toThrow(
			/protocol/i,
		);
	});

	it("propagates lookup failures and aborts a hanging lookup", async () => {
		lookup.mockImplementation(
			(_host: string, _options: unknown, callback: Function) =>
				callback(new Error("ENOTFOUND")),
		);
		await expect(guardedFetch("http://missing.example.com/")).rejects.toThrow(
			"ENOTFOUND",
		);

		lookup.mockImplementation(() => {});
		await expect(
			guardedFetch("http://slow.example.com/", {
				signal: AbortSignal.timeout(20),
			}),
		).rejects.toThrow(/timed out/i);
	});
});
