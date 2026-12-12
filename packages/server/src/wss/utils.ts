import os from "node:os";
import path from "node:path";
import { paths } from "@dokploy/server/constants";

export const getShell = () => {
	switch (os.platform()) {
		case "win32":
			return "powershell.exe";
		case "darwin":
			return "zsh";
		default:
			return "bash";
	}
};

// public-ip's own `timeout` does not bound its DNS-over-UDP path under Bun: on a
// host without IPv6 egress publicIpv6() never settles, which left first-run
// sign-up hanging in its after-hook with the user created but no organization.
const withTimeout = <T>(promise: Promise<T>, ms = 5000) =>
	Promise.race([
		promise,
		new Promise<never>((_, reject) =>
			setTimeout(
				() => reject(new Error(`timed out after ${ms}ms`)),
				ms,
			).unref(),
		),
	]);

export const getPublicIpWithFallback = async () => {
	// @ts-expect-error
	let ip = null;
	try {
		ip = await withTimeout((await import("public-ip")).publicIpv4());
	} catch (error) {
		console.log(
			"Error obtaining public IPv4 address, falling back to IPv6",
			// @ts-expect-error
			error.message,
		);
		try {
			ip = await withTimeout((await import("public-ip")).publicIpv6());
		} catch (error) {
			// @ts-expect-error
			console.error("Error obtaining public IPv6 address", error.message);
			ip = null;
		}
	}
	return ip;
};

export const readValidDirectory = (
	directory: string,
	serverId?: string | null,
) => {
	if (!/^[\w/. :[\]+@~(),=%-]{1,500}$/.test(directory)) {
		return false;
	}

	const { BASE_PATH } = paths(!!serverId);

	const resolvedBase = path.resolve(BASE_PATH);
	const resolvedDir = path.resolve(directory);

	return (
		resolvedDir === resolvedBase ||
		resolvedDir.startsWith(resolvedBase + path.sep)
	);
};
