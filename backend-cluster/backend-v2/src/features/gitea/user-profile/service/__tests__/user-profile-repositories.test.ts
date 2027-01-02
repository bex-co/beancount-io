import { createCache } from "cache-manager";
import {
  UserProfileService,
  type ProfileViewer,
} from "../user-profile-service";
import { createCacheHelper } from "@/shared/cache";
import {
  OWNER,
  elsewhere,
  fakeGitea,
  ledgers,
  secret,
  type FakeRepo,
} from "./profile-ledger-fixtures";
import {
  BadUserInputError,
  ErrorCategory,
  NotFoundError,
  ServiceUnavailableError,
} from "@/shared/errors";

function setup(repos: FakeRepo[] = [...ledgers(), secret, elsewhere]) {
  const anonymous = fakeGitea(repos);
  const own = fakeGitea(repos, OWNER.id);
  const getUserApiClient = jest.fn(async () => own.client);
  const service = new UserProfileService(
    {
      getAnonymousApiClient: () => anonymous.client,
      getUserApiClient,
    } as never,
    {
      user: {
        getById: async (_db: unknown, userId: string) => ({
          ledger_username: userId === "usr_owner" ? "Open" : "someone",
        }),
      },
    } as never,
    {} as never,
    {} as never,
    createCacheHelper(createCache()),
  );
  return { service, anonymous, own, getUserApiClient };
}

/** A signed-in browser session, which may read every ledger its user can. */
const sessionOf = (userId: string): ProfileViewer => ({
  userId,
  method: "session",
  scopes: new Set(),
});

const names = (page: { repositories: { name: string }[] }) =>
  page.repositories.map((r) => r.name);

describe("UserProfileService.getUserRepositories", () => {
  it("reads the owner's newest 20 public ledgers by default, with the whole count", async () => {
    const { service, anonymous } = setup();

    const page = await service.getUserRepositories("open");

    // 60 ledgers are two host pages, read in the host's one total order.
    expect(anonymous.repoSearch.mock.calls.map(([query]) => query)).toEqual(
      [1, 2].map((hostPage) => ({
        uid: OWNER.id,
        exclusive: true,
        includeDesc: true,
        sort: "id",
        order: "desc",
        page: hostPage,
        limit: 50,
      })),
    );
    expect(page.total).toBe(60);
    const newest = ledgers()
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(0, 20)
      .map((r) => r.name);
    expect(names(page)).toEqual(newest);
    expect(page.repositories[0]).toMatchObject({
      fullName: `open/${newest[0]}`,
      isPrivate: false,
      updatedAt: expect.any(Date),
    });
  });

  /** 120 ledgers, the 46th to 55th newest updated in the same second. */
  function tiedLedgers(): FakeRepo[] {
    return Array.from({ length: 120 }, (_, i) => {
      const age = i >= 45 && i < 55 ? 45 : i;
      // 77 and 120 are coprime, so ids run in an unrelated order.
      const id = ((i * 77) % 120) + 1;
      return {
        ...elsewhere,
        id,
        name: `ledger-${id}`,
        full_name: `open/ledger-${id}`,
        owner: OWNER,
        updated_at: new Date(Date.UTC(2026, 0, 1) - age * 1000).toISOString(),
      };
    });
  }

  it.each([undefined, "ledger"])(
    "lists every ledger once when updates tie across a page boundary, searching for %s (w0/059)",
    async (q) => {
      const { service } = setup(tiedLedgers());
      const walk = async (order: string) => {
        const pages = [];
        for (const page of [1, 2, 3, 4]) {
          pages.push(
            await service.getUserRepositories("open", {
              q,
              order,
              page,
              limit: 50,
            }),
          );
        }
        expect(pages.map((p) => p.total)).toEqual([120, 120, 120, 120]);
        // The page past the end is empty.
        expect(pages.map((p) => p.repositories.length)).toEqual([
          50, 50, 20, 0,
        ]);
        return pages.flatMap((p) => p.repositories);
      };

      const newestFirst = await walk("desc");
      const oldestFirst = await walk("asc");

      expect(new Set(newestFirst.map((r) => r.name)).size).toBe(120);
      const times = newestFirst.map((r) => r.updatedAt.getTime());
      expect(times).toEqual([...times].sort((a, b) => b - a));
      expect(oldestFirst.map((r) => r.name)).toEqual(
        newestFirst.map((r) => r.name).reverse(),
      );
    },
  );

  it.each([undefined, "ledger"])(
    "costs one host request for 50 ledgers, searching for %s",
    async (q) => {
      const { service, anonymous } = setup(tiedLedgers().slice(0, 50));

      const page = await service.getUserRepositories("open", { q, page: 2 });

      expect(page.total).toBe(50);
      expect(page.repositories).toHaveLength(20);
      expect(anonymous.repoSearch).toHaveBeenCalledTimes(1);
    },
  );

  it("pages through every ledger A–Z, past the 50 most recently updated", async () => {
    const { service, anonymous } = setup();

    const pages = await Promise.all(
      [1, 2, 3].map((page) =>
        service.getUserRepositories("open", { sort: "name", page, limit: 25 }),
      ),
    );

    expect(anonymous.repoSearch.mock.calls[0][0]).toMatchObject({
      sort: "alpha",
      order: "asc",
    });
    expect(pages.map((p) => p.total)).toEqual([60, 60, 60]);
    expect(pages.map((p) => p.repositories.length)).toEqual([25, 25, 10]);
    const all = pages.flatMap(names);
    expect(all).toEqual(
      ledgers()
        .map((r) => r.name)
        .sort(),
    );
    expect(all[0].startsWith("a-")).toBe(true);
    expect(all.at(-1)!.startsWith("z-")).toBe(true);
  });

  it("honours an explicit order", async () => {
    const { service } = setup();

    const page = await service.getUserRepositories("open", {
      sort: "name",
      order: "desc",
      limit: 3,
    });

    expect(names(page)).toEqual(
      ledgers()
        .map((r) => r.name)
        .sort()
        .reverse()
        .slice(0, 3),
    );
  });

  it("searches names and descriptions across every ledger, trimming the query", async () => {
    const { service, anonymous } = setup();
    const oldest = ledgers()
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .at(-1)!.name;

    const byName = await service.getUserRepositories("open", {
      q: `  ${oldest.toUpperCase()} `,
    });
    const byDescription = await service.getUserRepositories("open", {
      q: "payroll",
    });

    expect(anonymous.repoSearch.mock.calls[0][0]).toMatchObject({
      q: oldest.toUpperCase(),
    });
    expect(byName).toMatchObject({ total: 1 });
    expect(names(byName)).toEqual([oldest]);
    expect(names(byDescription)).toEqual(["d-ledger-3"]);
  });

  it("sends no query for a blank search", async () => {
    const { service, anonymous } = setup();

    const page = await service.getUserRepositories("open", { q: "   " });

    expect(anonymous.repoSearch.mock.calls[0][0]).not.toHaveProperty("q");
    expect(page.total).toBe(60);
  });

  it.each([
    ["_", ["my_books", "notes"], undefined],
    ["%", ["savings"], undefined],
    ["a,b", ["notes"], "a"],
    ["MY_books", ["my_books"], "books"],
  ] as const)(
    "searches for %s literally in a name or description",
    async (q, expected, keyword) => {
      const namesAndDescriptions = [
        ["my_books", "Ledger"],
        ["my-books", "Ledger"],
        ["myXbooks", "Ledger"],
        ["notes", "Budget_2026: A,B"],
        ["savings", "Save 5%"],
        ["bank", "Save 5 dollars"],
      ];
      const seeds = ledgers();
      const repos = namesAndDescriptions.map(([name, description], i) => ({
        ...seeds[i]!,
        name,
        description,
        full_name: `open/${name}`,
      }));
      const { service, anonymous } = setup(repos);

      const page = await service.getUserRepositories("open", {
        q,
        sort: "name",
      });

      expect(names(page)).toEqual(expected);
      expect(page.total).toBe(expected.length);
      expect(anonymous.repoSearch.mock.calls[0]?.[0].q).toBe(keyword);
    },
  );

  it("filters before paging and counts a match beyond six host pages", async () => {
    const fixtures = Array.from({ length: 310 }, (_, i) => ({
      ...secret,
      id: i + 1000,
      name: `ledger-${String(i).padStart(3, "0")}${i === 0 || i >= 308 ? "_book" : ""}`,
      full_name: `open/ledger-${i}`,
      private: false,
      description: "Examples",
    }));
    const { service, anonymous } = setup(fixtures);

    const page = await service.getUserRepositories("open", {
      q: "_",
      sort: "name",
      order: "desc",
      page: 2,
      limit: 1,
    });

    expect(page.total).toBe(3);
    expect(names(page)).toEqual(["ledger-308_book"]);
    expect(
      anonymous.repoSearch.mock.calls.map(([request]) => request.page),
    ).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  /** Ledgers a bank search finds on Gitea, only some of them literally. */
  function bankLedgers(): FakeRepo[] {
    const seeds = ledgers();
    return [
      ["nubank", "Ledger"],
      ["m-t-bank", "Ledger"],
      ["bank-of-america", "Ledger"],
      ["statements", "Exported from Foo/Bank"],
      ["savings", "Ledger", "banking"],
    ].map(([name, description, topic], i) => ({
      ...seeds[i]!,
      name: name!,
      description,
      full_name: `open/${name}`,
      ...(topic && { topics: [topic] }),
    }));
  }

  it.each([
    ["o/bank", ["statements"]],
    ["OPEN/bank", []],
    ["n/bank", []],
  ] as const)(
    "searches for %s as text, not as Gitea's owner/name pair (w31-routine/471)",
    async (q, expected) => {
      const { service, anonymous } = setup(bankLedgers());

      const page = await service.getUserRepositories("open", { q });

      expect(names(page)).toEqual(expected);
      expect(page.total).toBe(expected.length);
      expect(anonymous.repoSearch.mock.calls[0]?.[0].q).not.toContain("/");
    },
  );

  it("leaves out a ledger that only a topic matches, in one upstream search for plain text", async () => {
    const { service, anonymous } = setup(bankLedgers());

    const page = await service.getUserRepositories("open", {
      q: "bank",
      sort: "name",
      limit: 2,
    });

    // `statements` says Foo/Bank; `savings` has only the topic `banking`.
    expect(names(page)).toEqual(["bank-of-america", "m-t-bank"]);
    expect(page.total).toBe(4);
    expect(anonymous.repoSearch).toHaveBeenCalledTimes(1);
    expect(anonymous.repoSearch.mock.calls[0]?.[0]).toMatchObject({
      q: "bank",
      page: 1,
    });
  });

  it("refuses an incomplete literal search when the upstream result count changes", async () => {
    const { service, anonymous } = setup();
    const stableSearch = anonymous.repoSearch.getMockImplementation()!;
    anonymous.repoSearch.mockImplementation(async (query) => {
      const response = await stableSearch(query);
      if (query.page === 2) response.headers.set("X-Total-Count", "59");
      return response;
    });

    await expect(
      service.getUserRepositories("open", { q: "_" }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it("includes private ledgers in the owner's own view only", async () => {
    const { service, own, anonymous, getUserApiClient } = setup();

    const mine = await service.getUserRepositories(
      "open",
      { limit: 1 },
      sessionOf("usr_owner"),
    );
    const theirs = await service.getUserRepositories(
      "open",
      { limit: 1 },
      sessionOf("usr_reader"),
    );
    const nobody = await service.getUserRepositories("open", { limit: 1 });

    expect(getUserApiClient).toHaveBeenCalledTimes(1);
    expect(getUserApiClient).toHaveBeenCalledWith("usr_owner");
    // Two host pages a read: 61 ledgers for the owner, 60 for anyone else.
    expect(own.repoSearch).toHaveBeenCalledTimes(2);
    expect(mine).toMatchObject({ total: 61 });
    expect(mine.repositories[0]).toMatchObject({
      name: "secret",
      isPrivate: true,
    });
    expect(anonymous.repoSearch).toHaveBeenCalledTimes(4);
    for (const page of [theirs, nobody]) {
      expect(page.total).toBe(60);
      expect(names(page)).not.toContain("secret");
    }
  });

  it.each([
    [{ sort: "alpha" }, "sort"],
    [{ sort: "" }, "sort"],
    [{ order: "up" }, "order"],
    [{ page: 0 }, "page"],
    [{ page: 1.5 }, "page"],
    [{ limit: 0 }, "limit"],
    [{ limit: 51 }, "limit"],
    [{ q: "a\u0000b" }, "q"],
  ])("refuses %j as bad input before reading the host", async (args, field) => {
    const { service, anonymous } = setup();

    const refusal = service.getUserRepositories("open", args);

    await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
    await expect(refusal).rejects.toMatchObject({ metadata: { field } });
    expect(anonymous.client.users.userGet).not.toHaveBeenCalled();
    expect(anonymous.repoSearch).not.toHaveBeenCalled();
  });

  it("is NOT_FOUND for a username with no account", async () => {
    const { service, anonymous } = setup();
    anonymous.client.users.userGet.mockRejectedValue(
      new Response(null, { status: 404 }),
    );

    await expect(service.getUserRepositories("ghost")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(anonymous.repoSearch).not.toHaveBeenCalled();
  });

  it.each([
    [
      "the search fails",
      (repoSearch: jest.Mock) =>
        repoSearch.mockRejectedValue(new Error("Gitea is down")),
    ],
    [
      "the host sends no count",
      (repoSearch: jest.Mock) =>
        repoSearch.mockResolvedValue({
          data: { data: [], ok: true },
          headers: new Headers(),
        }),
    ],
  ])("is unavailable, not an empty page, when %s", async (_case, break_) => {
    const { service, anonymous } = setup();
    break_(anonymous.repoSearch);

    const failure = service.getUserRepositories("open");

    await expect(failure).rejects.toBeInstanceOf(ServiceUnavailableError);
    await expect(failure).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
  });

  it("searches nothing rather than every owner when Gitea gives no user id", async () => {
    const { service, anonymous } = setup();
    anonymous.client.users.userGet.mockResolvedValue({
      data: { login: "open" },
    } as never);

    await expect(service.getUserRepositories("open")).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
    expect(anonymous.repoSearch).not.toHaveBeenCalled();
  });
});
