import { BadUserInputError } from "@/shared/errors";
import { assertNoNul } from "@/shared/assert-no-nul";
import { assertHostPage, HOST_PAGE_MAX } from "@/shared/host-page";

/**
 * One page of a profile's ledgers (w3-routine/m70): searched, sorted and paged
 * by the repository host, so a profile with more ledgers than one page can
 * still be read A–Z or searched as a whole. The profile read itself keeps its
 * 50 most recently updated (w5/1236).
 */
export const PROFILE_LEDGER_SORTS = ["updated", "name"] as const;
export const PROFILE_LEDGER_ORDERS = ["asc", "desc"] as const;
type ProfileLedgerSort = (typeof PROFILE_LEDGER_SORTS)[number];
type ProfileLedgerOrder = (typeof PROFILE_LEDGER_ORDERS)[number];

/** Page size when the caller sends no `limit`, as the other social lists. */
const DEFAULT_LIMIT = 20;

/** Gitea's name for each sort, and the direction a reader expects of it. */
const HOST_SORT: Record<
  ProfileLedgerSort,
  { sort: string; order: ProfileLedgerOrder }
> = {
  updated: { sort: "updated", order: "desc" },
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
