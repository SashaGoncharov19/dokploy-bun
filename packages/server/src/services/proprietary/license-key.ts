import { db } from "@dokploy/server/db";
import { organization, organizationRole } from "@dokploy/server/db/schema";
import { and, eq } from "drizzle-orm";

export const resolveOrganizationDefaultRole = async (
	organizationId: string,
) => {
	const org = await db.query.organization.findFirst({
		where: eq(organization.id, organizationId),
		columns: { defaultRole: true },
	});
	const defaultRole = org?.defaultRole;

	if (!defaultRole || defaultRole === "owner") {
		return "member";
	}

	if (defaultRole === "admin" || defaultRole === "member") {
		return defaultRole;
	}

	const customRole = await db.query.organizationRole.findFirst({
		where: and(
			eq(organizationRole.organizationId, organizationId),
			eq(organizationRole.role, defaultRole),
		),
		columns: { id: true },
	});

	if (!customRole) {
		return "member";
	}

	return defaultRole;
};

// Licensing is removed, so this never withholds anything. It exists only for the
// upstream call sites that still ask; drop it together with the last of them.
export const hasValidLicense = async (_organizationId: string) => true;
