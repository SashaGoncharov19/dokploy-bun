import {
	afterAll,
	beforeEach,
	describe,
	expect,
	it,
	jest,
	mock,
} from "bun:test";
import * as serverBarrel from "@dokploy/server";
import * as octokitWebhooks from "@octokit/webhooks";
import { TRPCError } from "@trpc/server";
import * as drizzleOrm from "drizzle-orm";
import * as dbSchema from "@/server/db/schema";
import * as queueSetup from "@/server/queues/queueSetup";
import * as webhookAudit from "@/server/services/webhook-audit";
import * as deployUtil from "@/server/utils/deploy";
import { createDbMock } from "../db-mock";
import {
	createNodeRequest,
	createNodeResponse,
	type RequestDescriptor,
} from "../utils/node-http";

// Snapshot every module before replacing it. `mock.module` is process-global
// and `mock.restore()` does not undo it, so a narrow stub of `drizzle-orm` or
// the `@dokploy/server` barrel would change every later file in the run.
const actual = {
	drizzleOrm: { ...drizzleOrm },
	dbSchema: { ...dbSchema },
	serverBarrel: { ...serverBarrel },
	octokitWebhooks: { ...octokitWebhooks },
	queueSetup: { ...queueSetup },
	webhookAudit: { ...webhookAudit },
	deployUtil: { ...deployUtil },
};

const mocks = {
	eq: jest.fn((field: string, value: unknown) => ({ field, value })),
	and: jest.fn((...conditions: Array<{ field: string; value: unknown }>) => ({
		conditions,
	})),
	githubFindFirst: jest.fn(),
	applicationsFindMany: jest.fn(),
	composeFindMany: jest.fn(),
	queueAdd: jest.fn(),
	verify: jest.fn(),
	shouldDeploy: jest.fn(),
	createPreviewDeployment: jest.fn(),
	findPreviewDeploymentByApplicationId: jest.fn(),
	findPreviewDeploymentsByPullRequestIdForGithub: jest.fn(),
	removePreviewDeployment: jest.fn(),
	isPullRequestOpen: jest.fn(async () => true),
	checkUserRepositoryPermissions: jest.fn(),
	createSecurityBlockedComment: jest.fn(),
};

mock.module("drizzle-orm", () => ({
	...actual.drizzleOrm,
	eq: mocks.eq,
	and: mocks.and,
}));

mock.module("@/server/db/schema", () => ({
	...actual.dbSchema,
	applications: {
		sourceType: "application.sourceType",
		autoDeploy: "application.autoDeploy",
		triggerType: "application.triggerType",
		branch: "application.branch",
		repository: "application.repository",
		owner: "application.owner",
		githubId: "application.githubId",
		isPreviewDeploymentsActive: "application.isPreviewDeploymentsActive",
	},
	compose: {
		sourceType: "compose.sourceType",
		autoDeploy: "compose.autoDeploy",
		triggerType: "compose.triggerType",
		branch: "compose.branch",
		repository: "compose.repository",
		owner: "compose.owner",
		githubId: "compose.githubId",
	},
	github: {
		githubInstallationId: "github.githubInstallationId",
	},
}));

mock.module("@dokploy/server/db", () => ({
	db: {
		query: {
			github: {
				findFirst: mocks.githubFindFirst,
			},
			applications: {
				findMany: mocks.applicationsFindMany,
			},
			compose: {
				findMany: mocks.composeFindMany,
			},
		},
	},
}));

mock.module("@dokploy/server", () => ({
	...actual.serverBarrel,
	IS_CLOUD: false,
	isPullRequestOpen: mocks.isPullRequestOpen,
	shouldDeploy: mocks.shouldDeploy,
	checkUserRepositoryPermissions: mocks.checkUserRepositoryPermissions,
	createPreviewDeployment: mocks.createPreviewDeployment,
	createSecurityBlockedComment: mocks.createSecurityBlockedComment,
	findGithubById: jest.fn(),
	findPreviewDeploymentById: jest.fn(async () => ({
		applicationId: "application-id",
		application: { serverId: null },
	})),
	findPreviewDeploymentByApplicationId:
		mocks.findPreviewDeploymentByApplicationId,
	findPreviewDeploymentsByPullRequestIdForGithub:
		mocks.findPreviewDeploymentsByPullRequestIdForGithub,
	getBitbucketHeaders: jest.fn(() => ({})),
	removePreviewDeployment: mocks.removePreviewDeployment,
}));

mock.module("@octokit/webhooks", () => ({
	...actual.octokitWebhooks,
	Webhooks: jest.fn().mockImplementation(function Webhooks() {
		return {
			verify: mocks.verify,
		};
	}),
}));

mock.module("@/server/queues/queueSetup", () => ({
	...actual.queueSetup,
	myQueue: {
		add: mocks.queueAdd,
	},
}));

mock.module("@/server/services/webhook-audit", () => ({
	...actual.webhookAudit,
	auditWebhookDeploy: jest.fn(),
}));

mock.module("@/server/utils/deploy", () => ({
	...actual.deployUtil,
	deploy: jest.fn(),
}));

const { default: handler } = await import("@/server/routes/deploy/github");

afterAll(() => {
	mock.module("drizzle-orm", () => actual.drizzleOrm);
	mock.module("@/server/db/schema", () => actual.dbSchema);
	mock.module("@dokploy/server", () => actual.serverBarrel);
	mock.module("@octokit/webhooks", () => actual.octokitWebhooks);
	mock.module("@/server/queues/queueSetup", () => actual.queueSetup);
	mock.module("@/server/services/webhook-audit", () => actual.webhookAudit);
	mock.module("@/server/utils/deploy", () => actual.deployUtil);
	mock.module("@dokploy/server/db", () => createDbMock(jest.fn));
});

const getConditionValue = (
	where: { conditions?: Array<{ field: string; value: unknown }> } | undefined,
	field: string,
) => where?.conditions?.find((condition) => condition.field === field)?.value;

const createResponse = () => createNodeResponse();

const createPushRequest = (
	branch: string,
	owner: { login?: string; name?: string } = { login: "agentHits" },
) =>
	({
		headers: {
			"x-hub-signature-256": "sha256=test-signature",
			"x-github-event": "push",
		},
		body: {
			installation: {
				id: 12345,
			},
			ref: `refs/heads/${branch}`,
			after: "abc123",
			head_commit: {
				message: "fix: trigger deployment",
			},
			commits: [
				{
					modified: ["src/index.ts"],
				},
			],
			repository: {
				name: "dokploy",
				full_name: "agentHits/dokploy",
				clone_url: "https://github.com/agentHits/dokploy.git",
				html_url: "https://github.com/agentHits/dokploy",
				owner,
			},
		},
	}) satisfies RequestDescriptor;

const createTagRequest = (tagName: string) => {
	const req = createPushRequest("main") as unknown as {
		body: { ref: string; head_commit: { message: string } };
	};

	req.body.ref = `refs/tags/${tagName}`;
	req.body.head_commit.message = `release: ${tagName}`;

	return req satisfies RequestDescriptor;
};

describe("GitHub app webhook auto-deploy", () => {
	beforeEach(() => {
		jest.clearAllMocks();
		mocks.githubFindFirst.mockResolvedValue({
			githubId: "github-provider-id",
			githubInstallationId: 12345,
			githubWebhookSecret: "webhook-secret",
		});
		mocks.verify.mockResolvedValue(true);
		mocks.shouldDeploy.mockReturnValue(true);
		mocks.composeFindMany.mockResolvedValue([]);
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });

		mocks.applicationsFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "application.sourceType") === "github" &&
				getConditionValue(where, "application.autoDeploy") === true &&
				getConditionValue(where, "application.triggerType") === "push" &&
				getConditionValue(where, "application.branch") === "main" &&
				getConditionValue(where, "application.repository") === "dokploy" &&
				getConditionValue(where, "application.owner") === "agentHits" &&
				getConditionValue(where, "application.githubId") ===
					"github-provider-id";

			return Promise.resolve(
				matches
					? [
							{
								applicationId: "application-id",
								serverId: null,
								watchPaths: null,
							},
						]
					: [],
			);
		});
	});

	it("matches push events using repository owner name when available", async () => {
		const res = createResponse();

		await callHandler(
			createPushRequest("main", {
				login: "agentHits-login",
				name: "agentHits",
			}),
			res,
		);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ message: "Deployed 1 apps" });
	});

	it("matches compose push events using repository owner login fallback", async () => {
		mocks.applicationsFindMany.mockResolvedValue([]);
		mocks.composeFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "compose.sourceType") === "github" &&
				getConditionValue(where, "compose.autoDeploy") === true &&
				getConditionValue(where, "compose.triggerType") === "push" &&
				getConditionValue(where, "compose.branch") === "main" &&
				getConditionValue(where, "compose.repository") === "dokploy" &&
				getConditionValue(where, "compose.owner") === "agentHits" &&
				getConditionValue(where, "compose.githubId") === "github-provider-id";

			return Promise.resolve(
				matches
					? [
							{
								composeId: "compose-id",
								serverId: null,
								watchPaths: null,
							},
						]
					: [],
			);
		});
		const res = createResponse();

		await callHandler(createPushRequest("main"), res);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationType: "compose",
				composeId: "compose-id",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ message: "Deployed 1 apps" });
	});

	it("matches tag events using repository owner login fallback", async () => {
		mocks.applicationsFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "application.sourceType") === "github" &&
				getConditionValue(where, "application.autoDeploy") === true &&
				getConditionValue(where, "application.triggerType") === "tag" &&
				getConditionValue(where, "application.repository") === "dokploy" &&
				getConditionValue(where, "application.owner") === "agentHits" &&
				getConditionValue(where, "application.githubId") ===
					"github-provider-id";

			return Promise.resolve(
				matches
					? [
							{
								applicationId: "application-id",
								serverId: null,
							},
						]
					: [],
			);
		});
		const res = createResponse();

		await callHandler(createTagRequest("v1.0.0"), res);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application",
				titleLog: "Tag created: v1.0.0",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			message: "Deployed 1 apps based on tag v1.0.0",
		});
	});

	it("does not deploy when the pushed branch does not match", async () => {
		const res = createResponse();

		await callHandler(createPushRequest("feature"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({ message: "No apps to deploy" });
	});

	it("passes serverId to queued jobs for remote servers", async () => {
		mocks.applicationsFindMany.mockImplementation(({ where }) => {
			const matches =
				getConditionValue(where, "application.sourceType") === "github" &&
				getConditionValue(where, "application.autoDeploy") === true &&
				getConditionValue(where, "application.triggerType") === "push" &&
				getConditionValue(where, "application.branch") === "main";

			return Promise.resolve(
				matches
					? [
							{
								applicationId: "remote-app-id",
								serverId: "remote-server-id",
								watchPaths: null,
							},
						]
					: [],
			);
		});
		const res = createResponse();

		await callHandler(createPushRequest("main"), res);

		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "remote-app-id",
				applicationType: "application",
				server: true,
				serverId: "remote-server-id",
			}),
			expect.anything(),
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});
});

describe("GitHub app webhook preview deployments", () => {
	const createApplication = (
		overrides: Record<string, unknown> = {},
	): Record<string, unknown> => ({
		applicationId: "application-id",
		name: "my-app",
		serverId: null,
		previewLabels: [],
		previewRequireCollaboratorPermissions: false,
		...overrides,
	});

	const createPreviewDeployments = (total: number) =>
		Array.from({ length: total }, (_, index) => ({
			previewDeploymentId: `existing-preview-${index}`,
		}));

	const createPullRequestRequest = (action: string) =>
		({
			headers: {
				"x-hub-signature-256": "sha256=test-signature",
				"x-github-event": "pull_request",
			},
			body: {
				installation: {
					id: 12345,
				},
				action,
				pull_request: {
					id: 987,
					number: 42,
					title: "feat: add preview",
					html_url: "https://github.com/agentHits/dokploy/pull/42",
					labels: [],
					user: {
						login: "agentHits",
					},
					head: {
						ref: "feature",
						sha: "abc123",
					},
					base: {
						ref: "main",
					},
				},
				repository: {
					name: "dokploy",
					owner: {
						login: "agentHits",
					},
				},
			},
		}) satisfies RequestDescriptor;

	beforeEach(() => {
		jest.clearAllMocks();
		mocks.githubFindFirst.mockResolvedValue({
			githubId: "github-provider-id",
			githubInstallationId: 12345,
			githubWebhookSecret: "webhook-secret",
		});
		mocks.verify.mockResolvedValue(true);
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });
		mocks.createPreviewDeployment.mockResolvedValue({
			previewDeploymentId: "new-preview-id",
		});
		mocks.findPreviewDeploymentByApplicationId.mockResolvedValue(undefined);
	});

	it("reports failed close cleanup and still attempts the remaining previews", async () => {
		mocks.findPreviewDeploymentsByPullRequestIdForGithub.mockResolvedValue(
			createPreviewDeployments(2),
		);
		mocks.removePreviewDeployment
			.mockRejectedValueOnce(new Error("Docker unavailable"))
			.mockResolvedValueOnce(undefined);

		const response = createResponse();
		await callHandler(createPullRequestRequest("closed"), response);

		expect(mocks.removePreviewDeployment.mock.calls).toEqual([
			["existing-preview-0"],
			["existing-preview-1"],
		]);
		expect(response.status).toHaveBeenCalledWith(500);
		expect(response.json).toHaveBeenCalledWith({
			message: "Error removing preview deployments",
		});
	});

	it("redeploys an existing preview without creating another", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		mocks.findPreviewDeploymentByApplicationId.mockResolvedValue({
			previewDeploymentId: "existing-preview-0",
		});
		const res = createResponse();

		await callHandler(createPullRequestRequest("synchronize"), res);

		expect(mocks.createPreviewDeployment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application-preview",
				previewDeploymentId: "existing-preview-0",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("skips the pull request without failing the delivery at the limit", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		mocks.createPreviewDeployment.mockRejectedValue(
			new TRPCError({ code: "PRECONDITION_FAILED", message: "limit of 2" }),
		);
		const res = createResponse();

		await callHandler(createPullRequestRequest("opened"), res);

		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("ignores label changes of a closed pull request", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		const request = createPullRequestRequest("labeled");
		Object.assign(request.body.pull_request, { state: "closed" });
		const res = createResponse();

		await callHandler(request, res);

		expect(mocks.createPreviewDeployment).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("removes the preview when the pull request closed while it was being created", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		mocks.isPullRequestOpen.mockResolvedValueOnce(false);

		await callHandler(createPullRequestRequest("opened"), createResponse());

		expect(mocks.removePreviewDeployment).toHaveBeenCalledWith(
			"new-preview-id",
		);
		expect(mocks.queueAdd).not.toHaveBeenCalled();
	});

	it("creates the preview again when a reopen arrives during the removal", async () => {
		const application = createApplication();
		const existing = {
			previewDeploymentId: "old-preview-id",
			applicationId: application.applicationId,
		};
		let current: typeof existing | undefined = existing;
		mocks.applicationsFindMany.mockResolvedValue([application]);
		mocks.findPreviewDeploymentsByPullRequestIdForGithub.mockResolvedValue([
			existing,
		]);
		mocks.findPreviewDeploymentByApplicationId.mockImplementation(
			async () => current,
		);
		mocks.removePreviewDeployment.mockImplementationOnce(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			current = undefined;
		});

		const closing = callHandler(
			createPullRequestRequest("closed"),
			createResponse(),
		);
		while (mocks.removePreviewDeployment.mock.calls.length === 0) {
			await new Promise((resolve) => setTimeout(resolve, 1));
		}
		await callHandler(createPullRequestRequest("reopened"), createResponse());
		await closing;

		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(1);
	});

	it("creates one preview when deliveries for the same pull request race", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		let created: { previewDeploymentId: string } | undefined;
		mocks.findPreviewDeploymentByApplicationId.mockImplementation(() =>
			Promise.resolve(created),
		);
		mocks.createPreviewDeployment.mockImplementation(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			created = { previewDeploymentId: "new-preview-id" };
			return created;
		});

		await Promise.all(
			["opened", "labeled", "labeled"].map((action) =>
				callHandler(createPullRequestRequest(action), createResponse()),
			),
		);

		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
	});

	it("does not rebuild an existing preview on a label event", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		mocks.findPreviewDeploymentByApplicationId.mockResolvedValue({
			previewDeploymentId: "existing-preview-0",
		});
		const res = createResponse();

		await callHandler(createPullRequestRequest("labeled"), res);

		expect(mocks.createPreviewDeployment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("creates a preview when a label event opts a pull request in", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		const res = createResponse();

		await callHandler(createPullRequestRequest("labeled"), res);

		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
	});

	it("builds each commit once when a label delivery creates the preview before opened", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		let preview: { previewDeploymentId: string } | undefined;
		mocks.findPreviewDeploymentByApplicationId.mockImplementation(() =>
			Promise.resolve(preview),
		);
		mocks.createPreviewDeployment.mockImplementation(async () => {
			preview = { previewDeploymentId: "label-first-preview" };
			return preview;
		});
		const synchronize = createPullRequestRequest("synchronize") as unknown as {
			body: { pull_request: { head: { sha: string } } };
		};
		synchronize.body.pull_request.head.sha = "def456";

		await callHandler(createPullRequestRequest("labeled"), createResponse());
		await callHandler(createPullRequestRequest("opened"), createResponse());
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);

		await callHandler(
			synchronize satisfies RequestDescriptor,
			createResponse(),
		);
		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(2);
	});

	it("recreates a preview whose creation failed", async () => {
		mocks.applicationsFindMany.mockResolvedValue([createApplication()]);
		let preview: { previewDeploymentId: string } | undefined;
		mocks.findPreviewDeploymentByApplicationId.mockImplementation(() =>
			Promise.resolve(preview),
		);
		let attempts = 0;
		mocks.createPreviewDeployment.mockImplementation(async () => {
			attempts++;
			if (attempts === 1) {
				throw new Error("domain setup failed");
			}
			preview = { previewDeploymentId: "retried-preview" };
			return preview;
		});
		const results = await Promise.allSettled(
			["opened", "labeled"].map((action) =>
				callHandler(createPullRequestRequest(action), createResponse()),
			),
		);

		expect(results.map((result) => result.status).sort()).toEqual([
			"fulfilled",
			"rejected",
		]);
		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(2);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({ previewDeploymentId: "retried-preview" }),
			expect.anything(),
		);
	});

	it("deploys the other apps and still fails the delivery when one app fails", async () => {
		mocks.applicationsFindMany.mockResolvedValue([
			createApplication({
				applicationId: "failing-app-id",
				name: "failing-app",
				serverId: "remote-server-1",
			}),
			createApplication({
				applicationId: "healthy-app-id",
				name: "healthy-app",
				serverId: null,
			}),
		]);
		mocks.createPreviewDeployment
			.mockRejectedValueOnce(new Error("SSH write failed"))
			.mockResolvedValueOnce({
				previewDeploymentId: "healthy-preview-id",
			});
		const consoleErrorSpy = jest
			.spyOn(console, "error")
			.mockImplementation(() => undefined);
		const res = createResponse();

		await expect(
			callHandler(createPullRequestRequest("opened"), res),
		).rejects.toThrow("SSH write failed");

		expect(mocks.createPreviewDeployment).toHaveBeenCalledTimes(2);
		expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationType: "application-preview",
				previewDeploymentId: "healthy-preview-id",
			}),
			expect.anything(),
		);
		expect(res.status).not.toHaveBeenCalledWith(200);
		consoleErrorSpy.mockRestore();
	});
});

const createPullRequestRequest = ({
	action = "opened",
	labels = [],
	author = "renovate[bot]",
}: {
	action?: string;
	labels?: Array<{ name: string }>;
	author?: string;
} = {}) =>
	({
		headers: {
			"x-hub-signature-256": "sha256=test-signature",
			"x-github-event": "pull_request",
		},
		body: {
			installation: { id: 12345 },
			action,
			pull_request: {
				id: 987,
				number: 371,
				title: "chore(deps): update dependency",
				html_url: "https://github.com/agentHits/dokploy/pull/371",
				user: { login: author },
				labels,
				head: { ref: "renovate/some-dep", sha: "deadbeef" },
				base: { ref: "main" },
			},
			repository: {
				name: "dokploy",
				owner: { login: "agentHits", name: "agentHits" },
			},
		},
	}) satisfies RequestDescriptor;

describe("GitHub app webhook preview deployments (issue #4902)", () => {
	const previewApp = (overrides: Record<string, unknown> = {}) => ({
		applicationId: "application-id",
		name: "preview-app",
		serverId: null,
		previewLabels: ["preview"],
		previewRequireCollaboratorPermissions: true,
		...overrides,
	});

	const givenPreviewApp = (overrides: Record<string, unknown> = {}) =>
		mocks.applicationsFindMany.mockResolvedValue([previewApp(overrides)]);

	const givenAuthorPermission = (permission: {
		hasWriteAccess: boolean;
		permission: string | null;
	}) => mocks.checkUserRepositoryPermissions.mockResolvedValue(permission);

	beforeEach(() => {
		jest.clearAllMocks();
		mocks.githubFindFirst.mockResolvedValue({
			githubId: "github-provider-id",
			githubInstallationId: 12345,
			githubWebhookSecret: "webhook-secret",
		});
		mocks.verify.mockResolvedValue(true);
		mocks.queueAdd.mockResolvedValue({ id: "job-id" });
		mocks.createPreviewDeployment.mockResolvedValue({
			previewDeploymentId: "preview-deployment-id",
		} as unknown as Awaited<
			ReturnType<typeof serverBarrel.createPreviewDeployment>
		>);
	});

	it("neither checks permissions nor comments when a bot PR fails the label filter", async () => {
		givenPreviewApp(); // requires the "preview" label
		const res = createResponse();

		await callHandler(
			createPullRequestRequest({
				labels: [{ name: "dependencies" }, { name: "renovate" }],
			}),
			res,
		);

		expect(mocks.checkUserRepositoryPermissions).not.toHaveBeenCalled();
		expect(mocks.createSecurityBlockedComment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).not.toHaveBeenCalled();
		expect(res.status).toHaveBeenCalledWith(200);
	});

	it("posts the security comment when a label-matched PR author lacks write access", async () => {
		givenPreviewApp();
		givenAuthorPermission({ hasWriteAccess: false, permission: "none" });
		const res = createResponse();

		await callHandler(
			createPullRequestRequest({ labels: [{ name: "preview" }] }),
			res,
		);

		expect(mocks.createSecurityBlockedComment).toHaveBeenCalledTimes(1);
		expect(mocks.queueAdd).not.toHaveBeenCalled();
	});

	it("queues a preview deployment when the PR matches labels and the author has write access", async () => {
		givenPreviewApp();
		givenAuthorPermission({ hasWriteAccess: true, permission: "write" });
		const res = createResponse();

		await callHandler(
			createPullRequestRequest({ labels: [{ name: "preview" }] }),
			res,
		);

		expect(mocks.createSecurityBlockedComment).not.toHaveBeenCalled();
		expect(mocks.queueAdd).toHaveBeenCalledWith(
			"deployments",
			expect.objectContaining({
				applicationId: "application-id",
				applicationType: "application-preview",
				previewDeploymentId: "preview-deployment-id",
				type: "deploy",
			}),
			expect.objectContaining({
				removeOnComplete: true,
				removeOnFail: true,
			}),
		);
	});
});

function callHandler(
	req: RequestDescriptor,
	res: ReturnType<typeof createNodeResponse>,
) {
	return handler(createNodeRequest(req), res);
}
