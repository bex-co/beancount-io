import { BadUserInputError } from "@/shared/errors";
import { assertNoNul } from "@/shared/assert-no-nul";
import { assertHostPage, HOST_PAGE_MAX } from "@/shared/host-page";
import type { Repository } from "@/features/gitea/client/gitea-api";

/**
 * One page of a profile's ledgers (w3-routine/m70): searched, sorted and paged
 * across all of them, so a profile with more ledgers than one page can still
 * be read A–Z or searched as a whole. The profile read itself keeps its 50
 * most recently updated (w5/1236).
 */
export const PROFILE_LEDGER_SORTS = ["updated", "name"] as const;
export const PROFILE_LEDGER_ORDERS = ["asc", "desc"] as const;
type ProfileLedgerSort = (typeof PROFILE_LEDGER_SORTS)[number];
type ProfileLedgerOrder = (typeof PROFILE_LEDGER_ORDERS)[number];

/** Page size when the caller sends no `limit`, as the other social lists. */
const DEFAULT_LIMIT = 20;
const CANDIDATE_PAGES_PER_BATCH = 6;
const CANDIDATE_READ_TIMEOUT_MS = 30_000;

/**
 * The order Gitea pages each sort in, and the direction a reader expects of
 * it. Gitea's own `updated` compares whole seconds and nothing else, so
 * ledgers updated in the same second may swap between two of its pages: one
 * comes back twice and another never (w0/059). Its `id` is a total order, so
 * `updated` reads every candidate by id and is sorted here. Names have no ties
 * within one owner.
 */
const HOST_SORT: Record<
  ProfileLedgerSort,
  { sort: string; order: ProfileLedgerOrder }
> = {
  updated: { sort: "id", order: "desc" },
  name: { sort: "alpha", order: "asc" },
};

/** One wording for the read and each argument, on GraphQL, REST and MCP. */
export const PROFILE_LEDGER_DOCS = {
  read: "One page of a profile's ledgers that the caller may see: the owner's own view with an account-wide credential includes their private ledgers; everyone else, and a credential pinned to one ledger, sees public ones. Searched, sorted and paged by the server; total counts every match. An unknown username is NOT_FOUND, and a failed read is an error rather than an empty page.",
  username: "The profile's username",
  q: "Keep ledgers whose name or description contains this text, ignoring case",
  sort: '"updated" (the default) orders by last update; "name" orders by name',
  order:
    '"asc" or "desc"; defaults to "desc" for updated (newest first) and "asc" for name (A–Z)',
  page: "1-based page number; defaults to 1",
  limit: `Ledgers per page, 1 to ${HOST_PAGE_MAX}; defaults to ${DEFAULT_LIMIT}`,
  total: "How many ledgers match, across every page",
} as const;

export interface ProfileLedgerArgs {
  q?: string | null;
  sort?: string | null;
  order?: string | null;
  page?: number | null;
  limit?: number | null;
}

const isOneOf = <T extends string>(
  values: readonly T[],
  value: string,
): value is T => (values as readonly string[]).includes(value);

/**
 * The host search for a request, refused as bad input before any host call:
 * GraphQL takes these as plain strings and numbers, so this is where it gets
 * the refusals REST's and MCP's schemas give.
 */
export function profileLedgerSearch(args: ProfileLedgerArgs) {
  const q = args.q ?? undefined;
  assertNoNul(q, "q");
  const sort = args.sort ?? "updated";
  if (!isOneOf(PROFILE_LEDGER_SORTS, sort)) {
    throw new BadUserInputError('sort must be "updated" or "name"', "sort");
  }
  const order = args.order ?? HOST_SORT[sort].order;
  if (!isOneOf(PROFILE_LEDGER_ORDERS, order)) {
    throw new BadUserInputError('order must be "asc" or "desc"', "order");
  }
  const page = args.page ?? 1;
  const limit = args.limit ?? DEFAULT_LIMIT;
  assertHostPage(page, limit);
  return {
    ...(q?.trim() && { q: q.trim() }),
    includeDesc: true,
    sort: HOST_SORT[sort].sort,
    order,
    page,
    limit,
  };
}

type HostSearch = ReturnType<typeof profileLedgerSearch>;
type HostResult = { rows: Repository[]; total: number };

const updatedAt = (repo: Repository) =>
  new Date(repo.updated_at ?? 0).getTime();

/**
 * Keep the ledgers whose name or description contains `q` literally, then
 * count and page them. Gitea reads every keyword as search syntax: `%` and
 * `_` are wildcards and a comma separates alternatives (w5/1648), a keyword
 * with one `/` also matches `owner/name`, and every keyword matches topics
 * (w31-routine/471). So its results are only candidates, whatever `q` holds.
 * Without `q` every ledger matches, and only the sort by update needs them
 * all (`HOST_SORT`): the host pages names itself.
 */
export async function readProfileLedgerSearch(
  search: HostSearch,
  read: (query: HostSearch, signal?: AbortSignal) => Promise<HostResult>,
): Promise<HostResult> {
  const { q = "", page, limit, ...sort } = search;
  const byUpdate = sort.sort === HOST_SORT.updated.sort;
  if (!q && !byUpdate) return read(search);

  // Every literal match also contains the longest literal fragment. Keep
  // LIKE escapes and Gitea's owner/name query syntax out of that fragment.
  const keyword = q.split(/[%_,\\/]/u).reduce((best, part) => {
    const candidate = part.trim();
    return candidate.length > best.length ? candidate : best;
  }, "");
  const signal = AbortSignal.timeout(CANDIDATE_READ_TIMEOUT_MS);
  const candidatePage = (page: number) =>
    read(
      { ...sort, ...(keyword && { q: keyword }), page, limit: HOST_PAGE_MAX },
      signal,
    );
  const needle = q.toLowerCase();
  const matchesLiteral = (repo: Repository) =>
    repo.name?.toLowerCase().includes(needle) ||
    repo.description?.toLowerCase().includes(needle);

  const first = await candidatePage(1);
  const matches = first.rows.filter(matchesLiteral);
  let scanned = first.rows.length;
  const lastPage = Math.ceil(first.total / HOST_PAGE_MAX);
  // A page cap would make `total` and later pages depend on what Gitea had
  // already returned. Bound concurrent requests and time, then count all.
  for (let next = 2; next <= lastPage; next += CANDIDATE_PAGES_PER_BATCH) {
    const length = Math.min(CANDIDATE_PAGES_PER_BATCH, lastPage - next + 1);
    const batch = await Promise.all(
      Array.from({ length }, (_, index) => candidatePage(next + index)),
    );
    for (const result of batch) {
      if (result.total !== first.total)
        throw new Error("Gitea search count changed during pagination");
      scanned += result.rows.length;
      matches.push(...result.rows.filter(matchesLiteral));
    }
  }
  if (scanned !== first.total)
    throw new Error("Gitea search returned an incomplete list");
  if (byUpdate) {
    const direction = sort.order === "asc" ? 1 : -1;
    matches.sort(
      (a, b) =>
        direction * (updatedAt(a) - updatedAt(b) || (a.id ?? 0) - (b.id ?? 0)),
    );
  }
  const start = (page - 1) * limit;
  return { rows: matches.slice(start, start + limit), total: matches.length };
}
