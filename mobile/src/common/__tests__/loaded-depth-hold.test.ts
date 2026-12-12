/**
 * w23-routine/375: a refresh that re-runs a paged list's first page (the
 * return to the app, a tab's return, a save) brought the reader's rows back
 * (w21/526) but rendered the first page alone for one round trip. The content
 * fell below the reader's offset, iOS clamped it, and the restored rows landed
 * under it: the list jumped up about a page.
 *
 * These tests run the real `useLoadedDepth` over a real Apollo client, with
 * the app's default options and its own `refreshOnForeground` and
 * `invalidateLedgerData`, and record the rows the list renders each time.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";

const PAGE = 20;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Entry = { entry_hash: string; narration: string };
type Journal = { getLedgerJournal: { total: number; data: Entry[] } };
type Result = { data?: Journal; networkStatus: number };
type Watch = {
  subscribe: (observer: object) => unknown;
  getCurrentResult: () => Result;
  fetchMore: (options: object) => Promise<unknown>;
  refetch: () => Promise<unknown>;
};

// Just enough of React for one hook: slots in call order, effects after the
// render when their deps change, and a state update that renders again.
let slots: any[] = [];
let cursor = 0;
let effects: (() => void)[] = [];
let scheduleRender: () => void = () => undefined;
const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((dep, i) => dep === b[i]);
const fakeReact = {
  useRef: (initial: unknown) => (slots[cursor++] ??= { current: initial }),
  useState: (initial: unknown) => {
    const slot = (slots[cursor++] ??= { value: initial });
    slot.set ??= (next: unknown) => {
      slot.value =
        typeof next === "function"
          ? (next as (v: unknown) => unknown)(slot.value)
          : next;
      scheduleRender();
    };
    return [slot.value, slot.set];
  },
  useCallback: (fn: unknown, deps: unknown[]) => {
    const slot = slots[cursor];
    if (!slot || !sameDeps(slot.deps, deps)) slots[cursor] = { fn, deps };
    return slots[cursor++].fn;
  },
  useEffect: (fn: () => void, deps: unknown[]) => {
    const i = cursor++;
    const slot = slots[i];
    if (slot && sameDeps(slot.deps, deps)) return;
    effects.push(() => {
      slots[i] = { deps };
      fn();
    });
  },
};

type Hook = (
  input: {
    listKey: string;
    rows: Entry[];
    total: number;
    networkStatus: number;
  },
  restore: (limit: number) => unknown,
  onReload?: () => void,
) => { rows: Entry[]; forget: () => void };

function loadHook(): Hook {
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "loaded-depth.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  const modules: Record<string, unknown> = {
    react: fakeReact,
    "@apollo/client": require("@apollo/client"),
  };
  const exports: Record<string, any> = {};
  new Function("exports", "require", source)(
    exports,
    (id: string) => modules[id],
  );
  return exports.useLoadedDepth;
}

const entries = (count: number): Entry[] =>
  Array.from({ length: count }, (_, i) => ({
    entry_hash: `h${String(i + 1).padStart(2, "0")}`,
    narration: `item ${String(count - i).padStart(2, "0")}`,
  }));

/** A server that pages `state.entries` 50 ms after each request. */
function makeClient() {
  const {
    ApolloClient,
    InMemoryCache,
    ApolloLink,
    Observable,
    gql,
  } = require("@apollo/client");
  const { APOLLO_DEFAULT_OPTIONS } = require("../apollo/default-options");
  const state = { entries: entries(45), offlineFrom: Infinity, requests: 0 };
  const link = new ApolloLink(
    (operation: { variables: { query: { offset: number; limit: number } } }) =>
      new Observable(
        (observer: {
          next: (v: unknown) => void;
          complete: () => void;
          error: (e: unknown) => void;
        }) => {
          state.requests += 1;
          const { offset, limit } = operation.variables.query;
          const rows = state.entries.slice(offset, offset + limit);
          const total = state.entries.length;
          const offline = offset >= state.offlineFrom;
          setTimeout(() => {
            if (offline) {
              observer.error(new Error("offline"));
              return;
            }
            observer.next({
              data: {
                getLedgerJournal: {
                  __typename: "JournalResult",
                  total,
                  data: rows,
                },
              },
            });
            observer.complete();
          }, 50);
        },
      ),
  );
  const client = new ApolloClient({
    link,
    cache: new InMemoryCache(),
    defaultOptions: APOLLO_DEFAULT_OPTIONS,
  });
  const query = gql(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "graphql",
        "queries",
        "getLedgerJournal.graphql",
      ),
      "utf8",
    ),
  );
  return { client, query, state };
}

/**
 * Transactions as far as this matters: one journal read on screen that pages
 * with `fetchMore` and keeps its depth through `useLoadedDepth`. `renders`
 * holds the narrations the list showed on each render.
 */
async function mountList() {
  slots = [];
  effects = [];
  // Called as the screen would, outside React: the fake runs its slots.
  const runHook = loadHook();
  const { client, query, state } = makeClient();
  const watch: Watch = client.watchQuery({
    query,
    variables: { ledgerId: "L", query: { offset: 0, limit: PAGE } },
    notifyOnNetworkStatusChange: true,
  });
  const renders: string[][] = [];
  let forget = () => undefined as void;

  const loadMore = (limit = PAGE) =>
    watch
      .fetchMore({
        variables: {
          ledgerId: "L",
          query: {
            offset: watch.getCurrentResult().data!.getLedgerJournal.data.length,
            limit,
          },
        },
        updateQuery: (
          prev: Journal,
          { fetchMoreResult }: { fetchMoreResult: Journal },
        ) => ({
          getLedgerJournal: {
            ...prev.getLedgerJournal,
            total: fetchMoreResult.getLedgerJournal.total,
            data: [
              ...prev.getLedgerJournal.data,
              ...fetchMoreResult.getLedgerJournal.data,
            ],
          },
        }),
      })
      .catch(() => undefined);

  const render = () => {
    cursor = 0;
    const result = watch.getCurrentResult();
    const shown = runHook(
      {
        listKey: "L",
        rows: result.data?.getLedgerJournal.data ?? [],
        total: result.data?.getLedgerJournal.total ?? 0,
        networkStatus: result.networkStatus,
      },
      (limit) => loadMore(limit),
    );
    forget = shown.forget;
    renders.push(shown.rows.map((row) => row.narration));
    const run = effects;
    effects = [];
    run.forEach((effect) => effect());
  };
  // Renders follow store updates in a later task, as React schedules them.
  let queued = false;
  scheduleRender = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      render();
    });
  };
  watch.subscribe({ next: scheduleRender, error: scheduleRender });
  render();
  await wait(100);
  // The reader scrolls to the second page.
  await loadMore();
  await wait(50);
  expect(renders[renders.length - 1].length).toBe(40);
  return {
    client,
    state,
    renders,
    pull: async () => {
      forget();
      await watch.refetch().catch(() => undefined);
      await wait(50);
    },
  };
}

/** Every render from the reload on, and the rows the list ends with. */
async function whileRefreshing(
  list: Awaited<ReturnType<typeof mountList>>,
  refresh: () => Promise<unknown>,
) {
  const from = list.renders.length;
  await refresh();
  await wait(300);
  const during = list.renders.slice(from);
  return { during, last: during[during.length - 1] };
}

describe("a refresh that re-runs page one of a 40-row list", () => {
  const { refreshOnForeground } = require("../apollo/refresh-on-foreground");
  const { invalidateLedgerData } = require("../apollo/invalidate-ledger");
  const minRows = (during: string[][]) =>
    Math.min(...during.map((rows) => rows.length));

  it("never renders fewer than 40 rows on a return to the app, and ends fresh", async () => {
    const list = await mountList();
    // Edited elsewhere while the app was away: row 26 is past page one.
    list.state.entries[25] = { ...list.state.entries[25], narration: "edited" };
    const { during, last } = await whileRefreshing(list, () =>
      refreshOnForeground(list.client, () => undefined),
    );
    expect(during.length > 2).toBe(true);
    expect(minRows(during)).toBe(40);
    expect(last).toEqual(
      list.state.entries.slice(0, 40).map((e) => e.narration),
    );
    expect(last[25]).toBe("edited");
  });

  it("never renders fewer than 40 rows after a save, and drops a deleted row", async () => {
    const list = await mountList();
    const gone = list.state.entries[30].narration;
    list.state.entries.splice(30, 1);
    const { during, last } = await whileRefreshing(list, () =>
      invalidateLedgerData(list.client, "entries"),
    );
    expect(minRows(during)).toBe(40);
    expect(last).toEqual(
      list.state.entries.slice(0, 40).map((e) => e.narration),
    );
    expect(last.includes(gone)).toBe(false);
  });

  it("shows the fresh first page, not the held rows, when the restore fails", async () => {
    const list = await mountList();
    list.state.entries[3] = { ...list.state.entries[3], narration: "edited" };
    list.state.offlineFrom = PAGE;
    const { last } = await whileRefreshing(list, () =>
      refreshOnForeground(list.client, () => undefined),
    );
    // Held while the restore was in flight, then let go: nothing stale stays.
    expect(last).toEqual(
      list.state.entries.slice(0, PAGE).map((e) => e.narration),
    );
  });

  it("a pull to refresh still returns to the first page", async () => {
    const list = await mountList();
    const { last } = await whileRefreshing(list, list.pull);
    expect(last.length).toBe(PAGE);
  });
});
