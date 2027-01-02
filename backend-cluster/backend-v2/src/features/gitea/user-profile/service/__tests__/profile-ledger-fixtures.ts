/**
 * A fake of Gitea's `GET /repos/search` for a profile's ledgers
 * (w3-routine/m70), shared by the service and parity tests. It answers as
 * Gitea does: `uid` with `exclusive` keeps the owner's own repositories, `q`
 * matches the name (and the description with `includeDesc`) ignoring case,
 * treating `%` and `_` as LIKE wildcards and commas as alternatives; every
 * keyword also matches topic names, and a keyword with exactly one `/` also
 * matches the owner before it and the name after it.
 * `sort`/`order` order them, private ones reach only their signed-in owner,
 * and the whole match count comes back in `X-Total-Count`. Only `id` is a
 * total order: rows that tie on any other sort may swap from page to page, so
 * the even pages here list them the other way round (w0/059).
 */
export const OWNER = { id: 7, login: "open" };
const OTHER = { id: 8, login: "other" };
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString();

export type FakeRepo = {
  id: number;
  name: string;
  full_name: string;
  description?: string;
  topics?: string[];
  private: boolean;
  owner: { id: number; login: string };
  created_at: string;
  updated_at: string;
};

/** 60 public ledgers named across the alphabet, updated in an unrelated order. */
export function ledgers(): FakeRepo[] {
  return Array.from({ length: 60 }, (_, i) => {
    const name = `${String.fromCharCode(97 + (i % 26))}-ledger-${i}`;
    return {
      id: i + 1,
      name,
      full_name: `open/${name}`,
      description: i === 3 ? "Quarterly Payroll books" : "Examples",
      private: false,
      owner: OWNER,
      created_at: day(i),
      // 7 and 60 are coprime, so this is a permutation of 60 days.
      updated_at: day(100 + ((i * 7) % 60)),
    };
  });
}

/** The owner's private ledger, updated last of all. */
export const secret: FakeRepo = {
  id: 61,
  name: "secret",
  full_name: "open/secret",
  private: true,
  owner: OWNER,
  created_at: day(61),
  updated_at: day(300),
};

/** Another owner's public ledger, which no search by the owner's id returns. */
export const elsewhere: FakeRepo = {
  ...secret,
  id: 62,
  name: "a-elsewhere",
  full_name: "other/a-elsewhere",
  private: false,
  owner: OTHER,
};

type SearchQuery = {
  q?: string;
  includeDesc?: boolean;
  uid?: number;
  exclusive?: boolean;
  sort?: string;
  order?: string;
  page?: number;
  limit?: number;
};

/** SQL `LIKE '%keyword%'` as Gitea builds it, `%` and `_` left unescaped. */
const like = (keyword: string) => {
  const pattern = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(pattern.replaceAll("%", ".*").replaceAll("_", "."), "su");
};

/** A Gitea client reading as `signedInAs` (anonymous when absent). */
export function fakeGitea(repos: FakeRepo[], signedInAs?: number) {
  const repoSearch = jest.fn(async (q: SearchQuery) => {
    const keyword = q.q?.toLowerCase();
    const patterns = keyword?.split(",").map(like);
    const pieces = keyword?.split("/");
    const ownerName = pieces?.length === 2 ? pieces.map(like) : undefined;
    const matches = (r: FakeRepo) =>
      !patterns ||
      patterns.some(
        (pattern) =>
          pattern.test(r.name.toLowerCase()) ||
          (q.includeDesc && pattern.test(r.description?.toLowerCase() ?? "")) ||
          r.topics?.some((topic) => pattern.test(topic)),
      ) ||
      (ownerName &&
        ownerName[0]!.test(r.owner.login) &&
        ownerName[1]!.test(r.name.toLowerCase()));
    const found = repos.filter(
      (r) =>
        (!r.private || r.owner.id === signedInAs) &&
        (!q.uid || r.owner.id === q.uid) &&
        matches(r),
    );
    const key = q.sort === "updated" ? "updated_at" : "name";
    const direction = q.order === "desc" ? -1 : 1;
    const tie = (q.page ?? 1) % 2 === 0 ? -1 : 1;
    found.sort((a, b) =>
      q.sort === "id"
        ? direction * (a.id - b.id)
        : direction * a[key].localeCompare(b[key]) || tie * (a.id - b.id),
    );
    const start = ((q.page ?? 1) - 1) * (q.limit ?? 30);
    return {
      data: { data: found.slice(start, start + (q.limit ?? 30)), ok: true },
      headers: new Headers({ "X-Total-Count": String(found.length) }),
    };
  });
  return {
    repoSearch,
    client: {
      users: {
        userGet: jest.fn(async (login: string) => {
          if (login.toLowerCase() !== OWNER.login) {
            throw new Response(null, { status: 404 });
          }
          return { data: { id: OWNER.id, login: OWNER.login } };
        }),
      },
      repos: { repoSearch },
    },
  };
}
