import type { PostHog } from "posthog-js";

// posthog-js is about a quarter of the entry chunk, yet it only ever runs on
// Dokploy Cloud. Importing it on demand keeps it off every self-hosted page load.
let instance: PostHog | null = null;

export const loadPostHog = async (): Promise<PostHog> => {
	instance ??= (await import("posthog-js")).default;
	return instance;
};

/** The loaded client, or null when nothing has asked for it yet. */
export const getPostHog = (): PostHog | null => instance;
