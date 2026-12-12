import fs from "fs";
import path from "path";

// w21/904: a write made while a refresh was in flight showed pre-write data,
// because the post-write refetch was folded into the older request.
//
// Relative requires: the jest-lite runner has no `@/` alias for value imports.

const QUERY = `
  query getRows($ledgerId: String!) {
    getLedgerErrors(ledgerId: $ledgerId) {
      filename
      lineno
      message
    }
  }
`;

/**
 * A client over a server that answers `state.delay` ms later with the rows as
 * they stood on arrival, or fails if `state.offline` was set on arrival.
 */
function makeClient(deduplicate: boolean, defaultOptions?: object) {
  const {
    ApolloClient,
    InMemoryCache,
    ApolloLink,
    Observable,
    gql,
  } = require("@apollo/client");
  const state = {
    rows: ["Coffee", "DELME"],
    requests: 0,
    offline: false,
    delay: 100,
  };
  const link = new ApolloLink(
    () =>
      new Observable(
        (observer: {
          next: (v: unknown) => void;
          complete: () => void;
          error: (e: unknown) => void;
        }) => {
          state.requests += 1;
          const seen = [...state.rows];
          const offline = state.offline;
          setTimeout(() => {
            if (offline) {
              observer.error(new Error("offline"));
              return;
            }
            observer.next({
              data: {
                getLedgerErrors: seen.map((message) => ({
                  __typename: "LedgerError",
                  filename: "main.bean",
                  lineno: 1,
                  message,
                })),
              },
            });
            observer.complete();
          }, state.delay);
        },
      ),
  );
  return {
    client: new ApolloClient({
      link,
      cache: new InMemoryCache(),
      queryDeduplication: deduplicate,
      defaultOptions,
    }),
    query: gql(QUERY),
    state,
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Watch = {
  subscribe: (observer: object) => unknown;
  refetch: () => Promise<unknown>;
  getCurrentResult: () => {
    data?: { getLedgerErrors?: { message: string }[] };
    error?: unknown;
  };
};

/**
 * One read on screen the way the app watches the ledger's read context: the
 * `LedgerGuard`'s read and each screen's under the app's default options, and
 * each row's `cache-only` hook. Returns them in that order.
 */
function mountScreen(
  client: { watchQuery: (options: object) => Watch },
  query: unknown,
  screens: number,
  rows: number,
): Watch[] {
  const watches = [
    ...Array.from({ length: 1 + screens }, () => ({})),
    ...Array.from({ length: rows }, () => ({ fetchPolicy: "cache-only" })),
  ].map((policy) =>
    client.watchQuery({ query, variables: { ledgerId: "L" }, ...policy }),
  );
  for (const watch of watches) {
    watch.subscribe({ next: () => undefined, error: () => undefined });
  }
  return watches;
}

/** The rows a watcher shows, as `useQuery` reads them. */
const shown = (watch: Watch) =>
  watch.getCurrentResult().data?.getLedgerErrors?.map((row) => row.message);

describe("a write while a refresh is in flight", () => {
  it("is read back by the invalidation, not folded into the older request", async () => {
    const { invalidateLedgerData } = require("../invalidate-ledger");
    const { client, query, state } = makeClient(true);
    const rows: string[][] = [];
    const watch = client.watchQuery({
      query,
      variables: { ledgerId: "L" },
      fetchPolicy: "network-only",
    });
    watch.subscribe(
      (result: { data?: { getLedgerErrors: { message: string }[] } }) => {
        if (result.data)
          rows.push(result.data.getLedgerErrors.map((row) => row.message));
      },
    );
    await wait(150);
    // A refresh (the tab focus, the return from background) is on its way
    // when the delete commits.
    watch.refetch().catch(() => undefined);
    await wait(10);
    state.rows = ["Coffee"];
    await invalidateLedgerData(client, "file");
    await wait(300);
    expect(state.requests >= 3).toBe(true);
    expect(rows[rows.length - 1]).toEqual(["Coffee"]);
  });

  // w21/975: switching deduplication off for the whole client sent a request
  // for every co-mounted hook of one query.
  it("leaves the app's client deduplicating, and skips it only for the read-back", () => {
    const read = (file: string) =>
      fs.readFileSync(path.join(__dirname, file), "utf8").replace(/\s+/g, "");
    expect(read("../client.ts").includes("queryDeduplication")).toBe(false);
    expect(
      read("../invalidate-ledger.ts").includes(
        "queryDeduplication:false,},},NetworkStatus.refetch,)",
      ),
    ).toBe(true);
  });

  it("sends one request for five identical watchers", async () => {
    const { client, query, state } = makeClient(true);
    const watches = Array.from({ length: 5 }, () =>
      client.watchQuery({
        query,
        variables: { ledgerId: "L" },
        fetchPolicy: "cache-and-network",
      }),
    );
    for (const watch of watches) watch.subscribe(() => undefined);
    await wait(250);
    expect(state.requests).toBe(1);
  });
});

// w23-routine/365: Apollo hands the read-back every watcher of an evicted read,
// and each sent its own request: one `LedgerReadContext` per row on screen.
describe("the read-back after a write", () => {
  const { APOLLO_DEFAULT_OPTIONS } = require("../default-options");

  it("asks once for a read that a screen and ten rows share", async () => {
    const { invalidateLedgerData } = require("../invalidate-ledger");
    const requestsFor = async (screens: number, rows: number) => {
      const { client, query, state } = makeClient(true, APOLLO_DEFAULT_OPTIONS);
      const watches = mountScreen(client, query, screens, rows);
      await wait(150);
      const before = state.requests;
      state.rows = ["Coffee"];
      await invalidateLedgerData(client, "entries");
      await wait(150);
      for (const watch of watches) expect(shown(watch)).toEqual(["Coffee"]);
      return state.requests - before;
    };
    const alone = await requestsFor(0, 0);
    expect(alone).toBe(1);
    expect(await requestsFor(2, 10)).toBe(alone);
  });

  it("leaves no watcher on pre-write rows when its own refresh lands last", async () => {
    const { invalidateLedgerData } = require("../invalidate-ledger");
    const { client, query, state } = makeClient(true, APOLLO_DEFAULT_OPTIONS);
    const watches = mountScreen(client, query, 2, 10);
    await wait(150);
    // Two screens revalidate on a slow network as the delete commits.
    state.delay = 300;
    watches[1]!.refetch().catch(() => undefined);
    watches[2]!.refetch().catch(() => undefined);
    await wait(10);
    state.delay = 100;
    state.rows = ["Coffee"];
    await invalidateLedgerData(client, "entries");
    await wait(400);
    for (const watch of watches) expect(shown(watch)).toEqual(["Coffee"]);
  });

  it("reports a failed read-back on every watcher, not only the one that asked", async () => {
    const { invalidateLedgerData } = require("../invalidate-ledger");
    const { client, query, state } = makeClient(true, APOLLO_DEFAULT_OPTIONS);
    const watches = mountScreen(client, query, 2, 10);
    await wait(150);
    state.offline = true;
    await invalidateLedgerData(client, "entries");
    await wait(50);
    for (const watch of watches) {
      expect(shown(watch)).toEqual(["Coffee", "DELME"]);
      expect(Boolean(watch.getCurrentResult().error)).toBe(true);
    }
  });
});
