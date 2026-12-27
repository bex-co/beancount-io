import type { ApolloClient } from "@apollo/client";
import {
  LedgerDirectoryDocument,
  type LedgerDirectoryQuery,
} from "../../generated-graphql/graphql";

export const DIRECTORY_PAGE_SIZE = 30;
type Ledger = LedgerDirectoryQuery["listLedgers"][number];
type Snapshot = {
  ledgers: Ledger[];
  loading: boolean;
  error: boolean;
};

function ordered(ledgers: Ledger[]): Ledger[] {
  return [
    ...new Map(ledgers.map((ledger) => [ledger.id, ledger])).values(),
  ].sort((a, b) =>
    a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0,
  );
}

/** One account directory shared by creation and the drawer, backed by Apollo pages. */
export class LedgerDirectory {
  /**
   * A page from the persisted cache, tolerating fields added to the query since
   * it was written: a list cached before `description` existed missed in
   * `readQuery`, the read went to the network, and offline the whole drawer
   * list was dropped (w21/391). The page counts when its rows are there; a
   * missing description is none.
   */
  private cachedPage(variables: {
    page: number;
    limit: number;
  }): LedgerDirectoryQuery | null {
    const diff = this.client.cache.diff<LedgerDirectoryQuery>({
      query: LedgerDirectoryDocument,
      variables,
      returnPartialData: true,
      optimistic: false,
    });
    const rows = diff.result?.listLedgers as Partial<Ledger>[] | undefined;
    if (
      !Array.isArray(rows) ||
      !rows.every(
        (row) =>
          typeof row.id === "string" &&
          typeof row.name === "string" &&
          typeof row.fullName === "string" &&
          typeof row.private === "boolean",
      )
    ) {
      return null;
    }
    return {
      listLedgers: rows.map((row) => ({
        ...(row as Ledger),
        description: row.description ?? null,
      })),
    };
  }

  private snapshot: Snapshot = { ledgers: [], loading: true, error: false };
  private listeners = new Set<() => void>();
  private request?: AbortController;

  constructor(private client: ApolloClient<unknown>) {}

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(snapshot: Snapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }

  dispose = () => this.request?.abort();

  // Keep a confirmed creation visible even if the subsequent refresh fails.
  refresh = (created?: Ledger) => this.load(true, created);

  /**
   * The cached list at once, then one network read that replaces it whole
   * (w21/054). The cache is persisted, so a plain `load()` never asked again
   * after the first fetch, and a ledger deleted on the web stayed in the
   * drawer through every relaunch. A failed revalidation keeps the cached
   * list without reporting an error: it is a background check, and the
   * drawer's pull to refresh still says when the network is down. Answers
   * whether the network read succeeded.
   */
  revalidate = async (): Promise<boolean> => {
    await this.load();
    const cached = this.snapshot;
    try {
      await this.load(true);
      return true;
    } catch (error) {
      if (cached.ledgers.length === 0) throw error;
      this.publish({ ...cached, loading: false, error: false });
      return false;
    }
  };

  async load(refresh = false, created?: Ledger): Promise<void> {
    this.request?.abort();
    const request = new AbortController();
    this.request = request;
    const previous = created
      ? ordered([...this.snapshot.ledgers, created])
      : this.snapshot.ledgers;
    this.publish({ ledgers: previous, loading: true, error: false });
    try {
      // A refresh holds its pages until the list is complete: evicting first
      // left the persisted cache empty when the fetch failed, so the second
      // offline launch showed no ledgers (w21/066).
      const fetched: Array<{
        variables: { page: number; limit: number };
        data: LedgerDirectoryQuery;
      }> = [];
      const ledgers: Ledger[] = [];
      const ids = new Set<string>();
      for (let page = 1; ; page++) {
        if (request.signal.aborted) return;
        const variables = { page, limit: DIRECTORY_PAGE_SIZE };
        let data = refresh ? null : this.cachedPage(variables);
        if (!data) {
          const result = await this.client.query<LedgerDirectoryQuery>({
            query: LedgerDirectoryDocument,
            variables,
            // Commit only current responses: even a link that ignores abort must
            // not repopulate the cache with pages from before a creation/refresh.
            fetchPolicy: "no-cache",
            context: {
              fetchOptions: { signal: request.signal },
              queryDeduplication: false,
            },
          });
          if (request.signal.aborted) return;
          data = result.data;
          if (refresh) {
            fetched.push({ variables, data });
          } else {
            this.client.writeQuery({
              query: LedgerDirectoryDocument,
              variables,
              data,
            });
          }
        }
        const before = ids.size;
        for (const ledger of data.listLedgers) {
          ids.add(ledger.id);
          ledgers.push(ledger);
        }
        const complete = data.listLedgers.length < DIRECTORY_PAGE_SIZE;
        if (!complete && ids.size === before) {
          throw new Error("Ledger directory pagination made no progress");
        }
        if (complete && refresh) {
          // Drop every argument variant, including unobserved pages used at
          // sign-in, and write the new pages in the same broadcast.
          this.client.cache.batch({
            update: (cache) => {
              cache.evict({ id: "ROOT_QUERY", fieldName: "listLedgers" });
              for (const page of fetched) {
                cache.writeQuery({ query: LedgerDirectoryDocument, ...page });
              }
            },
          });
        }
        // First load is progressive. A refresh replaces the previous complete
        // list atomically so later-page rows never vanish while it is in flight.
        if (complete || previous.length === 0) {
          this.publish({
            ledgers: ordered(created ? [...ledgers, created] : ledgers),
            loading: !complete,
            error: false,
          });
        }
        if (complete) return;
      }
    } catch (error) {
      if (request.signal.aborted) return;
      this.publish({ ...this.snapshot, loading: false, error: true });
      throw error;
    }
  }
}
