/**
 * One place that knows which queries derive from the ledger, so no screen has
 * to hand-maintain a `refetchQueries` array.
 *
 * Why this exists: the cache has no `typePolicies` that normalize or invalidate
 * anything (its policies, in `./cache.ts`, only merge selections and give every
 * through-today trial balance one key), so root fields are keyed by field name
 * + args and a write invalidates nothing implicitly. Nothing self-heals either — `(tabs)/_layout`
 * sets `lazy: false`, so all five tabs mount once and stay mounted, and
 * `network-only` only fires on mount.
 *
 * The whole mechanism is `cache.evict` inside `refetchQueries`'s `updateCache`.
 * That one move covers both halves of the problem: Apollo hands
 * `onQueryUpdated` exactly the watched queries the eviction dirtied — whatever
 * their fetch policy — and the eviction also clears variable sets nobody is
 * watching, which is the only way a `cache-first` query like the `/budget`
 * page's interval totals ever stops serving pre-write numbers.
 *
 * Apollo calls `onQueryUpdated` once per watcher, not once per read: every
 * Transactions row reads the ledger's read context, so one save sent one
 * `LedgerReadContext` per row on screen (w23-routine/365). The read-back goes
 * out once per document and variables; the other watchers of that read pick
 * the result up from the cache.
 *
 * Note the absent `include:` option. Naming the documents there is redundant
 * (eviction already dirties them) and Apollo logs "Unknown query named ..." for
 * every one that has no active observer — which, with five tabs mounted out of
 * fourteen documents, is most of them on every write.
 *
 * Kept free of any `@/` imports so the jest-lite runner can require it.
 */
import {
  isNetworkRequestSettled,
  makeVar,
  NetworkStatus,
} from "@apollo/client";
import type { ApolloClient, ObservableQuery } from "@apollo/client";
import { canonicalStringify, print } from "@apollo/client/utilities";
import { readLimitError } from "./read-limit";

/**
 * How much of the ledger a write touched.
 *
 * - `errors` — cheap enough to fire on every editor save while the user is
 *   still typing. The editor renders these, so they must be current the moment
 *   the save lands.
 * - `entries` — one directive changed: a transaction added, edited or deleted,
 *   an account opened, a budget written.
 * - `file` — a whole `.bean` file changed. The broadest write in the app: it
 *   can rewrite every transaction, account, balance and parse error at once.
 */
export type LedgerInvalidationScope = "errors" | "entries" | "file";

const ERRORS_FIELDS = ["getLedgerErrors"] as const;

const ENTRIES_FIELDS = [
  ...ERRORS_FIELDS,
  "getLedgerJournal",
  "getLedgerBalanceSheet",
  "getLedgerTrialBalance",
  "getLedgerAccountReport",
  "getLedgerAccountJournal",
  "getLedgerIncomeStatement",
  "getLedgerIntervalTotals",
  // Price dates behind the market-valued balances above; an entry write can
  // add a `price` directive.
  "getLedgerCommodities",
  "getLedgerManagedPrices",
  "ledgerMeta",
  // The account list (`attributes.accounts`) and close dates: opening or
  // closing an account changes them, and a new account has no posting for any
  // other read to carry — Accounts kept the pre-write tree (w21/056). The
  // first is read back without being dropped (`KEPT_FIELD`).
  "getLedger",
  "getLedgerAccountDirectives",
  // Every write is a git commit, so the notifications history moves too.
  "listCommits",
  // Home's Latest Updates lists the user's own commits ("Committed to …"); the
  // server drops its cached activity on the same write (w21/600).
  "getFeed",
  // Size, sha and lastCommitSha in the file browser: an entry write commits to
  // its file, and a stale sha handed back to `deleteLedgerFile` as the
  // optimistic lock refused the delete until a refresh (w21/079).
  "getLedgerDirContent",
  // Fixed app-authored BQL aggregations (Merchants directory and later
  // merchant/recurring views). Evict on every entry write so rollups stay exact.
  "queryShell",
] as const;

const FILE_FIELDS = [
  ...ENTRIES_FIELDS,
  "getLedgerNarrations",
  "getLedgerPayees",
  "getLedgerPayeeAccounts",
] as const;

/**
 * Root query fields — what `cache.evict` takes, not operation names.
 * `file` is a superset of `entries` is a superset of `errors`, by construction.
 *
 * Deliberately absent:
 * - `homeCharts` — the client no longer defines this operation at all (the
 *   `.graphql` file was deleted once nothing called `useHomeChartsQuery`); the
 *   field still exists server-side. Home's net-worth chart reads
 *   `getLedgerBalanceSheet`, which is in `entries`.
 * - `getLedgerEntryContext` — evicting it after a *delete* would send the
 *   still-mounted detail screen back for an entry that no longer exists. The
 *   edit screen, which reads its own slice back, refetches it explicitly.
 * - `userProfile`, `suggestTransactionCategories` — not ledger-derived. The
 *   last one is an LLM call, which is why this is a curated list and not a
 *   blanket `include: "active"`.
 */
export const LEDGER_SCOPE_FIELDS: Record<
  LedgerInvalidationScope,
  readonly string[]
> = {
  errors: ERRORS_FIELDS,
  entries: ENTRIES_FIELDS,
  file: FILE_FIELDS,
};

/**
 * Read back like the rest, but not dropped first: this field also says whether
 * the user may write, and what the ledger calls its roots and its currency. A
 * form opened while a save was still being read back found none of it, so +
 * right after a save opened a page titled "Ledger" (w23-routine/532). A screen
 * opened then now shows what the ones already open show, the last answer, until
 * the new one lands. Each reads the field again as it mounts, so an old answer
 * never stays, and a refusal takes the permissions away (`refused-access.ts`).
 */
const KEPT_FIELD = "getLedger";

/**
 * Bumped on every invalidation. Watched-query consumers need nothing from this
 * — eviction reaches them — but code that reads the ledger through a one-off
 * `client.query` does: it is not an observable query, so nothing re-runs it.
 * The Home budget panel is the case in point. It fetches interval totals
 * imperatively per budget and keys its effect on the budget *directives*, which
 * a new transaction does not change — so without a signal to depend on it would
 * keep showing pre-write actuals over a cache entry that was correctly evicted.
 */
export const ledgerRevisionVar = makeVar(0);

let wholeLedgerReadBackAt = Number.NEGATIVE_INFINITY;

/**
 * When the last read-back of the whole ledger (`entries` or `file`) started,
 * on `Date.now()`'s clock. A return to a tab counts it as that tab's refresh:
 * a save from Home's + pops the form back onto Home, and the tab-focus refresh
 * that return set off re-sent every read the save was already reading back
 * (w23-routine/400).
 */
export const lastLedgerReadBackAt = (): number => wholeLedgerReadBackAt;

/** What `invalidateLedgerData` asks of the cache persistor around a refetch. */
export type InvalidationPersistence = {
  begin(): void;
  end(succeeded: boolean): void;
};

let persistence: InvalidationPersistence | null = null;

export function setInvalidationPersistence(
  next: InvalidationPersistence | null,
): void {
  persistence = next;
}

/**
 * Pauses `persistor` while invalidations are in flight and, once the last one
 * has settled, saves the cache only if every refetch succeeded. After a failed
 * one the disk keeps its last complete snapshot: the pre-write ledger beats an
 * evicted, empty one. Overlapping invalidations share one pause.
 */
export function createInvalidationGuard(persistor: {
  pause(): void;
  resume(): void;
  persist(): Promise<void>;
}): InvalidationPersistence {
  let inFlight = 0;
  let failed = false;
  return {
    begin() {
      if (inFlight === 0) failed = false;
      inFlight += 1;
      persistor.pause();
    },
    end(succeeded) {
      if (!succeeded) failed = true;
      inFlight -= 1;
      if (inFlight > 0) return;
      persistor.resume();
      if (!failed) persistor.persist().catch(() => undefined);
    },
  };
}

/**
 * Re-run one watcher's read on the network.
 *
 * The read-back after a write must not fold into a read already in flight:
 * that one answers with the rows as they stood before the write, and a deleted
 * row stayed listed (w21/904). Only these reads skip deduplication; the
 * screens' own co-mounted queries still share one request (w21/975).
 */
function readBack(
  observableQuery: ObservableQuery,
  failedAs?: Error,
): Promise<unknown> {
  return observableQuery.reobserve(
    {
      fetchPolicy: "network-only",
      pollInterval: 0,
      context: {
        ...observableQuery.options.context,
        failedAs,
        queryDeduplication: false,
      },
    },
    NetworkStatus.refetch,
  );
}

/**
 * Whether a watcher has a request of its own on the wire. That request left
 * before the write, and Apollo writes its answer to the cache unless the same
 * watcher has sent a newer one since, so a shared read-back that lands first
 * would be overwritten with pre-write rows (w21/904). Such a watcher reads
 * back for itself.
 *
 * Apollo keeps the status on the watcher's private `queryInfo`, where its own
 * `refetchQueries` reads it. Should that ever move, every watcher counts as
 * busy: a read-back each again, never a stale one.
 */
function hasRequestInFlight(observableQuery: ObservableQuery): boolean {
  const { queryInfo } = observableQuery as unknown as {
    queryInfo?: { networkStatus?: NetworkStatus };
  };
  if (!queryInfo) return true;
  const status = queryInfo.networkStatus;
  return status !== undefined && !isNetworkRequestSettled(status);
}

/**
 * Drop every cached read of the ledger in `scope` and re-run the ones on screen.
 *
 * Never rejects. The write it follows has already committed, so reporting an
 * invalidation failure to the caller would invite a duplicate write. Await it
 * when the caller is about to navigate into a screen that must already be
 * correct; otherwise let it settle in the background.
 */
export async function invalidateLedgerData(
  client: ApolloClient<unknown>,
  scope: LedgerInvalidationScope,
): Promise<void> {
  const fields = LEDGER_SCOPE_FIELDS[scope];
  // Before the first await: the save's screen leaves as soon as the write
  // answers, and the tab it returns to asks at once.
  if (scope !== "errors") wholeLedgerReadBackAt = Date.now();

  // The persistor saves on every cache write, evictions included. Saved while
  // the cache is empty and the refetch then fails, the disk copy is the empty
  // one and the next offline launch shows "Failed to load" everywhere
  // (w21/350). Hold saving until the refetch has settled.
  persistence?.begin();
  let succeeded = false;
  try {
    // The first watcher of each read sends the read-back. Every watcher
    // returns `false`, which holds back the evicted, empty cache result Apollo
    // would otherwise broadcast: the others keep their rows until the answer
    // lands in the cache instead of each going back to the network for it.
    // Two kinds still read for themselves: a watcher with a pre-write request
    // in flight, and, if the shared read-back fails, each of the rest, so
    // every screen reports the failure as it did when each read alone. One
    // that got no answer in time fails them all with it: a request per row
    // would go out over the same dead connection, and saving would stay on
    // hold for as long again (w23-routine/559).
    const readBacks = new Map<string, Promise<unknown>>();
    const pending: Promise<unknown>[] = [];
    await client.refetchQueries({
      updateCache(cache) {
        for (const fieldName of fields) {
          if (fieldName === KEPT_FIELD) {
            // Marks its watchers for the read-back below, as an eviction does.
            cache.modify({
              fields: { [fieldName]: (_kept, { INVALIDATE }) => INVALIDATE },
            });
          } else {
            cache.evict({ id: "ROOT_QUERY", fieldName });
          }
        }
        cache.gc();
      },
      onQueryUpdated: (observableQuery) => {
        const read = `${print(observableQuery.query)}${canonicalStringify(
          observableQuery.variables ?? {},
        )}`;
        const shared = readBacks.get(read);
        if (!shared) {
          const own = readBack(observableQuery);
          readBacks.set(read, own);
          pending.push(own);
        } else if (hasRequestInFlight(observableQuery)) {
          pending.push(readBack(observableQuery));
        } else {
          pending.push(
            shared.catch((error: unknown) =>
              readBack(observableQuery, readLimitError(error)),
            ),
          );
        }
        return false;
      },
    });
    const failure = (await Promise.allSettled(pending)).find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === "rejected",
    );
    if (failure) throw failure.reason;
    succeeded = true;
  } catch (error: unknown) {
    console.warn(`ledger invalidation (${scope}) failed`, error);
  } finally {
    persistence?.end(succeeded);
    // After the eviction, so a consumer woken by this re-reads on a cold cache
    // rather than racing the refetch. Bumped even when the refetch failed —
    // the cache was still cleared, and a stale reader must not stay stale.
    ledgerRevisionVar(ledgerRevisionVar() + 1);
  }
}
