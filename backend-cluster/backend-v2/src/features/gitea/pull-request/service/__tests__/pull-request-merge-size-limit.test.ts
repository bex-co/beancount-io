import { PullRequestService } from "../pull-request-service";
import { ResourceLimitReachedError } from "@/shared/errors";

// A pull request merge is held to the ledger owner's size limit as well as its
// directive limit (w7/m10). The real checks run against the ledger service's
// `/size` and `/directive-count` answers; only the tier and the ledger
// service are stubbed. GraphQL, REST and MCP all merge through mergePR.

jest.mock("@/shared/logger", () => ({
  logger: {
    error: jest.fn(),
    warn: jest.fn(),
    child: jest.fn().mockReturnValue({
      error: jest.fn(),
      warn: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
    }),
  },
}));

jest.mock("@/features/stripe/operations/get-user-tier", () => ({
  getUserTierLimits: jest.fn(),
}));
import { getUserTierLimits } from "@/features/stripe/operations/get-user-tier";
const tier = getUserTierLimits as jest.Mock;

const KB = 1024;
const identity = {
  userId: "user-1",
  method: "session",
  scopes: new Set<string>(),
} as const;

/** Bytes by ref (HEAD without one); every directive count is 1. */
function setup(sizes: { HEAD: number; head000: number; base000: number }) {
  const request = jest.fn(
    async (params: { path: string; query?: { ref?: string } }) => {
      const ref = (params.query?.ref ?? "HEAD") as keyof typeof sizes;
      return {
        data: {
          success: true,
          data: params.path.endsWith("/size")
            ? { bytes: sizes[ref], sha: ref }
            : { count: 1, sha: ref },
        },
      };
    },
  );
  const repos = {
    repoGetPullRequest: jest.fn(async () => ({
      data: { head: { sha: "head000" }, merge_base: "base000" },
    })),
    repoMergePullRequest: jest.fn(async () => ({ data: null })),
  };
  const service = new PullRequestService(
    { getUserApiClient: jest.fn(async () => ({ repos })) } as never,
    { authorizeOrThrow: jest.fn(async () => ({ allowed: true })) } as never,
    {
      models: {
        user: { getUserByUsername: jest.fn(async () => ({ id: "u_1" })) },
        paidCustomer: {},
      },
      db: {},
      stripe: {},
      stores: {},
      cacheHelper: {},
      favaClientFactory: {
        getPublicApiClient: jest.fn(async () => ({ request })),
      },
    } as never,
    { dashboard: { url: "https://app.example.test" } },
  );
  return { service, repos, request };
}

beforeEach(() => {
  tier.mockReset();
  tier.mockResolvedValue({ maxDirectives: 1000, maxRepoSizeKb: 100 });
});

describe("mergePR and the ledger size limit", () => {
  it("refuses a merge that takes the ledger past the owner's limit, without merging", async () => {
    // 90 KB now; the branch adds 20 KB since its base.
    const { service, repos } = setup({
      HEAD: 90 * KB,
      head000: 70 * KB,
      base000: 50 * KB,
    });

    const refusal = service.mergePR(identity, "alice", "books", 7);

    await expect(refusal).rejects.toBeInstanceOf(ResourceLimitReachedError);
    await expect(refusal).rejects.toMatchObject({
      metadata: {
        resource: "ledgerSizeKb",
        limit: 100,
        current: 110,
        limitOwner: "LEDGER_OWNER",
      },
      message: expect.stringMatching(
        /^Merging this pull request would bring the ledger to 0\.1 MB \(it is 0\.1 MB now\), over its 0\.1 MB size limit\. Remove files from the pull request, or delete files or entries from the ledger, to merge it\./u,
      ),
    });
    expect(repos.repoMergePullRequest).not.toHaveBeenCalled();
  });

  it("merges a pull request that shrinks a ledger already over the limit", async () => {
    const { service, repos } = setup({
      HEAD: 150 * KB,
      head000: 40 * KB,
      base000: 50 * KB,
    });

    await expect(
      service.mergePR(identity, "alice", "books", 7),
    ).resolves.toEqual({ success: true, message: "PR merged successfully" });
    expect(repos.repoMergePullRequest).toHaveBeenCalledTimes(1);
  });

  it("merges within the limit, with one tier lookup for both limits", async () => {
    const { service, repos, request } = setup({
      HEAD: 50 * KB,
      head000: 60 * KB,
      base000: 50 * KB,
    });

    await service.mergePR(identity, "alice", "books", 7);

    expect(repos.repoMergePullRequest).toHaveBeenCalledTimes(1);
    expect(tier).toHaveBeenCalledTimes(1);
    // HEAD, head and merge base measured, and counted.
    expect(request).toHaveBeenCalledTimes(6);
  });

  it("never measures for an Enterprise owner", async () => {
    tier.mockResolvedValue({ maxDirectives: -1, maxRepoSizeKb: -1 });
    const { service, repos, request } = setup({
      HEAD: 900 * KB,
      head000: 900 * KB,
      base000: 0,
    });

    await service.mergePR(identity, "alice", "books", 7);

    expect(repos.repoMergePullRequest).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it("merges when the ledger service cannot measure", async () => {
    const { service, repos, request } = setup({
      HEAD: 90 * KB,
      head000: 70 * KB,
      base000: 50 * KB,
    });
    request.mockRejectedValue(new Error("connect ECONNREFUSED"));

    await service.mergePR(identity, "alice", "books", 7);

    expect(repos.repoMergePullRequest).toHaveBeenCalledTimes(1);
  });
});
