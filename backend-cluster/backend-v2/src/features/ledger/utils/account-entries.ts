import {
  DirectiveType,
  JournalOpenPublic,
  JournalClosePublic,
  JournalTransactionPublic,
  FavaApiClient,
  FavaApiError,
  rethrowFavaError,
  unwrapFavaResponse,
} from "@/foundation/fava";

const PAGE_SIZE = 1000;

/** The journal's own filters, as the ledger service reads them. */
interface JournalFilters {
  account?: string;
  filter?: string;
  time?: string;
}

async function fetchAllByDirectiveType<T>(
  client: FavaApiClient,
  owner: string,
  repoName: string,
  directiveType:
    | DirectiveType.Open
    | DirectiveType.Close
    | DirectiveType.Transaction,
  filters: JournalFilters = {},
): Promise<T[]> {
  const { items, total } = await unwrapFavaResponse(
    client.journal.getJournal(owner, repoName, {
      ...filters,
      directive_types: [directiveType],
      limit: PAGE_SIZE,
      offset: 0,
    }),
    `fetch ${directiveType} entries`,
  );
  const allItems = [...items] as T[];

  if (total <= PAGE_SIZE) {
    return allItems;
  }

  const remainingPages = Math.ceil((total - PAGE_SIZE) / PAGE_SIZE);
  const additionalPages = await Promise.all(
    Array.from({ length: remainingPages }, (_, i) =>
      unwrapFavaResponse(
        client.journal.getJournal(owner, repoName, {
          ...filters,
          directive_types: [directiveType],
          limit: PAGE_SIZE,
          offset: (i + 1) * PAGE_SIZE,
        }),
        `fetch ${directiveType} entries (paginated)`,
      ),
    ),
  );

  for (const page of additionalPages) {
    allItems.push(...(page.items as T[]));
  }

  return allItems;
}

export async function getAllOpenEntries(
  client: FavaApiClient,
  owner: string,
  repoName: string,
): Promise<JournalOpenPublic[]> {
  return fetchAllByDirectiveType<JournalOpenPublic>(
    client,
    owner,
    repoName,
    DirectiveType.Open,
  );
}

export async function getAllCloseEntries(
  client: FavaApiClient,
  owner: string,
  repoName: string,
): Promise<JournalClosePublic[]> {
  return fetchAllByDirectiveType<JournalClosePublic>(
    client,
    owner,
    repoName,
    DirectiveType.Close,
  );
}

export async function getTransactionEntries(
  client: FavaApiClient,
  owner: string,
  repoName: string,
  filters: JournalFilters,
): Promise<JournalTransactionPublic[]> {
  return fetchAllByDirectiveType<JournalTransactionPublic>(
    client,
    owner,
    repoName,
    DirectiveType.Transaction,
    filters,
  );
}

/**
 * The close that ends each `open`: its account's first on that day or later;
 * none while the account is still open. An `open` after a close starts the
 * account again, and one on the day of the close does not, since a day's opens
 * come before its closes (stock's rule, w23-routine/538 and 542).
 */
export function closeEnding<T extends { account: string; date: string }>(
  closes: readonly T[],
): (open: { account: string; date: string }) => T | undefined {
  const byAccount = new Map<string, T[]>();
  for (const close of [...closes].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  )) {
    const known = byAccount.get(close.account);
    if (known) known.push(close);
    else byAccount.set(close.account, [close]);
  }
  return ({ account, date }) =>
    byAccount.get(account)?.find((close) => close.date >= date);
}

/** Counts the postings of each account that has one; `yarn verify:rustledger` runs it. */
export const ACCOUNT_ENTRY_COUNTS_QUERY =
  "SELECT account, count(account) ORDER BY account";

/**
 * How many postings each account has; none are known for a ledger BQL cannot
 * read (`amortize_over` spreading a purchase into an `AVERAGE` account), whose
 * accounts still list (w23-routine/541).
 */
export async function getAccountEntryCounts(
  client: FavaApiClient,
  owner: string,
  repoName: string,
): Promise<Map<string, number>> {
  const response = await client.shell
    .queryShellPost(owner, repoName, {
      query: ACCOUNT_ENTRY_COUNTS_QUERY,
    })
    .catch((error: unknown) => {
      if (error instanceof FavaApiError && error.status === 400) return null;
      return rethrowFavaError("count account entries")(error);
    });

  const result = response?.data?.data?.result;
  if (!result || !("rows" in result)) {
    return new Map();
  }

  return new Map(
    result.rows.map(([account, count]) => [String(account), Number(count)]),
  );
}

export async function getAccountReferenceCounts(
  client: FavaApiClient,
  owner: string,
  repoName: string,
): Promise<Record<string, number> | null> {
  const response = await client.reports
    .getLedgerAccountReferenceCounts(owner, repoName)
    .catch((error: unknown) => {
      if (error instanceof FavaApiError && error.status === 404) return null;
      return rethrowFavaError("get account reference counts")(error);
    });
  // A gateway ahead of its ledger service can still list accounts. Keep the
  // count unknown so the dashboard doesn't mistake it for no references.
  return (
    response && unwrapFavaResponse(response, "get account reference counts")
  );
}
