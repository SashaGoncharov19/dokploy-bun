import {
	AUDIT_ACTIONS,
	AUDIT_RESOURCE_TYPES,
	AUDIT_STATUSES,
} from "@dokploy/server/db/schema";
import {
	findAuditLogById,
	getAuditLogs,
} from "@dokploy/server/services/proprietary/audit-log";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createTRPCRouter, withPermission } from "../../trpc";
import { audit } from "../../utils/audit";

const EXPORT_BATCH_SIZE = 10_000;

const auditLogFiltersSchema = z.object({
	userId: z.string().optional(),
	userEmail: z.string().optional(),
	resourceName: z.string().optional(),
	search: z.string().optional(),
	action: z.enum(AUDIT_ACTIONS).optional(),
	resourceType: z.enum(AUDIT_RESOURCE_TYPES).optional(),
	status: z.enum(AUDIT_STATUSES).optional(),
	from: z.date().optional(),
	to: z.date().optional(),
});

export const auditLogRouter = createTRPCRouter({
	all: withPermission("auditLog", "read")
		.input(
			auditLogFiltersSchema.extend({
				limit: z.number().min(1).max(500).default(50),
				offset: z.number().min(0).default(0),
			}),
		)
		.query(async ({ ctx, input }) => {
			return getAuditLogs({
				organizationId: ctx.session.activeOrganizationId,
				...input,
			});
		}),
	one: withPermission("auditLog", "read")
		.input(z.object({ id: z.string().min(1) }))
		.query(async ({ ctx, input }) => {
			const log = await findAuditLogById(
				input.id,
				ctx.session.activeOrganizationId,
			);
			if (!log) {
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "Audit log not found",
				});
			}
			return log;
		}),
	export: withPermission("auditLog", "read")
		.input(
			auditLogFiltersSchema.extend({
				offset: z.number().min(0).default(0),
				format: z.enum(["csv", "tsv", "json"]).optional(),
			}),
		)
		.query(async ({ ctx, input: { format, offset, ...filters } }) => {
			const result = await getAuditLogs({
				organizationId: ctx.session.activeOrganizationId,
				...filters,
				offset,
				limit: EXPORT_BATCH_SIZE,
			});
			if (offset === 0) {
				await audit(ctx, {
					action: "export",
					resourceType: "auditLog",
					metadata: { format, entries: result.total, ...filters },
				});
			}
			return result;
		}),
});
