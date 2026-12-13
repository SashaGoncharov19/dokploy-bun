import { getPostHog } from "~/lib/posthog";

// posthog-js is only initialised on Dokploy Cloud, so this is a no-op elsewhere.
export const trackOnboarding = (
	event: string,
	properties?: Record<string, string>,
) => {
	const posthog = getPostHog();
	if (posthog?.__loaded) {
		posthog.capture(event, properties);
	}
};
