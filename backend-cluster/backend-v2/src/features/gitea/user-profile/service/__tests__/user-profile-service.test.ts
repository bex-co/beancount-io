import "reflect-metadata";
import { createCache } from "cache-manager";
import {
  isMissingUserLookupError,
  UserProfileService,
  type ProfileViewer,
} from "../user-profile-service";
import { InternalServerError, NotFoundError } from "@/shared/errors";
import { IContext } from "@/server/graphql/context";
import {
  AUTHORIZATION_ACTIONS,
  userResource,
} from "@/server/api/authorization";
import {
  createMockContext,
  createMockUser,
  createMockGiteaClient,
  createMockGiteaUser,
  createMockGiteaRepository,
  createMockGiteaActivity,
} from "./test-fixtures";
import type { Repository } from "@/features/gitea/client/gitea-api";
import { HOST_PAGE_MAX } from "@/shared/host-page";
import { createCacheHelper } from "@/shared/cache";

/** A signed-in browser session, which may read every ledger its user can. */
const sessionOf = (userId: string): ProfileViewer => ({
  userId,
  method: "session",
  scopes: new Set(),
});
/** A context's caller as the service reads it: account-wide, so no pin. */
const viewerOf = (ctx: IContext) =>
  ctx.userId ? sessionOf(ctx.userId) : undefined;
const FIRST_HOST_PAGE = { page: 1, limit: HOST_PAGE_MAX };
const HOST_READ = { format: "json", signal: expect.any(AbortSignal) };
type HostWindow = { page: number; limit: number };
type HostListCall = [username: string, options: HostWindow];

/** The profile's repository read: the owner's 50 most recently updated. */
const PROFILE_REPO_SEARCH = {
  uid: 1,
  exclusive: true,
  sort: "updated",
  order: "desc",
  limit: 50,
};

describe("isMissingUserLookupError", () => {
  it("recognizes a Gitea 404 Response only", () => {
    expect(isMissingUserLookupError(new Response(null, { status: 404 }))).toBe(
      true,
    );
    expect(isMissingUserLookupError(new Response(null, { status: 503 }))).toBe(
      false,
    );
    expect(isMissingUserLookupError(new Error("404"))).toBe(false);
  });
});

describe("UserProfileService", () => {
  let service: UserProfileService;
  let mockContext: jest.Mocked<IContext>;
  let mockGiteaClient: ReturnType<typeof createMockGiteaClient>;
  let mockModels: { user: { getById: jest.Mock } };
  let mockGetUserApiClient: jest.Mock;
  let authorizeOrThrow: jest.Mock;
  let mockGiteaClientFactory: {
    getAnonymousApiClient: jest.Mock;
    getAdminApiClient: jest.Mock;
    getUserApiClient: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockContext = createMockContext();
    mockGiteaClient = createMockGiteaClient();
    mockModels = { user: { getById: jest.fn() } };

    mockGetUserApiClient = jest.fn();
    authorizeOrThrow = jest.fn().mockResolvedValue({ allowed: true });
    mockGiteaClientFactory = {
      getAnonymousApiClient: jest.fn().mockReturnValue(mockGiteaClient),
      getAdminApiClient: jest.fn().mockReturnValue(mockGiteaClient),
      getUserApiClient: mockGetUserApiClient,
    };

    service = new UserProfileService(
      mockGiteaClientFactory as never,
      mockModels as never,
      {} as never,
      { authorizeOrThrow } as never,
      createCacheHelper(createCache()),
    );
  });

  describe.each(["profile", "followers", "following"] as const)(
    "%s public avatar mapping",
    (kind) => {
      async function readAvatar(avatar_url: string | undefined) {
        const upstreamUser = createMockGiteaUser({ avatar_url });
        mockGiteaClient.users.userGet.mockResolvedValue({ data: upstreamUser });
        mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
          data: [],
        });
        mockGiteaClient.repos.repoSearch.mockResolvedValue({
          data: { data: [] },
        });
        mockGiteaClient.users.userListFollowers.mockResolvedValue({
          data: [upstreamUser],
        });
        mockGiteaClient.users.userListFollowing.mockResolvedValue({
          data: [upstreamUser],
        });
        if (kind === "profile")
          return (await service.getUserProfile("testuser")).profile;
        const result =
          kind === "followers"
            ? await service.getUserFollowers("testuser")
            : await service.getUserFollowing("testuser");
        expect(result.total).toBe(1);
        expect(result.users[0]).toMatchObject({
          username: "testuser",
          fullName: "Test User",
        });
        const fetchPage =
          kind === "followers"
            ? mockGiteaClient.users.userListFollowers
            : mockGiteaClient.users.userListFollowing;
        expect(fetchPage).toHaveBeenCalledWith(
          "testuser",
          FIRST_HOST_PAGE,
          HOST_READ,
        );
        return result.users[0];
      }

      it.each([
        "http://localhost:3000/avatars/example",
        "http://gitea:3000/avatars/example",
        "http://127.0.0.1:3000/avatars/example",
        "http://[::1]:3000/avatars/example",
        "http://10.0.0.5/avatars/example",
        "http://172.20.1.2/avatars/example",
        "http://192.168.1.10/avatars/example",
        "http://169.254.169.254/avatars/example",
        "http://gitea.internal/avatars/example",
        "http://machine.local/avatars/example",
        "http://app.localhost/avatars/example",
        "/avatars/example",
        "javascript:alert(1)",
        "",
        undefined,
      ])(
        "omits upstream non-public avatar %s without changing the user",
        async (url) => {
          const result = await readAvatar(url);
          expect(result.avatarUrl).toBeUndefined();
          expect(result.username).toBe("testuser");
        },
      );

      it.each([
        "https://images.example.com/avatars/example",
        "http://images.example.com/avatars/example",
        "https://secure.gravatar.com/avatar/example?d=identicon",
      ])("preserves the upstream public avatar %s exactly", async (url) => {
        expect((await readAvatar(url)).avatarUrl).toBe(url);
      });
    },
  );

  // w23-routine/038: the host answers more than 50 with 50, which read as the last
  // page; the refusal must not be swallowed into the empty upstream-failure
  // page these reads return.
  it.each([
    ["getUserFollowers", "userListFollowers"],
    ["getUserFollowing", "userListFollowing"],
    ["getUserStarredRepos", "userListStarred"],
  ] as const)(
    "%s refuses a limit above 50 before the host",
    async (method, upstream) => {
      await expect(service[method]("testuser", 1, 51)).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: "limit must be at most 50",
      });
      await expect(service[method]("testuser", 0, 10)).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
      });
      expect(mockGiteaClient.users[upstream]).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["getUserFollowers", "userListFollowers"],
    ["getUserFollowing", "userListFollowing"],
  ] as const)(
    "%s gives disjoint pages and caches one stable list regardless of the requested window",
    async (method, upstream) => {
      const names = Array.from(
        { length: 63 },
        (_, index) =>
          `${index % 2 === 0 ? "Ada" : "bob"}-${String(index).padStart(2, "0")}`,
      );
      const supplied = [...names]
        .reverse()
        .map((login) => createMockGiteaUser({ login }));
      const read = mockGiteaClient.users[upstream];
      read.mockImplementation(
        async (_username: string, { page, limit }: HostWindow) => {
          // The host's smaller windows can repeat records instead of advancing.
          const offset = limit === HOST_PAGE_MAX ? (page - 1) * limit : 0;
          return {
            data: supplied.slice(offset, offset + limit),
            headers: new Headers({ "X-Total-Count": String(supplied.length) }),
          };
        },
      );
      const expected = [...names].sort((left, right) =>
        left.toLowerCase().localeCompare(right.toLowerCase()),
      );
      for (const limit of [20, 50, 1]) {
        const actual: string[] = [];
        for (let page = 1; page <= Math.ceil(expected.length / limit); page++) {
          const result = await service[method]("testuser", page, limit);
          expect(result.total).toBe(result.users.length);
          actual.push(...result.users.map((user) => user.username));
        }
        expect(actual).toEqual(expected);
        expect(await service[method]("TESTUSER", 70, limit)).toEqual({
          users: [],
          total: 0,
        });
      }
      expect(
        read.mock.calls.map(([, options]: HostListCall) => options),
      ).toEqual([
        { page: 1, limit: HOST_PAGE_MAX },
        { page: 2, limit: HOST_PAGE_MAX },
      ]);
    },
  );

  it("keeps a late pre-follow read out of the new snapshot and refreshes both directions", async () => {
    const follower = createMockGiteaUser({ login: "CurrentUser" });
    const followed = createMockGiteaUser({ login: "TargetUser" });
    const followers = mockGiteaClient.users.userListFollowers;
    const following = mockGiteaClient.users.userListFollowing;
    let startRead!: () => void;
    let finishRead!: () => void;
    const started = new Promise<void>((resolve) => {
      startRead = resolve;
    });
    const release = new Promise<void>((resolve) => {
      finishRead = resolve;
    });
    followers.mockImplementationOnce(async () => {
      startRead();
      await release;
      return { data: [] };
    });
    following.mockResolvedValue({ data: [] });
    mockModels.user.getById.mockResolvedValue(
      createMockUser({ ledger_username: follower.login }),
    );
    mockGetUserApiClient.mockResolvedValue(mockGiteaClient);
    mockGiteaClient.user.userCurrentPutFollow.mockImplementation(async () => {
      followers.mockResolvedValue({ data: [follower] });
      following.mockResolvedValue({ data: [followed] });
    });
    mockGiteaClient.user.userCurrentDeleteFollow.mockImplementation(
      async () => {
        followers.mockResolvedValue({ data: [] });
        following.mockResolvedValue({ data: [] });
      },
    );

    const oldRead = service.getUserFollowers("TARGETUSER");
    try {
      await started;
      expect((await service.getUserFollowing("currentuser")).total).toBe(0);
      const identity = mockContext.getCurrentIdentity();
      expect(await service.followUser("TargetUser", identity)).toMatchObject({
        success: true,
      });
      expect(
        (await service.getUserFollowers("targetuser")).users,
      ).toMatchObject([{ username: follower.login }]);
      expect(
        (await service.getUserFollowing("currentuser")).users,
      ).toMatchObject([{ username: followed.login }]);
      finishRead();
      expect((await oldRead).total).toBe(0);
      expect((await service.getUserFollowers("TARGETUSER")).total).toBe(1);
      expect(followers).toHaveBeenCalledTimes(2);
      expect(await service.unfollowUser("TargetUser", identity)).toMatchObject({
        success: true,
      });
      expect((await service.getUserFollowers("targetuser")).total).toBe(0);
      expect((await service.getUserFollowing("currentuser")).total).toBe(0);
    } finally {
      finishRead();
    }
  });

  it("deduplicates case variants even when two large host pages overlap", async () => {
    const names = Array.from(
      { length: HOST_PAGE_MAX },
      (_, index) => `reader-${index}`,
    );
    const read = mockGiteaClient.users.userListFollowers;
    const headers = new Headers({ "X-Total-Count": String(HOST_PAGE_MAX + 2) });
    read.mockResolvedValueOnce({
      data: names.map((login) => createMockGiteaUser({ login })),
      headers,
    });
    read.mockResolvedValueOnce({
      data: [
        createMockGiteaUser({ login: names[0].toUpperCase() }),
        createMockGiteaUser({ login: "zebra" }),
      ],
      headers,
    });
    const first = await service.getUserFollowers("testuser", 1, HOST_PAGE_MAX);
    const last = await service.getUserFollowers("testuser", 2, HOST_PAGE_MAX);
    expect(first.users.map((user) => user.username)).toEqual(names.sort());
    expect(last.users).toMatchObject([{ username: "zebra" }]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("discards a partially loaded list after a host failure and retries from the first page", async () => {
    const read = mockGiteaClient.users.userListFollowing;
    read.mockResolvedValueOnce({
      data: Array.from({ length: HOST_PAGE_MAX }, (_, index) =>
        createMockGiteaUser({ login: `reader-${index}` }),
      ),
    });
    read.mockRejectedValueOnce(new Error("upstream page failed"));
    read.mockResolvedValueOnce({
      data: [createMockGiteaUser({ login: "recovered" })],
    });
    expect(await service.getUserFollowing("testuser")).toEqual({
      users: [],
      total: 0,
    });
    expect((await service.getUserFollowing("testuser")).users).toMatchObject([
      { username: "recovered" },
    ]);
    expect(
      read.mock.calls.map(([, options]: HostListCall) => options.page),
    ).toEqual([1, 2, 1]);
  });

  describe("getUserProfile", () => {
    it("refuses a NUL in the username as BAD_USER_INPUT before any upstream call", async () => {
      await expect(service.getUserProfile("a\u0000b")).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining("username"),
      });
      expect(mockGiteaClient.users.userGet).not.toHaveBeenCalled();
    });

    it("should fetch and transform user profile successfully", async () => {
      const mockUser = createMockGiteaUser();
      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [],
      });
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [] },
      });

      // Mock unauthenticated context (no userId)
      mockContext.userId = undefined;

      const result = await service.getUserProfile(
        "testuser",
        viewerOf(mockContext),
      );

      expect(mockGiteaClient.users.userGet).toHaveBeenCalledWith("testuser", {
        format: "json",
      });
      expect(result.profile).toMatchObject({
        username: "testuser",
        fullName: "Test User",
        followersCount: 10,
        followingCount: 5,
        starredReposCount: 15,
      });
      expect(result.isFollowing).toBeUndefined();
      expect(result.activities).toEqual([]);
      expect(result.repositories).toEqual([]);
    });

    it("should include isFollowing status when user is authenticated", async () => {
      const mockUser = createMockGiteaUser();
      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [],
      });
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [] },
      });

      // Mock authenticated context
      mockContext.userId = "user-123";
      const mockAuthClient = createMockGiteaClient();
      mockAuthClient.user.userCurrentCheckFollowing.mockResolvedValue({
        status: 204,
      } as any);
      mockGetUserApiClient.mockResolvedValue(mockAuthClient);

      const result = await service.getUserProfile(
        "testuser",
        viewerOf(mockContext),
      );

      expect(
        mockAuthClient.user.userCurrentCheckFollowing,
      ).toHaveBeenCalledWith("testuser", { format: "json" });
      expect(result.isFollowing).toBe(true);
    });

    it("should set isFollowing to false when user is not following", async () => {
      const mockUser = createMockGiteaUser();
      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [],
      });
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [] },
      });

      // Mock authenticated context
      mockContext.userId = "user-123";
      const mockAuthClient = createMockGiteaClient();
      mockAuthClient.user.userCurrentCheckFollowing.mockRejectedValue(
        new Error("404"),
      );
      mockGetUserApiClient.mockResolvedValue(mockAuthClient);

      const result = await service.getUserProfile(
        "testuser",
        viewerOf(mockContext),
      );

      expect(result.isFollowing).toBe(false);
    });

    it("maps a Gitea 404 Response to NotFoundError", async () => {
      mockGiteaClient.users.userGet.mockRejectedValue(
        new Response(null, { status: 404, statusText: "Not Found" }),
      );

      await expect(
        service.getUserProfile("nonexistent", viewerOf(mockContext)),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("maps an empty successful user lookup to NotFoundError", async () => {
      mockGiteaClient.users.userGet.mockResolvedValue({ data: null } as any);

      await expect(
        service.getUserProfile("testuser", viewerOf(mockContext)),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("keeps genuine upstream outages as InternalServerError", async () => {
      mockGiteaClient.users.userGet.mockRejectedValue(
        new Response(null, {
          status: 503,
          statusText: "Service Unavailable",
        }),
      );

      await expect(
        service.getUserProfile("nonexistent", viewerOf(mockContext)),
      ).rejects.toBeInstanceOf(InternalServerError);
    });

    it("keeps arbitrary thrown errors as InternalServerError", async () => {
      mockGiteaClient.users.userGet.mockRejectedValue(
        new Error("network reset"),
      );

      await expect(
        service.getUserProfile("nonexistent", viewerOf(mockContext)),
      ).rejects.toBeInstanceOf(InternalServerError);
    });

    it("should fetch and transform activities", async () => {
      const mockUser = createMockGiteaUser();
      const mockActivity = createMockGiteaActivity();
      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [mockActivity],
      });
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [] },
      });

      const result = await service.getUserProfile(
        "testuser",
        viewerOf(mockContext),
      );

      expect(mockGiteaClient.users.userListActivityFeeds).toHaveBeenCalledWith(
        "testuser",
        { limit: 20 },
        { format: "json" },
      );
      expect(result.activities).toHaveLength(1);
      expect(result.activities[0]).toMatchObject({
        id: "activity-1",
        type: "commit_repo",
        content: "Committed to test-repo",
        repoName: "test-repo",
      });
    });

    it("should fetch and transform repositories", async () => {
      const mockUser = createMockGiteaUser();
      const mockRepo = createMockGiteaRepository();
      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [],
      });
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [mockRepo] },
      });

      const result = await service.getUserProfile(
        "testuser",
        viewerOf(mockContext),
      );

      expect(mockGiteaClient.repos.repoSearch).toHaveBeenCalledWith(
        PROFILE_REPO_SEARCH,
        { format: "json" },
      );
      expect(result.repositories).toHaveLength(1);
      expect(result.repositories[0]).toMatchObject({
        name: "test-repo",
        fullName: "testuser/test-repo",
        description: "A test repository",
        isPrivate: false,
      });
    });

    it("should return empty arrays on activity fetch error", async () => {
      const mockUser = createMockGiteaUser();
      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockRejectedValue(
        new Error("API Error"),
      );
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [] },
      });

      const result = await service.getUserProfile(
        "testuser",
        viewerOf(mockContext),
      );

      expect(result.activities).toEqual([]);
    });

    it("should return empty arrays on repository fetch error", async () => {
      const mockUser = createMockGiteaUser();
      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [],
      });
      mockGiteaClient.repos.repoSearch.mockRejectedValue(
        new Error("API Error"),
      );

      const result = await service.getUserProfile(
        "testuser",
        viewerOf(mockContext),
      );

      expect(result.repositories).toEqual([]);
    });

    it("uses the authenticated client for mixed-case self-views and reads the current user once", async () => {
      const mockUser = createMockGiteaUser({ login: "testuser" });
      const privateRepo = createMockGiteaRepository({
        name: "private-ledger",
        full_name: "testuser/private-ledger",
        private: true,
      });
      const mockActivity = createMockGiteaActivity({
        id: 7,
        op_type: "commit_repo",
        repo: { name: "private-ledger", full_name: "testuser/private-ledger" },
      });

      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [],
      });
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [] },
      });

      mockModels.user.getById.mockResolvedValue(
        createMockUser({ ledger_username: "testuser" }),
      );

      const mockAuthClient = createMockGiteaClient();
      mockAuthClient.user.userCurrentCheckFollowing.mockRejectedValue(
        new Error("404"),
      );
      mockAuthClient.users.userListActivityFeeds.mockResolvedValue({
        data: [mockActivity],
      });
      mockAuthClient.repos.repoSearch.mockResolvedValue({
        data: { data: [privateRepo] },
      });
      mockGetUserApiClient.mockResolvedValue(mockAuthClient);

      const result = await service.getUserProfile(
        "TestUser",
        sessionOf("user-123"),
      );

      expect(mockModels.user.getById).toHaveBeenCalledTimes(1);
      expect(mockAuthClient.users.userListActivityFeeds).toHaveBeenCalledWith(
        "testuser",
        { limit: 20 },
        { format: "json" },
      );
      expect(mockAuthClient.repos.repoSearch).toHaveBeenCalledWith(
        PROFILE_REPO_SEARCH,
        { format: "json" },
      );
      expect(
        mockGiteaClient.users.userListActivityFeeds,
      ).not.toHaveBeenCalled();
      expect(mockGiteaClient.repos.repoSearch).not.toHaveBeenCalled();
      expect(result.profile.username).toBe("testuser");
      expect(result.activities).toHaveLength(1);
      expect(result.repositories).toEqual([
        expect.objectContaining({
          name: "private-ledger",
          fullName: "testuser/private-ledger",
          isPrivate: true,
        }),
      ]);
    });

    it("keeps another authenticated user on the public client even with mixed-case username", async () => {
      const mockUser = createMockGiteaUser({ login: "testuser" });
      const publicRepo = createMockGiteaRepository({
        name: "public-ledger",
        full_name: "testuser/public-ledger",
        private: false,
      });

      mockGiteaClient.users.userGet.mockResolvedValue({ data: mockUser });
      mockGiteaClient.users.userListActivityFeeds.mockResolvedValue({
        data: [],
      });
      mockGiteaClient.repos.repoSearch.mockResolvedValue({
        data: { data: [publicRepo] },
      });

      mockModels.user.getById.mockResolvedValue(
        createMockUser({ ledger_username: "otheruser" }),
      );

      const mockAuthClient = createMockGiteaClient();
      mockAuthClient.user.userCurrentCheckFollowing.mockResolvedValue({
        status: 204,
      } as any);
      mockGetUserApiClient.mockResolvedValue(mockAuthClient);

      const result = await service.getUserProfile(
        "TESTUSER",
        sessionOf("user-456"),
      );

      expect(mockAuthClient.users.userListActivityFeeds).not.toHaveBeenCalled();
      expect(mockAuthClient.repos.repoSearch).not.toHaveBeenCalled();
      expect(mockGiteaClient.users.userListActivityFeeds).toHaveBeenCalledWith(
        "testuser",
        { limit: 20 },
        { format: "json" },
      );
      expect(mockGiteaClient.repos.repoSearch).toHaveBeenCalledWith(
        PROFILE_REPO_SEARCH,
        { format: "json" },
      );
      expect(result.activities).toEqual([]);
      expect(result.repositories).toHaveLength(1);
    });

    // w5/1236: Gitea lists `users/{username}/repos` in creation order, so the
    // 50 cap kept the oldest 50 and hid every ledger created after them. The
    // fake answers both endpoints the way Gitea does.
    describe("which 50 repositories it keeps", () => {
      const OWNER = { id: 7, login: "open" };
      const OTHER = { id: 8, login: "other" };
      type FakeRepo = Repository & { collaboratorIds?: number[] };
      const day = (n: number) =>
        new Date(Date.UTC(2026, 0, 1 + n)).toISOString();

      /** 60 public ledgers created in order, updated in an unrelated order. */
      function ledgers(): FakeRepo[] {
        return Array.from({ length: 60 }, (_, i) => ({
          id: i + 1,
          name: `ledger-${i}`,
          full_name: `open/ledger-${i}`,
          private: false,
          owner: OWNER,
          created_at: day(i),
          // 7 and 60 are coprime, so this is a permutation of 60 days.
          updated_at: day(100 + ((i * 7) % 60)),
        }));
      }

      /** Another owner's ledger the profile owner collaborates on, newest of all. */
      const shared: FakeRepo = {
        id: 100,
        name: "shared",
        full_name: "other/shared",
        private: false,
        owner: OTHER,
        created_at: day(300),
        updated_at: day(300),
        collaboratorIds: [OWNER.id],
      };

      function fakeGitea(repos: FakeRepo[], signedInAs?: number) {
        const visible = (r: FakeRepo) =>
          !r.private || r.owner?.id === signedInAs;
        return {
          users: {
            userGet: async (login: string) => ({
              data: { id: OWNER.id, login },
            }),
            userListActivityFeeds: async () => ({ data: [] }),
            // GET /users/{username}/repos: the owner's, oldest id first.
            userListRepos: async (login: string, q: { limit?: number }) => ({
              data: repos
                .filter((r) => r.owner?.login === login && visible(r))
                .sort((a, b) => a.id! - b.id!)
                .slice(0, q.limit),
            }),
          },
          repos: {
            // GET /repos/search: no `uid` searches every owner.
            repoSearch: async (q: {
              uid?: number;
              exclusive?: boolean;
              sort?: string;
              order?: string;
              limit?: number;
            }) => {
              const found = repos.filter(
                (r) =>
                  visible(r) &&
                  (!q.uid ||
                    r.owner?.id === q.uid ||
                    (!q.exclusive && r.collaboratorIds?.includes(q.uid))),
              );
              const key = q.sort === "updated" ? "updated_at" : "name";
              found.sort((a, b) => a[key]!.localeCompare(b[key]!));
              if (q.order === "desc") found.reverse();
              return { data: { data: found.slice(0, q.limit), ok: true } };
            },
          },
          user: { userCurrentCheckFollowing: async () => ({ status: 204 }) },
        };
      }

      const newestFirst = (repos: FakeRepo[]) =>
        repos
          .filter((r) => r.owner?.id === OWNER.id)
          .sort((a, b) => b.updated_at!.localeCompare(a.updated_at!))
          .slice(0, 50)
          .map((r) => r.name);

      it("keeps the owner's 50 most recently updated public ledgers, newest first", async () => {
        const repos = [...ledgers(), shared];
        mockGiteaClientFactory.getAnonymousApiClient.mockReturnValue(
          fakeGitea(repos),
        );

        const { repositories } = await service.getUserProfile("open");

        const names = repositories.map((r) => r.name);
        expect(names).toEqual(newestFirst(repos));
        // Created after the 50th ledger, updated recently.
        expect(names).toEqual(
          expect.arrayContaining(["ledger-50", "ledger-51", "ledger-53"]),
        );
        expect(names).not.toContain("shared");
      });

      it("puts the owner's private ledgers in their own view only", async () => {
        const secret: FakeRepo = {
          ...ledgers()[0],
          id: 61,
          name: "secret",
          full_name: "open/secret",
          private: true,
          created_at: day(61),
          updated_at: day(200),
        };
        const repos = [...ledgers(), secret];
        mockGiteaClientFactory.getAnonymousApiClient.mockReturnValue(
          fakeGitea(repos),
        );
        mockGetUserApiClient.mockResolvedValue(fakeGitea(repos, OWNER.id));
        mockModels.user.getById.mockResolvedValue(
          createMockUser({ ledger_username: "open" }),
        );

        const own = await service.getUserProfile("open", sessionOf("user-123"));
        const anonymous = await service.getUserProfile("open");

        expect(own.repositories.map((r) => r.name)).toEqual(newestFirst(repos));
        expect(own.repositories[0]).toMatchObject({
          name: "secret",
          isPrivate: true,
        });
        expect(anonymous.repositories.map((r) => r.name)).toEqual(
          newestFirst(ledgers()),
        );
      });

      it("returns no repositories rather than search every owner when Gitea gives no user id", async () => {
        const fake = fakeGitea([...ledgers(), shared]);
        fake.users.userGet = async (login: string) =>
          ({ data: { login } }) as never;
        mockGiteaClientFactory.getAnonymousApiClient.mockReturnValue(fake);

        const result = await service.getUserProfile("open");

        expect(result.profile.username).toBe("open");
        expect(result.repositories).toEqual([]);
      });
    });
  });

  describe("followUser", () => {
    it("should follow user successfully", async () => {
      const mockUser = createMockUser({ ledger_username: "currentuser" });
      mockModels.user.getById.mockResolvedValue(mockUser);
      mockGiteaClient.user.userCurrentPutFollow.mockResolvedValue({} as any);
      mockGetUserApiClient.mockResolvedValue(mockGiteaClient);

      const result = await service.followUser(
        "targetuser",
        mockContext.getCurrentIdentity(),
      );

      expect(mockGiteaClient.user.userCurrentPutFollow).toHaveBeenCalledWith(
        "targetuser",
        { format: "json" },
      );
      expect(authorizeOrThrow).toHaveBeenCalledWith({
        principal: mockContext.getCurrentIdentity(),
        action: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_CREATE,
        resource: userResource("user-123"),
      });
      expect(result).toEqual({
        success: true,
        isFollowing: true,
        message: "Successfully followed targetuser",
      });
    });

    it.each(["testuser", "TESTUSER", "TestUser"])(
      "should prevent user from following themselves regardless of casing (%s)",
      async (targetUsername) => {
        const mockUser = createMockUser({ ledger_username: "testuser" });
        mockModels.user.getById.mockResolvedValue(mockUser);

        const result = await service.followUser(
          targetUsername,
          mockContext.getCurrentIdentity(),
        );

        expect(mockGetUserApiClient).not.toHaveBeenCalled();
        expect(
          mockGiteaClient.user.userCurrentPutFollow,
        ).not.toHaveBeenCalled();
        expect(result).toEqual({
          success: false,
          isFollowing: false,
          message: "You cannot follow yourself",
        });
      },
    );

    it("should return error on API failure", async () => {
      const mockUser = createMockUser({ ledger_username: "currentuser" });
      mockModels.user.getById.mockResolvedValue(mockUser);
      mockGiteaClient.user.userCurrentPutFollow.mockRejectedValue(
        new Error("API Error"),
      );
      mockGetUserApiClient.mockResolvedValue(mockGiteaClient);

      const result = await service.followUser(
        "targetuser",
        mockContext.getCurrentIdentity(),
      );

      expect(result).toEqual({
        success: false,
        isFollowing: undefined,
        message: "Failed to follow targetuser",
      });
    });
  });

  describe("ensureFollowing", () => {
    it("checks follow permission before reading or updating the social graph", async () => {
      authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));

      await expect(
        service.ensureFollowing(
          "open_ledger",
          mockContext.getCurrentIdentity(),
        ),
      ).rejects.toThrow();

      expect(authorizeOrThrow).toHaveBeenCalledWith({
        principal: mockContext.getCurrentIdentity(),
        action: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_CREATE,
        resource: userResource("user-123"),
      });
      expect(mockModels.user.getById).not.toHaveBeenCalled();
      expect(mockGetUserApiClient).not.toHaveBeenCalled();
      expect(
        mockGiteaClient.user.userCurrentCheckFollowing,
      ).not.toHaveBeenCalled();
      expect(mockGiteaClient.user.userCurrentPutFollow).not.toHaveBeenCalled();
    });
  });

  describe("unfollowUser", () => {
    it("should unfollow user successfully", async () => {
      mockGiteaClient.user.userCurrentDeleteFollow.mockResolvedValue({} as any);
      mockGetUserApiClient.mockResolvedValue(mockGiteaClient);

      const result = await service.unfollowUser(
        "targetuser",
        mockContext.getCurrentIdentity(),
      );

      expect(mockGiteaClient.user.userCurrentDeleteFollow).toHaveBeenCalledWith(
        "targetuser",
        { format: "json" },
      );
      expect(authorizeOrThrow).toHaveBeenCalledWith({
        principal: mockContext.getCurrentIdentity(),
        action: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_DELETE,
        resource: userResource("user-123"),
      });
      expect(result).toEqual({
        success: true,
        isFollowing: false,
        message: "Successfully unfollowed targetuser",
      });
    });

    it("should return error on API failure", async () => {
      mockGiteaClient.user.userCurrentDeleteFollow.mockRejectedValue(
        new Error("API Error"),
      );
      mockGetUserApiClient.mockResolvedValue(mockGiteaClient);

      const result = await service.unfollowUser(
        "targetuser",
        mockContext.getCurrentIdentity(),
      );

      expect(result).toEqual({
        success: false,
        isFollowing: true,
        message: "Failed to unfollow targetuser",
      });
    });

    it("makes no Gitea write when authorization denies", async () => {
      authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(
        service.unfollowUser("targetuser", mockContext.getCurrentIdentity()),
      ).rejects.toThrow("denied");
      expect(mockGetUserApiClient).not.toHaveBeenCalled();
      expect(
        mockGiteaClient.user.userCurrentDeleteFollow,
      ).not.toHaveBeenCalled();
    });
  });

  describe("transformUserProfile", () => {
    it("should transform Gitea User to UserProfile", () => {
      const mockUser = createMockGiteaUser({
        login: "john",
        full_name: "John Doe",
        avatar_url: "https://example.com/avatar.jpg",
        description: "Software Engineer",
        location: "New York",
        website: "https://johndoe.com",
        followers_count: 50,
        following_count: 30,
        starred_repos_count: 100,
        created: "2023-06-15T12:00:00Z",
      });

      const result = (service as any).transformUserProfile(mockUser);

      expect(result).toEqual({
        username: "john",
        fullName: "John Doe",
        avatarUrl: "https://example.com/avatar.jpg",
        bio: "Software Engineer",
        location: "New York",
        website: "https://johndoe.com",
        followersCount: 50,
        followingCount: 30,
        starredReposCount: 100,
        created: new Date("2023-06-15T12:00:00Z"),
      });
    });

    it("should handle missing optional fields", () => {
      const mockUser = createMockGiteaUser({
        login: "minimal",
        full_name: undefined,
        description: undefined,
        location: undefined,
        website: undefined,
        followers_count: undefined,
        following_count: undefined,
        starred_repos_count: undefined,
        created: undefined,
      });

      const result = (service as any).transformUserProfile(mockUser);

      expect(result).toEqual({
        username: "minimal",
        fullName: undefined,
        avatarUrl: "https://example.com/avatar.jpg",
        bio: undefined,
        location: undefined,
        website: undefined,
        followersCount: 0,
        followingCount: 0,
        starredReposCount: 0,
        created: undefined,
      });
    });
  });

  describe("a profile's website", () => {
    it.each([
      ["https://example.com/me", "https://example.com/me"],
      ["http://example.com", "http://example.com"],
      ["", ""],
      ["data:text/html,x", undefined],
      ["javascript:alert(1)", undefined],
      ["ftp://example.com", undefined],
      ["/api-gateway/x", undefined],
      ["example.com", undefined],
    ])("is kept only as an http(s) address: %j", (website, expected) => {
      const result = (service as any).transformUserProfile(
        createMockGiteaUser({ website }),
      );
      expect(result.website).toBe(expected);
    });
  });

  describe("transformActivity", () => {
    it("should transform commit activity", () => {
      const mockActivity = createMockGiteaActivity({
        id: 42,
        op_type: "commit_repo",
        repo: {
          name: "my-ledger",
          full_name: "user/my-ledger",
        },
        created: "2024-01-20T15:30:00Z",
      });

      const result = (service as any).transformActivity(mockActivity);

      expect(result).toEqual({
        id: "activity-42",
        type: "commit_repo",
        content: "Committed to my-ledger",
        createdAt: new Date("2024-01-20T15:30:00Z"),
        repoName: "my-ledger",
        repoFullName: "user/my-ledger",
      });
    });

    it("should handle activity with missing repo", () => {
      const mockActivity = createMockGiteaActivity({
        id: 99,
        op_type: "commit_repo",
        repo: undefined,
      });

      const result = (service as any).transformActivity(mockActivity);

      expect(result.content).toBe("Committed to repository");
      expect(result.repoName).toBeUndefined();
    });
  });

  describe("generateActivityContent", () => {
    it("should generate content for create_repo", () => {
      const activity = { op_type: "create_repo", repo: { name: "test" } };
      const result = (service as any).generateActivityContent(activity);
      expect(result).toBe("Created repository test");
    });

    it("should generate content for star_repo", () => {
      const activity = { op_type: "star_repo", repo: { name: "test" } };
      const result = (service as any).generateActivityContent(activity);
      expect(result).toBe("Starred test");
    });

    it("should generate content for commit_repo", () => {
      const activity = { op_type: "commit_repo", repo: { name: "test" } };
      const result = (service as any).generateActivityContent(activity);
      expect(result).toBe("Committed to test");
    });

    it("should generate content for create_issue", () => {
      const activity = { op_type: "create_issue", repo: { name: "test" } };
      const result = (service as any).generateActivityContent(activity);
      expect(result).toBe("Created issue in test");
    });

    it("should use activity.content as fallback", () => {
      const activity = {
        op_type: "delete_tag" as any, // Using a valid but unmapped op_type
        repo: { name: "test" },
        content: "Custom activity content",
      };
      const result = (service as any).generateActivityContent(activity);
      expect(result).toBe("Custom activity content");
    });

    it("should use default message for unknown activity", () => {
      const activity = {
        op_type: "delete_tag" as any, // Using a valid but unmapped op_type
        repo: { name: "test" },
      };
      const result = (service as any).generateActivityContent(activity);
      expect(result).toBe("Activity in test");
    });
  });

  describe("transformRepository", () => {
    it("should transform Gitea Repository to UserRepository", () => {
      const mockRepo = createMockGiteaRepository({
        name: "awesome-repo",
        full_name: "user/awesome-repo",
        description: "An awesome repository",
        private: true,
        created_at: "2024-01-01T00:00:00Z",
        updated_at: "2024-01-20T12:00:00Z",
      });

      const result = (service as any).transformRepository(mockRepo);

      expect(result).toEqual({
        name: "awesome-repo",
        fullName: "user/awesome-repo",
        description: "An awesome repository",
        isPrivate: true,
        createdAt: new Date("2024-01-01T00:00:00Z"),
        updatedAt: new Date("2024-01-20T12:00:00Z"),
      });
    });

    it("should handle missing optional fields", () => {
      const mockRepo = createMockGiteaRepository({
        name: "minimal-repo",
        full_name: "user/minimal-repo",
        description: undefined,
        private: undefined,
        created_at: undefined,
        updated_at: undefined,
      });

      const result = (service as any).transformRepository(mockRepo);

      expect(result).toMatchObject({
        name: "minimal-repo",
        fullName: "user/minimal-repo",
        description: undefined,
        isPrivate: false,
      });
      expect(result.createdAt).toBeInstanceOf(Date);
      expect(result.updatedAt).toBeInstanceOf(Date);
    });
  });

  describe("getUserFollowers", () => {
    it("should fetch followers using admin client", async () => {
      const mockFollower1 = createMockGiteaUser({
        login: "follower1",
        full_name: "Follower One",
      });
      const mockFollower2 = createMockGiteaUser({
        login: "follower2",
        full_name: "Follower Two",
      });

      mockGiteaClient.users.userListFollowers.mockResolvedValue({
        data: [mockFollower1, mockFollower2],
      } as any);

      const result = await service.getUserFollowers("testuser", 1, 20);

      expect(mockGiteaClient.users.userListFollowers).toHaveBeenCalledWith(
        "testuser",
        FIRST_HOST_PAGE,
        HOST_READ,
      );
      expect(result.users).toHaveLength(2);
      expect(result.users[0]).toMatchObject({
        username: "follower1",
        fullName: "Follower One",
      });
      expect(result.total).toBe(2);
    });

    it("should return empty array when no followers", async () => {
      mockGiteaClient.users.userListFollowers.mockResolvedValue({
        data: [],
      } as any);

      const result = await service.getUserFollowers("testuser");

      expect(result).toEqual({
        users: [],
        total: 0,
      });
    });

    it("should handle API errors gracefully", async () => {
      mockGiteaClient.users.userListFollowers.mockRejectedValue(
        new Error("API Error"),
      );

      const result = await service.getUserFollowers("testuser");

      expect(result).toEqual({
        users: [],
        total: 0,
      });
    });

    it("defaults to returning the first twenty from the host's larger window", async () => {
      mockGiteaClient.users.userListFollowers.mockResolvedValue({
        data: Array.from({ length: 25 }, (_, index) =>
          createMockGiteaUser({ login: `follower-${index}` }),
        ),
      } as any);

      const first = await service.getUserFollowers("testuser");
      const second = await service.getUserFollowers("testuser", 2);

      expect(first.total).toBe(20);
      expect(second.total).toBe(5);
      expect(mockGiteaClient.users.userListFollowers).toHaveBeenCalledTimes(1);
    });
  });

  describe("getUserFollowing", () => {
    it("should fetch following list using admin client", async () => {
      const mockUser1 = createMockGiteaUser({
        login: "user1",
        full_name: "User One",
      });
      const mockUser2 = createMockGiteaUser({
        login: "user2",
        full_name: "User Two",
      });

      mockGiteaClient.users.userListFollowing.mockResolvedValue({
        data: [mockUser1, mockUser2],
      } as any);

      const result = await service.getUserFollowing("testuser", 1, 20);

      expect(mockGiteaClient.users.userListFollowing).toHaveBeenCalledWith(
        "testuser",
        FIRST_HOST_PAGE,
        HOST_READ,
      );
      expect(result.users).toHaveLength(2);
      expect(result.users[0]).toMatchObject({
        username: "user1",
        fullName: "User One",
      });
      expect(result.total).toBe(2);
    });

    it("should return empty array when not following anyone", async () => {
      mockGiteaClient.users.userListFollowing.mockResolvedValue({
        data: [],
      } as any);

      const result = await service.getUserFollowing("testuser");

      expect(result).toEqual({
        users: [],
        total: 0,
      });
    });

    it("should handle API errors gracefully", async () => {
      mockGiteaClient.users.userListFollowing.mockRejectedValue(
        new Error("API Error"),
      );

      const result = await service.getUserFollowing("testuser");

      expect(result).toEqual({
        users: [],
        total: 0,
      });
    });

    it("should work without user authentication", async () => {
      mockContext.userId = undefined;
      mockGiteaClient.users.userListFollowing.mockResolvedValue({
        data: [createMockGiteaUser()],
      } as any);

      const result = await service.getUserFollowing("testuser");

      expect(mockGiteaClient.users.userListFollowing).toHaveBeenCalled();
      expect(result.users).toHaveLength(1);
    });
  });

  describe("getUserStarredRepos", () => {
    it("should fetch starred repos using admin client", async () => {
      const mockRepo1 = createMockGiteaRepository({
        name: "repo1",
        full_name: "owner/repo1",
        stars_count: 50,
      });
      const mockRepo2 = createMockGiteaRepository({
        name: "repo2",
        full_name: "owner/repo2",
        stars_count: 100,
      });

      mockGiteaClient.users.userListStarred.mockResolvedValue({
        data: [mockRepo1, mockRepo2],
      } as any);

      const result = await service.getUserStarredRepos("testuser", 1, 20);

      expect(mockGiteaClient.users.userListStarred).toHaveBeenCalledWith(
        "testuser",
        { page: 1, limit: 20 },
        { format: "json" },
      );
      expect(result.repositories).toHaveLength(2);
      expect(result.repositories[0]).toMatchObject({
        name: "repo1",
        fullName: "owner/repo1",
        starsCount: 50,
      });
      expect(result.total).toBe(2);
    });

    it("should return empty array when no starred repos", async () => {
      mockGiteaClient.users.userListStarred.mockResolvedValue({
        data: [],
      } as any);

      const result = await service.getUserStarredRepos("testuser");

      expect(result).toEqual({
        repositories: [],
        total: 0,
      });
    });

    it("should handle API errors gracefully", async () => {
      mockGiteaClient.users.userListStarred.mockRejectedValue(
        new Error("API Error"),
      );

      const result = await service.getUserStarredRepos("testuser");

      expect(result).toEqual({
        repositories: [],
        total: 0,
      });
    });

    it("should work without user authentication", async () => {
      mockContext.userId = undefined;
      mockGiteaClient.users.userListStarred.mockResolvedValue({
        data: [createMockGiteaRepository()],
      } as any);

      const result = await service.getUserStarredRepos("testuser");

      expect(mockGiteaClient.users.userListStarred).toHaveBeenCalled();
      expect(result.repositories).toHaveLength(1);
    });

    it("should use custom pagination parameters", async () => {
      mockGiteaClient.users.userListStarred.mockResolvedValue({
        data: [],
      } as any);

      await service.getUserStarredRepos("testuser", 2, 30);

      expect(mockGiteaClient.users.userListStarred).toHaveBeenCalledWith(
        "testuser",
        { page: 2, limit: 30 },
        { format: "json" },
      );
    });

    // w21/130: the admin list is public-only, so a viewer's own private
    // ledger never showed under Starred.
    describe("the viewer's own list", () => {
      const ownClient = (login: string) => ({
        user: {
          userGetCurrent: jest.fn().mockResolvedValue({ data: { login } }),
          userCurrentListStarred: jest.fn().mockResolvedValue({
            data: [
              createMockGiteaRepository({
                name: "books",
                full_name: "testuser/books",
                private: true,
              }),
            ],
          }),
        },
      });

      it("reads it through the viewer's own client, private stars included", async () => {
        const client = ownClient("TestUser");
        mockGetUserApiClient.mockResolvedValue(client);

        const result = await service.getUserStarredRepos(
          "testuser",
          2,
          30,
          sessionOf("viewer-1"),
        );

        expect(mockGetUserApiClient).toHaveBeenCalledWith("viewer-1");
        expect(client.user.userCurrentListStarred).toHaveBeenCalledWith(
          { page: 2, limit: 30 },
          { format: "json" },
        );
        expect(mockGiteaClient.users.userListStarred).not.toHaveBeenCalled();
        expect(result.repositories.map((r) => r.fullName)).toEqual([
          "testuser/books",
        ]);
      });

      it("keeps the admin public list for someone else's profile", async () => {
        const client = ownClient("someone-else");
        mockGetUserApiClient.mockResolvedValue(client);
        mockGiteaClient.users.userListStarred.mockResolvedValue({
          data: [],
        } as any);

        await service.getUserStarredRepos(
          "testuser",
          1,
          20,
          sessionOf("viewer-1"),
        );

        expect(client.user.userCurrentListStarred).not.toHaveBeenCalled();
        expect(mockGiteaClient.users.userListStarred).toHaveBeenCalledWith(
          "testuser",
          { page: 1, limit: 20 },
          { format: "json" },
        );
      });
    });

    it("should transform repositories correctly", async () => {
      const mockRepo = createMockGiteaRepository({
        name: "awesome-project",
        full_name: "user/awesome-project",
        description: "An awesome project",
        private: false,
        stars_count: 250,
        updated_at: "2024-01-20T10:00:00Z",
      });

      mockGiteaClient.users.userListStarred.mockResolvedValue({
        data: [mockRepo],
      } as any);

      const result = await service.getUserStarredRepos("testuser");

      expect(result.repositories[0]).toEqual({
        name: "awesome-project",
        fullName: "user/awesome-project",
        description: "An awesome project",
        isPrivate: false,
        starsCount: 250,
        updatedAt: new Date("2024-01-20T10:00:00Z"),
      });
    });
  });
});
