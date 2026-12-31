import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import { config } from "@/config";
import { setLedgersHandler } from "@/api/ledgers";
import { restErrorMiddleware } from "@/server/error-middleware";
import { clearMemoizedGiteaClients } from "@/features/gitea/service/gitea-client-factory";
import {
  SEARCH_DEFAULT_LIMIT,
  SEARCH_DEFAULT_PAGE,
  mightBeOwnerName,
  normalizeSearchText,
  readMatches,
  repoMatchesTerm,
  searchPage,
  searchTerms,
  type SearchPage,
} from "@/api/ledger-search";

const AUTH = `Basic ${Buffer.from("alice:synthetic-password").toString("base64")}`;

type Repo = {
  id: number;
  name: string;
  full_name: string;
  owner: number;
  description: string;
};

const repo = (
  id: number,
  owner: string,
  ownerId: number,
  name: string,
  description = "",
): Repo => ({
  id,
  name,
  full_name: `${owner}/${name}`,
  owner: ownerId,
  description,
});

// Gitea checks a substring of the name and optionally the description, with
// SQL LIKE wildcards and comma-separated alternatives. `uid` limits the owner,
// and `priority_owner_id` only sorts one owner's ledgers first.
// A query with one `/` is also tried as `owner/name`, lower-cased against the
// owner as stored (checked against Gitea 1.24.7 on PostgreSQL).
const REPOS = [
  repo(1, "open_ledger", 7, "crypto-example", "Crypto sample"),
  repo(2, "open_ledger", 7, "kroger", "Groceries"),
  repo(3, "open_ledger", 7, "stocks-example", "Stocks sample"),
  repo(4, "alice", 1, "my-book", "Household budget"),
  repo(5, "bob", 2, "example-ledger", "Work"),
  repo(6, "elsewhere", 9, "demo", "A demo of open_ledger/kroger"),
  // An owner with more ledgers than one upstream page holds.
  ...Array.from({ length: 130 }, (_, i) =>
    repo(100 + i, "gallery", 11, `book-${String(i + 1).padStart(3, "0")}`),
  ),
  repo(300, "literal", 12, "file_notes", "Household archive"),
  repo(301, "literal", 12, "file-notes", "Household archive"),
  repo(302, "literal", 12, "percent", "Save 5%"),
  repo(303, "literal", 12, "comma", "A note: A,B"),
  repo(304, "Pascal", 13, "2024", "Capitalized owner"),
  repo(305, "Pascal", 13, "budget", "Capitalized owner"),
  repo(306, "Pascal_Co", 14, "books", "Capitalized owner"),
];
const OWNERS: Record<string, number> = {
  open_ledger: 7,
  alice: 1,
  bob: 2,
  gallery: 11,
  Pascal: 13,
  Pascal_Co: 14,
};

function wire(r: Repo): Record<string, unknown> {
  return {
    id: r.id,
    name: r.name,
    full_name: r.full_name,
    owner: { id: r.owner },
    private: false,
    empty: false,
    size: 1,
    description: r.description,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    permissions: null,
  };
}

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("GET /ledgers/search reads the query as words (w21/245)", () => {
  const upstreamCalls: string[] = [];
  let catalog: Repo[] = REPOS;
  // Searches Gitea is answering right now, and the most at once.
  let inFlight = 0;
  let mostInFlight = 0;
  let searchDelayMs = 0;
  let upstream: http.Server;
  let ledgerServer: http.Server;
  let ledgerUrl: string;
  const originalGiteaUrl = config.gitea.baseUrl;

  beforeAll(async () => {
    upstream = http.createServer((request, response) => {
      const url = new URL(request.url!, "http://upstream");
      upstreamCalls.push(`${url.pathname}${url.search}`);
      const send = (status: number, data: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(data));
      };
      const user = /^\/api\/v1\/users\/([^/]+)$/.exec(url.pathname);
      if (user) {
        const typed = decodeURIComponent(user[1]).toLowerCase();
        const login = Object.keys(OWNERS).find(
          (name) => name.toLowerCase() === typed,
        );
        return login === undefined
          ? send(404, { message: "user does not exist" })
          : send(200, { id: OWNERS[login], login });
      }
      if (url.pathname === "/api/v1/repos/search") {
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        const answer = () => {
          inFlight -= 1;
          searchRepos(url, send);
        };
        return void (searchDelayMs > 0
          ? setTimeout(answer, searchDelayMs)
          : answer());
      }
      return send(500, { message: `Unexpected: ${request.url}` });
    });
    const searchRepos = (
      url: URL,
      send: (status: number, data: unknown) => void,
    ) => {
      const q = url.searchParams.get("q")?.toLowerCase();
      const like = (text: string, keyword: string) =>
        new RegExp(
          keyword
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
            .replaceAll("%", ".*")
            .replaceAll("_", "."),
          "su",
        ).test(text);
      const keywords = q?.split(",");
      const path = q?.split("/");
      const uid = url.searchParams.get("uid");
      const desc = url.searchParams.get("includeDesc") === "true";
      const page = Number(url.searchParams.get("page") ?? "1");
      const limit = Number(url.searchParams.get("limit") ?? "20");
      const first = Number(url.searchParams.get("priority_owner_id"));
      const found = catalog.filter(
        (r) =>
          (uid === null || r.owner === Number(uid)) &&
          (!keywords ||
            keywords.some(
              (keyword) =>
                like(r.name.toLowerCase(), keyword) ||
                (desc && like(r.description.toLowerCase(), keyword)),
            ) ||
            (path?.length === 2 &&
              like(r.full_name.split("/")[0], path[0]) &&
              like(r.name.toLowerCase(), path[1]))),
      );
      found.sort(
        (a, b) => Number(b.owner === first) - Number(a.owner === first),
      );
      send(200, {
        ok: true,
        data: found.slice((page - 1) * limit, page * limit).map(wire),
      });
    };
    config.gitea.baseUrl = await listen(upstream);
    clearMemoizedGiteaClients();
    const app = new Koa();
    const router = new Router();
    setLedgersHandler(router);
    app.use(restErrorMiddleware()).use(router.routes());
    ledgerServer = http.createServer(app.callback());
    ledgerUrl = await listen(ledgerServer);
  });

  beforeEach(() => {
    upstreamCalls.length = 0;
    catalog = REPOS;
    mostInFlight = 0;
    searchDelayMs = 0;
  });

  afterAll(async () => {
    await Promise.all(
      [ledgerServer, upstream].map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    );
    config.gitea.baseUrl = originalGiteaUrl;
    clearMemoizedGiteaClients();
  });

  const search = async (query: string): Promise<string[]> => {
    const response = await fetch(`${ledgerUrl}/ledgers/search?${query}`, {
      headers: { authorization: AUTH },
      signal: AbortSignal.timeout(5000),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { data: { full_name: string }[] };
    };
    return body.data.data.map((r) => r.full_name);
  };

  const searchRaw = async (
    query: string,
  ): Promise<{ status: number; error: string }> => {
    const response = await fetch(`${ledgerUrl}/ledgers/search?${query}`, {
      headers: { authorization: AUTH },
      signal: AbortSignal.timeout(5000),
    });
    const body = (await response.json()) as {
      data?: unknown;
      error?: string;
    };
    return { status: response.status, error: body.error ?? "" };
  };

  it("finds crypto-example for the words 'crypto example'", async () => {
    expect(await search("q=crypto%20example&include_desc=true")).toEqual([
      "open_ledger/crypto-example",
    ]);
  });

  it.each([
    ["_", ["elsewhere/demo", "literal/file_notes"]],
    ["%", ["literal/percent"]],
    ["a,b", ["literal/comma"]],
    ["FILE_notes household", ["literal/file_notes"]],
  ])(
    "keeps literal matches for %s before slicing the page",
    async (query, expected) => {
      const params = new URLSearchParams({
        q: query,
        include_desc: "true",
        limit: "1",
      });
      for (const [index, name] of expected.entries()) {
        params.set("page", String(index + 1));
        expect(await search(params.toString())).toEqual([name]);
      }
      params.set("page", String(expected.length + 1));
      expect(await search(params.toString())).toEqual([]);
    },
  );

  it("checks a literal word in descriptions only when requested", async () => {
    expect(await search("q=%25&include_desc=false")).toEqual([]);
    expect(await search("q=_&include_desc=false")).toEqual([
      "literal/file_notes",
    ]);
  });

  // Every surface titles a ledger `owner/name` (w23-routine/487). `kroger` and
  // its description hold no part of `open_ledger`.
  it.each([
    ["open_ledger/kroger", ["open_ledger/kroger", "elsewhere/demo"]],
    ["OPEN_LEDGER/KROGER", ["open_ledger/kroger", "elsewhere/demo"]],
    ["open_ledger/kr", ["open_ledger/kroger", "elsewhere/demo"]],
    ["open_ledger/crypto", ["open_ledger/crypto-example"]],
    ["groceries open_ledger/", ["open_ledger/kroger"]],
    ["literal/file_notes", ["literal/file_notes"]],
    ["literal/file-notes", ["literal/file-notes"]],
    ["Pascal/2024", ["Pascal/2024"]],
    ["pascal/bud", ["Pascal/budget"]],
    ["Pascal/", ["Pascal/2024", "Pascal/budget"]],
    ["pascal_co/books", ["Pascal_Co/books"]],
    ["nobody_here/kroger", []],
    ["open_ledger/%", []],
  ])("finds a ledger typed as its title: %s", async (query, expected) => {
    const params = new URLSearchParams({ q: query, include_desc: "true" });
    expect(await search(params.toString())).toEqual(expected);
  });

  it("finds a title without searching descriptions", async () => {
    expect(await search("q=open_ledger/kroger")).toEqual([
      "open_ledger/kroger",
    ]);
  });

  it("lists and pages an owner typed with its slash", async () => {
    const page = (n: number) =>
      search(`q=open_ledger/&include_desc=true&limit=2&page=${n}`);
    expect(await page(1)).toEqual([
      "open_ledger/crypto-example",
      "open_ledger/kroger",
    ]);
    expect(await page(2)).toEqual([
      "open_ledger/stocks-example",
      "elsewhere/demo",
    ]);
    expect(await page(3)).toEqual([]);
  });

  it("lists an owner's ledgers, then ledgers that merely mention it", async () => {
    expect(await search("q=open_ledger&include_desc=true")).toEqual([
      "elsewhere/demo",
      "open_ledger/crypto-example",
      "open_ledger/kroger",
      "open_ledger/stocks-example",
    ]);
  });

  it("narrows an owner's ledgers by another word", async () => {
    expect(await search("q=open_ledger%20crypto&include_desc=true")).toEqual([
      "open_ledger/crypto-example",
    ]);
  });

  it("needs every word", async () => {
    expect(await search("q=crypto%20household&include_desc=true")).toEqual([]);
  });

  it("pages the matches, not Gitea's pages", async () => {
    const first = await search(
      "q=open_ledger&include_desc=true&limit=2&page=1",
    );
    const second = await search(
      "q=open_ledger&include_desc=true&limit=2&page=2",
    );
    expect(first).toEqual(["elsewhere/demo", "open_ledger/crypto-example"]);
    expect(second).toEqual([
      "open_ledger/kroger",
      "open_ledger/stocks-example",
    ]);
    expect(
      await search("q=open_ledger&include_desc=true&limit=2&page=3"),
    ).toEqual([]);
  });

  it("leaves a single word that names no owner to Gitea, as before", async () => {
    expect(await search("q=example")).toEqual([
      "open_ledger/crypto-example",
      "open_ledger/stocks-example",
      "bob/example-ledger",
    ]);
    expect(await search("q=crypto")).toEqual(["open_ledger/crypto-example"]);
  });

  // The OpenAPI contract pages search results by a 1-based `page` and a
  // positive `limit` (backend-v2's GraphQL twin holds both with
  // `assertPageArgs`, and the retired Python service's FastAPI schema refused
  // the rest with 422). Below 1 the local window mis-slices: `page=0` answers
  // an empty page beside real matches, a negative one reads from the result's
  // end, and `limit=-5` drops its last matches — the same class #317 fixed on
  // the journal reads. Both search paths refuse them alike.
  it.each([
    ["q=crypto%20example&page=0", "page must be a positive integer"],
    ["q=crypto%20example&page=-1", "page must be a positive integer"],
    ["q=crypto%20example&limit=0", "limit must be a positive integer"],
    ["q=crypto%20example&limit=-5", "limit must be a positive integer"],
    ["q=crypto&page=0", "page must be a positive integer"],
    ["q=crypto&limit=0", "limit must be a positive integer"],
    ["q=gallery&page=-1&limit=50", "page must be a positive integer"],
  ])("refuses %p with 400", async (query, message) => {
    expect(await searchRaw(query)).toEqual({ status: 400, error: message });
  });

  it("still pages a valid window on both search paths", async () => {
    expect(
      await search("q=open_ledger&include_desc=true&limit=2&page=2"),
    ).toEqual(["open_ledger/kroger", "open_ledger/stocks-example"]);
    expect(await search("q=example&limit=2&page=2")).toEqual([
      "bob/example-ledger",
    ]);
  });

  it("does not expand an owner the caller already pinned with uid", async () => {
    expect(await search("q=open_ledger&uid=7")).toEqual([]);
    expect(
      upstreamCalls.some((call) => call.startsWith("/api/v1/users/")),
    ).toBe(false);
  });

  it("passes an empty query straight through", async () => {
    expect((await search("limit=3")).length).toBe(3);
    expect(await search("q=%20%20&limit=2")).toEqual([
      "open_ledger/crypto-example",
      "open_ledger/kroger",
    ]);
  });

  /** The repository searches Gitea was asked for, as `<search> page=<n>`. */
  const searchesRead = (): string[] =>
    upstreamCalls
      .filter((call) => call.startsWith("/api/v1/repos/search?"))
      .map((call) => {
        const params = new URL(call, "http://upstream").searchParams;
        const search = params.has("uid")
          ? `uid=${params.get("uid")}`
          : `q=${params.get("q")}`;
        return `${search} page=${params.get("page")}`;
      })
      .sort();
  const book = (n: number) => `gallery/book-${String(n).padStart(3, "0")}`;

  it("reads only the upstream pages an owner's first page needs (w2/135)", async () => {
    const first = await search("q=gallery&limit=50&page=1");
    expect(first).toEqual(Array.from({ length: 50 }, (_, i) => book(i + 1)));
    expect(searchesRead()).toEqual(["q=gallery page=1", "uid=11 page=1"]);
  });

  it("asks Gitea for a title itself, not for the owner's every ledger", async () => {
    await search("q=open_ledger/kroger");
    expect(searchesRead()).toEqual(["q=open_ledger/kroger page=1"]);
  });

  it("leaves a title without punctuation to Gitea's own paging", async () => {
    expect(await search("q=gallery/&limit=50&page=3")).toEqual(
      Array.from({ length: 30 }, (_, i) => book(101 + i)),
    );
    expect(searchesRead()).toEqual(["q=gallery/ page=3"]);
  });

  it("requests the pages a later page needs together, not in turn (w2/135)", async () => {
    searchDelayMs = 100;
    const third = await search("q=gallery&limit=50&page=3");
    expect(third).toEqual(Array.from({ length: 30 }, (_, i) => book(101 + i)));
    expect(searchesRead()).toEqual([
      "q=gallery page=1",
      "q=gallery page=2",
      "q=gallery page=3",
      "uid=11 page=1",
      "uid=11 page=2",
      "uid=11 page=3",
    ]);
    expect(mostInFlight).toBe(6);
  });

  it("answers every page as the same window of the whole result (w2/135)", async () => {
    const all = await search("q=gallery&limit=500&page=1");
    expect(all).toEqual(Array.from({ length: 130 }, (_, i) => book(i + 1)));
    for (const limit of [7, 20, 50, 60]) {
      for (let page = 1; page <= Math.ceil(130 / limit) + 1; page++) {
        expect(await search(`q=gallery&limit=${limit}&page=${page}`)).toEqual(
          all.slice((page - 1) * limit, page * limit),
        );
      }
    }
  });

  // backend-v2 asks with `owner_id` for a credential that may see one ledger:
  // the answer is the same search's, cut to that ledger's owner.
  describe("for one owner's ledgers alone (owner_id)", () => {
    // Every query shape: Gitea's own paging, several words, a word that names
    // an owner, a title, a literal word, and an owner pinned with `uid`.
    const queries = [
      "",
      "q=example",
      "q=book",
      "q=gallery",
      "q=open_ledger&include_desc=true",
      "q=gallery%20book-1",
      "q=gallery/",
      "q=open_ledger/kr&include_desc=true",
      "q=_&include_desc=true",
      "q=nobody",
      "uid=11",
    ];
    /** Every page of a search, read as backend-v2 reads them. */
    const everyPage = async (query: string) => {
      const names: string[] = [];
      for (let page = 1; ; page++) {
        const read = await search(`${query}&limit=50&page=${page}`);
        names.push(...read);
        if (read.length < 50) return { names, pages: page };
      }
    };

    it.each([
      ["alice", 1],
      ["open_ledger", 7],
      ["elsewhere", 9],
      ["gallery", 11],
    ])("answers with every match of %s and no other", async (owner, id) => {
      for (const query of queries) {
        const all = (await everyPage(query)).names;
        const only = (await everyPage(`${query}&owner_id=${id}`)).names;
        expect({ query, names: only.sort() }).toEqual({
          query,
          names: all.filter((name) => name.startsWith(`${owner}/`)).sort(),
        });
      }
    });

    it("reads no further than the owner's ledgers, however many others match", async () => {
      const others = Array.from({ length: 1000 }, (_, i) =>
        repo(1000 + i, "bob", 2, `bob-book-${i}`, "shared notes"),
      );
      catalog = [...others, repo(1, "alice", 1, "my-book", "Household")];
      for (const [query, searches] of [
        ["", 1],
        ["q=bob-book", 1],
        ["q=alice/", 1],
        ["q=bob", 2],
        ["q=bob%20book", 1],
        ["q=bob%20nothing", 1],
        ["q=bob-book-_", 1],
        ["priority_owner_id=2", 1],
      ] as const) {
        upstreamCalls.length = 0;
        const { pages } = await everyPage(`${query}&owner_id=1`);
        expect({ query, pages, searches: searchesRead().length }).toEqual({
          query,
          pages: 1,
          searches,
        });
      }
    });
  });
});

describe("readMatches (w2/135)", () => {
  // Two searches that overlap, as a word search overlaps an owner's ledgers.
  const SEARCHES = [
    Array.from({ length: 23 }, (_, i) => ({ id: i * 3 })),
    Array.from({ length: 41 }, (_, i) => ({ id: i * 2 })),
  ];
  const keep = (repo: { id: number }) => repo.id % 5 !== 0;
  const pageSize = 10;
  const maxPages = 4;

  const reader = () => {
    const reads: string[] = [];
    const readPage = async (
      search: number,
      page: number,
    ): Promise<SearchPage<{ id: number }>> => {
      reads.push(`${search}:${page}`);
      return {
        ok: search === 0 ? null : true,
        data: SEARCHES[search].slice((page - 1) * pageSize, page * pageSize),
      };
    };
    return { reads, readPage };
  };

  // What reading every page of every search finds: first occurrences, kept.
  const seen = new Set<number>();
  const everything = SEARCHES.flatMap((repos) =>
    repos.slice(0, pageSize * maxPages),
  )
    .filter((repo) => !seen.has(repo.id) && Boolean(seen.add(repo.id)))
    .filter(keep)
    .map((repo) => repo.id);

  it("finds the same first matches as reading every page", async () => {
    for (let wanted = 0; wanted <= everything.length + 2; wanted++) {
      const { readPage } = reader();
      const { matches, ok } = await readMatches(2, readPage, {
        keep,
        wanted,
        pageSize,
        maxPages,
      });
      expect(matches.slice(0, wanted).map((repo) => repo.id)).toEqual(
        everything.slice(0, wanted),
      );
      expect(ok).toBe(true);
    }
  });

  it("reads no page past the ones the wanted matches come from", async () => {
    const { reads, readPage } = reader();
    await readMatches(2, readPage, { keep, wanted: 5, pageSize, maxPages });
    expect(reads.sort()).toEqual(["0:1", "1:1"]);
  });

  it("reads the pages the window spans from every search at once", async () => {
    const { reads, readPage } = reader();
    const { matches } = await readMatches(2, readPage, {
      keep,
      wanted: 25,
      pageSize,
      maxPages,
    });
    expect(matches.slice(0, 25).map((repo) => repo.id)).toEqual(
      everything.slice(0, 25),
    );
    expect(reads.sort()).toEqual(["0:1", "0:2", "0:3", "1:1", "1:2", "1:3"]);
  });

  it("reads every page of every search, up to maxPages, for an endless window", async () => {
    const { reads, readPage } = reader();
    const { matches } = await readMatches(2, readPage, {
      keep,
      wanted: Infinity,
      pageSize,
      maxPages,
    });
    expect(matches.map((repo) => repo.id)).toEqual(everything);
    expect(reads.sort()).toEqual([
      "0:1",
      "0:2",
      "0:3",
      "0:4",
      "1:1",
      "1:2",
      "1:3",
      "1:4",
    ]);
  });
});

describe("ledger search words", () => {
  it("splits a query into words and reads hyphens as breaks", () => {
    expect(searchTerms("  crypto   example ")).toEqual(["crypto", "example"]);
    expect(searchTerms(undefined)).toEqual([]);
    expect(normalizeSearchText("Open_Ledger/Crypto-Example")).toBe(
      "open ledger crypto example",
    );
    expect(
      repoMatchesTerm(
        { full_name: "open_ledger/crypto-example" },
        "ledger crypto",
      ),
    ).toBe(true);
    expect(
      repoMatchesTerm({ full_name: "a/b", description: "Household" }, "house"),
    ).toBe(true);
    expect(repoMatchesTerm({ full_name: "a/b" }, "zzz")).toBe(false);
  });

  it("only looks up words that can be an owner name", () => {
    expect(mightBeOwnerName("open_ledger")).toBe(true);
    expect(mightBeOwnerName("a/b")).toBe(false);
    expect(mightBeOwnerName("-x")).toBe(false);
    expect(mightBeOwnerName("a".repeat(40))).toBe(false);
  });
});

describe("searchPage", () => {
  it("defaults to the first page of the default size", () => {
    expect(searchPage(undefined, undefined)).toEqual({
      page: SEARCH_DEFAULT_PAGE,
      limit: SEARCH_DEFAULT_LIMIT,
    });
    expect(searchPage(2, 7)).toEqual({ page: 2, limit: 7 });
  });

  it.each([[0], [-1], [1.5], [Number.NaN]])(
    "refuses page %p",
    (page: number) => {
      expect(() => searchPage(page, 20)).toThrow(
        "page must be a positive integer",
      );
    },
  );

  it.each([[0], [-3], [2.5], [Number.NaN]])(
    "refuses limit %p",
    (limit: number) => {
      expect(() => searchPage(1, limit)).toThrow(
        "limit must be a positive integer",
      );
    },
  );
});
