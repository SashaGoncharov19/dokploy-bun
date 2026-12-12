import {
	afterAll,
	beforeEach,
	describe,
	expect,
	it,
	jest,
	mock,
} from "bun:test";
import * as serverModule from "@dokploy/server";
import * as authModule from "@dokploy/server/lib/auth";
import { hashPasswordSync } from "@dokploy/server/lib/password";
import * as auditModule from "@/server/api/utils/audit";

// Snapshot before mocking: mock.module is process-global under bun test.
const actual = {
	server: { ...serverModule },
	auth: { ...authModule },
	audit: { ...auditModule },
};

const mockFindCredentialAccount = jest.fn();
const mockCreateOwnershipTransfer = jest.fn();
const mockIsInstanceOwner = jest.fn();
const mockListTransferRecipients = jest.fn();
const noop = jest.fn();

mock.module("@dokploy/server", () => ({
	...actual.server,
	acceptOwnershipTransfer: noop,
	cancelOwnershipTransfer: noop,
	createOwnershipTransfer: mockCreateOwnershipTransfer,
	declineOwnershipTransfer: noop,
	findCredentialAccount: mockFindCredentialAccount,
	findIncomingTransfer: noop,
	findOwnedOrganizations: noop,
	findPendingOutgoingTransfer: noop,
	IS_CLOUD: false,
	isInstanceOwner: mockIsInstanceOwner,
	listTransferRecipients: mockListTransferRecipients,
}));

mock.module("@dokploy/server/lib/auth", () => ({
	...actual.auth,
	validateRequest: jest.fn(),
}));

mock.module("@/server/api/utils/audit", () => ({
	...actual.audit,
	audit: jest.fn(async () => undefined),
}));

afterAll(() => {
	mock.module("@dokploy/server", () => actual.server);
	mock.module("@dokploy/server/lib/auth", () => actual.auth);
	mock.module("@/server/api/utils/audit", () => actual.audit);
});

const { ownershipTransferRouter } = await import(
	"@/server/api/routers/ownership-transfer"
);

const caller = ownershipTransferRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "owner-1", email: "owner@example.com", role: "owner" },
} as Parameters<typeof ownershipTransferRouter.createCaller>[0]);

const passwordHash = hashPasswordSync("correct-password", 4);

beforeEach(() => {
	mockFindCredentialAccount.mockReset();
	mockCreateOwnershipTransfer.mockReset();
	mockIsInstanceOwner.mockReset();
	mockListTransferRecipients.mockReset();
	mockIsInstanceOwner.mockResolvedValue(true);
	mockFindCredentialAccount.mockResolvedValue({
		id: "account-1",
		password: passwordHash,
	});
	mockCreateOwnershipTransfer.mockResolvedValue({ id: "transfer-1" });
});

describe("ownershipTransfer.create password confirmation", () => {
	it("rejects a wrong password without creating a transfer", async () => {
		await expect(
			caller.create({ email: "new@example.com", password: "wrong-password" }),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: "The password is incorrect",
		});
		expect(mockCreateOwnershipTransfer).not.toHaveBeenCalled();
	});

	it("rejects an account that has no password", async () => {
		mockFindCredentialAccount.mockResolvedValue(undefined);

		await expect(
			caller.create({ email: "new@example.com", password: "anything" }),
		).rejects.toMatchObject({
			code: "BAD_REQUEST",
			message: expect.stringMatching(/has no password/),
		});
		expect(mockCreateOwnershipTransfer).not.toHaveBeenCalled();
	});

	it("rejects an empty password before checking it", async () => {
		await expect(
			caller.create({ email: "new@example.com", password: "" }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mockFindCredentialAccount).not.toHaveBeenCalled();
		expect(mockCreateOwnershipTransfer).not.toHaveBeenCalled();
	});

	it("rejects a caller who is not the instance owner before checking the password", async () => {
		mockIsInstanceOwner.mockResolvedValue(false);

		await expect(
			caller.create({ email: "new@example.com", password: "correct-password" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mockFindCredentialAccount).not.toHaveBeenCalled();
	});

	it("creates the transfer when the password is correct", async () => {
		await expect(
			caller.create({
				email: "new@example.com",
				password: "correct-password",
			}) as Promise<unknown>,
		).resolves.toEqual({ id: "transfer-1" });
		expect(mockCreateOwnershipTransfer).toHaveBeenCalledWith(
			"owner-1",
			"new@example.com",
		);
	});
});

describe("ownershipTransfer.recipients", () => {
	it("lists the members of the organizations the owner owns", async () => {
		const recipients = [
			{ id: "user-2", email: "x@example.com", firstName: "X", lastName: "" },
		];
		mockListTransferRecipients.mockResolvedValue(recipients);

		await expect(caller.recipients()).resolves.toEqual(recipients);
		expect(mockListTransferRecipients).toHaveBeenCalledWith("owner-1");
	});

	it("is only available to the instance owner", async () => {
		mockIsInstanceOwner.mockResolvedValue(false);

		await expect(caller.recipients()).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		expect(mockListTransferRecipients).not.toHaveBeenCalled();
	});
});
