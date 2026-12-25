import {
	afterAll,
	beforeEach,
	describe,
	expect,
	it,
	jest,
	mock,
} from "bun:test";
import * as licenseKey from "@dokploy/server/services/proprietary/license-key";
import { createDbMock } from "../db-mock";

const actualLicenseKey = { ...licenseKey };
let licensed = false;

let memberRecord: Record<string, unknown> = {};
let customRoles: { role: string; permission: string }[] = [];

mock.module("@dokploy/server/services/proprietary/license-key", () => ({
	...actualLicenseKey,
	hasValidLicense: async () => licensed,
}));
mock.module("@dokploy/server/db", () => ({
	db: {
		query: {
			member: { findFirst: async () => memberRecord },
			organizationRole: { findMany: async () => customRoles },
			server: {
				findMany: async () => [{ serverId: "srv-a" }, { serverId: "srv-b" }],
			},
			gitProvider: {
				findMany: async () =>
					[
						["owned", "user-1", false],
						["shared", "user-2", true],
						["assigned", "user-2", false],
						["private", "user-2", false],
					].map(([gitProviderId, userId, sharedWithOrganization]) => ({
						gitProviderId,
						userId,
						sharedWithOrganization,
					})),
			},
		},
	},
}));

afterAll(() => {
	mock.module(
		"@dokploy/server/services/proprietary/license-key",
		() => actualLicenseKey,
	);
	mock.module("@dokploy/server/db", () => createDbMock(jest.fn));
});

const { getAccessibleServerIds } = await import(
	"@dokploy/server/services/server"
);
const { getAccessibleGitProviderIds } = await import(
	"@dokploy/server/services/git-provider"
);
const { hasPermission } = await import("@dokploy/server/services/permission");

const session = { userId: "user-1", activeOrganizationId: "org-1" };
const ctx = { user: { id: "user-1" }, session };

const setMember = (role: string, overrides: Record<string, unknown> = {}) => {
	memberRecord = {
		id: "member-1",
		userId: "user-1",
		organizationId: "org-1",
		role,
		accessedServers: [],
		accessedGitProviders: [],
		...overrides,
	};
};

// Upstream picks a different access rule from the license in these three places,
// and for servers the unlicensed one is wider. This fork keeps one rule, so a
// sync that brings the check back has to fail here whatever hasValidLicense says.
describe.each([true, false])(
	"access rules with hasValidLicense() = %p",
	(value) => {
		beforeEach(() => {
			licensed = value;
			customRoles = [];
		});

		it("limits a member to the servers assigned to them", async () => {
			setMember("member", { accessedServers: ["srv-a"] });
			expect([...(await getAccessibleServerIds(session))]).toEqual(["srv-a"]);

			setMember("member");
			expect([...(await getAccessibleServerIds(session))]).toEqual([]);
		});

		it("adds assigned git providers to owned and shared ones", async () => {
			setMember("member", { accessedGitProviders: ["assigned"] });
			expect([...(await getAccessibleGitProviderIds(session))]).toEqual([
				"owned",
				"shared",
				"assigned",
			]);
		});

		it("applies custom roles, and denies a role that does not exist", async () => {
			setMember("deployer");
			customRoles = [
				{ role: "deployer", permission: '{"deployment":["create"]}' },
			];
			expect(await hasPermission(ctx, { deployment: ["create"] })).toBe(true);
			expect(await hasPermission(ctx, { service: ["delete"] })).toBe(false);

			customRoles = [];
			expect(await hasPermission(ctx, { deployment: ["create"] })).toBe(false);
		});
	},
);
