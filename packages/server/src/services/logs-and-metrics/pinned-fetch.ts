import type { LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";

// Codes that mean no connection was made, so nothing was sent and the next address is safe to try.
const CONNECT_ERROR_CODES = new Set([
	"ConnectionRefused",
	"FailedToOpenSocket",
	"ECONNREFUSED",
	"EAFNOSUPPORT",
	"EADDRNOTAVAIL",
	"ENETUNREACH",
	"EHOSTUNREACH",
]);

const resolveAll = (
	hostname: string,
	lookup: LookupFunction,
	signal?: AbortSignal | null,
) =>
	new Promise<LookupAddress[]>((resolve, reject) => {
		signal?.throwIfAborted();
		const onAbort = () => reject(signal?.reason);
		signal?.addEventListener("abort", onAbort, { once: true });
		lookup(hostname, { all: true }, (error, addresses) => {
			signal?.removeEventListener("abort", onAbort);
			if (error) reject(error);
			else resolve(addresses as LookupAddress[]);
		});
	});

/**
 * Bun's fetch ignores undici's `dispatcher`, so a guarded `lookup` cannot be
 * hooked into the socket. Resolve through it here instead and connect to the
 * address it returned: Bun never resolves the hostname again, which is what
 * keeps DNS rebinding out. Importing undici is no alternative, Bun replaces the
 * package with a stub whose dispatcher is ignored too.
 */
export const pinnedFetch = async (
	input: Parameters<typeof fetch>[0],
	init: RequestInit,
	lookup: LookupFunction,
): Promise<Response> => {
	if (input instanceof Request) {
		const request = new Request(input, init);
		return pinnedFetch(
			request.url,
			{
				...init,
				method: request.method,
				headers: request.headers,
				body: request.body ? await request.arrayBuffer() : undefined,
				signal: request.signal,
			},
			lookup,
		);
	}

	const url = new URL(String(input));
	// Unlike Node's, Bun's fetch also reads file:// and s3:// URLs.
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new TypeError(`Unsupported protocol: ${url.protocol}`);
	}

	const { host, hostname } = url;
	if (isIP(hostname.replace(/^\[|\]$/g, ""))) {
		return fetch(url, init);
	}

	const addresses = await resolveAll(hostname, lookup, init.signal);

	const headers = new Headers(init.headers);
	if (!headers.has("host")) headers.set("host", host);
	const pinnedInit: BunFetchRequestInit = {
		...init,
		headers,
		// The certificate is verified against this name, not the address in the URL.
		...(url.protocol === "https:" && { tls: { serverName: hostname } }),
	};

	let lastError: unknown;
	for (const { address, family } of addresses) {
		url.hostname = family === 6 ? `[${address}]` : address;
		try {
			return await fetch(url, pinnedInit);
		} catch (error) {
			const code = (error as { code?: string } | null)?.code;
			if (!code || !CONNECT_ERROR_CODES.has(code)) throw error;
			lastError = error;
		}
	}
	throw lastError;
};
