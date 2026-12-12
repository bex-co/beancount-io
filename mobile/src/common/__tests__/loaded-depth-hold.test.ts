/**
 * w23-routine/375: a refresh that re-runs a paged list's first page (the
 * return to the app, a tab's return, a save) brought the reader's rows back
 * (w21/526) but rendered the first page alone for one round trip. The content
 * fell below the reader's offset, iOS clamped it, and the restored rows landed
 * under it: the list jumped up about a page.
 *
 * w23-routine/376: a page still on its way when page one was re-run was
 * merged into the new list. After a pull, Transactions skipped 20 rows and
 * listed 20 others twice; after a return to the app, a second request for
 * the same page shared the first and both appended it.
 *
 * These tests run the real `useLoadedDepth` and `usePageGate` over a real
 * Apollo client, with the app's default options and its own
 * `refreshOnForeground` and `invalidateLedgerData`. The list pages as the
 * screens do and records the rows it renders each time.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import { mergeJournalPage } from "../../screens/transactions-screen/utils/merge-journal-page";

const PAGE = 20;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Entry = { entry_hash: string; narration: string };
type Journal = { getLedgerJournal: { total: number; data: Entry[] } };
type Result = { data?: Journal; networkStatus: number; loading: boolean };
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
type Gate = {
  start: (offset: number) => {
    fits: (held: unknown[] | null | undefined) => boolean;
    end: () => void;
  } | null;
};
type Hooks = {
  useLoadedDepth: Hook;
  usePageGate: (listKey: string, networkStatus: number) => Gate;
};

function loadHooks(): Hooks {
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
  return exports as Hooks;
}

const entries = (count: number): Entry[] =>
  Array.from({ length: count }, (_, i) => ({
    entry_hash: `h${String(i + 1).padStart(2, "0")}`,
    narration: `item ${String(count - i).padStart(2, "0")}`,
  }));

/**
 * A server that pages `state.entries` 50 ms after each request, or after the
 * answer for that offset is let go (`hold`).
 */
function makeClient(count: number) {
  const {
    ApolloClient,
    InMemoryCache,
    ApolloLink,
    Observable,
    gql,
  } = require("@apollo/client");
  const { APOLLO_DEFAULT_OPTIONS } = require("../apollo/default-options");
  const state = {
    entries: entries(count),
    offlineFrom: Infinity,
    requests: 0,
    held: new Map<number, Promise<void>>(),
  };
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
          const answer = () => {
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
          };
          void (state.held.get(offset) ?? Promise.resolve()).then(() =>
            setTimeout(answer, 50),
          );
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
 * with `fetchMore` as its `loadMore` does, and keeps its depth through
 * `useLoadedDepth`. `renders` holds the narrations the list showed on each
 * render.
 */
async function mountList(count = 45) {
  slots = [];
  effects = [];
  // Called as the screen would, outside React: the fake runs its slots.
  const hooks = loadHooks();
  const { client, query, state } = makeClient(count);
  const watch: Watch = client.watchQuery({
    query,
    variables: { ledgerId: "L", query: { offset: 0, limit: PAGE } },
    notifyOnNetworkStatusChange: true,
  });
  const renders: string[][] = [];
  let forget = () => undefined as void;
  /** The list's `onEndReached`, as of the last render. */
  let endReached: () => Promise<unknown> = async () => undefined;

  const render = () => {
    cursor = 0;
    const result = watch.getCurrentResult();
    const loaded = result.data?.getLedgerJournal.data ?? [];
    const total = result.data?.getLedgerJournal.total ?? 0;
    const pages = hooks.usePageGate("L", result.networkStatus);
    // The screens' loadMore, closing over this render's values.
    const loadMore = async (limit = PAGE) => {
      if (loaded.length >= total || result.loading) return;
      const page = pages.start(loaded.length);
      if (!page) return;
      await watch
        .fetchMore({
          variables: {
            ledgerId: "L",
            query: { offset: loaded.length, limit },
          },
          updateQuery: (
            prev: Journal | null,
            { fetchMoreResult }: { fetchMoreResult: Journal },
          ) => {
            if (!page.fits(prev?.getLedgerJournal?.data)) return prev;
            const { data } = mergeJournalPage(
              prev!.getLedgerJournal.data,
              fetchMoreResult.getLedgerJournal.data,
              {
                loaded: prev!.getLedgerJournal.total,
                page: fetchMoreResult.getLedgerJournal.total,
              },
            );
            return {
              getLedgerJournal: {
                ...prev!.getLedgerJournal,
                total: fetchMoreResult.getLedgerJournal.total,
                data,
              },
            };
          },
        })
        .catch(() => undefined)
        .finally(page.end);
    };
    const shown = hooks.useLoadedDepth(
      {
        listKey: "L",
        rows: loaded,
        total,
        networkStatus: result.networkStatus,
      },
      (limit) => loadMore(limit),
    );
    forget = shown.forget;
    endReached = () => loadMore();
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
  await endReached();
  await wait(50);
  expect(renders[renders.length - 1].length).toBe(40);
  return {
    client,
    state,
    renders,
    /** The rows the query holds. */
    held: () =>
      (watch.getCurrentResult().data?.getLedgerJournal.data ?? []).map(
        (row) => row.narration,
      ),
    endReached: () => endReached(),
    /** Answers for `offset` wait until the returned function is called. */
    hold: (offset: number) => {
      let release = () => undefined as void;
      state.held.set(offset, new Promise<void>((done) => (release = done)));
      return () => {
        state.held.delete(offset);
        release();
      };
    },
    pull: async () => {
      forget();
      await watch.refetch().catch(() => undefined);
      await wait(50);
    },
  };
}

/** Scrolls on, a page at a time, until the list asks for nothing more. */
async function pageToEnd(list: Awaited<ReturnType<typeof mountList>>) {
  for (let i = 0; i < 12; i += 1) {
    await list.endReached();
    await wait(80);
  }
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

describe("a refresh while page three of 72 rows is still on its way", () => {
  const { refreshOnForeground } = require("../apollo/refresh-on-foreground");
  const { invalidateLedgerData } = require("../apollo/invalidate-ledger");
  type List = Awaited<ReturnType<typeof mountList>>;
  // A pull is made from the top of the list; the other refreshes find the
  // list where the reader left it, at its end.
  const refreshes: [string, (list: List) => Promise<unknown>, boolean][] = [
    ["a pull", (list) => list.pull(), false],
    [
      "a return to the app",
      (list) => refreshOnForeground(list.client, () => undefined),
      true,
    ],
    ["a save", (list) => invalidateLedgerData(list.client, "entries"), true],
  ];

  /** Page three is asked for and held; it is let go by the returned call. */
  async function pageThreeOnItsWay(list: List) {
    const release = list.hold(2 * PAGE);
    void list.endReached();
    await wait(100);
    expect(list.held().length).toBe(2 * PAGE);
    return release;
  }

  for (const [name, refresh, atEnd] of refreshes) {
    it(`lists every row once, in order, when page three lands after ${name}`, async () => {
      const list = await mountList(72);
      const all = list.state.entries.map((e) => e.narration);
      const release = await pageThreeOnItsWay(list);
      const from = list.renders.length;
      await refresh(list);
      await wait(300);
      if (atEnd) {
        // The list still sits at its end and asks for the next page again,
        // which shares the request still on its way.
        void list.endReached();
        await wait(100);
      }
      release();
      await wait(300);
      await pageToEnd(list);
      expect(list.held()).toEqual(all);
      expect(list.renders[list.renders.length - 1]).toEqual(all);
      if (atEnd) {
        // The reader's rows stay on screen through the refresh (375).
        const during = list.renders.slice(from);
        expect(Math.min(...during.map((rows) => rows.length)) >= 40).toBe(true);
      }
    });

    it(`lists every row once, in order, when page three lands during ${name}`, async () => {
      const list = await mountList(72);
      const all = list.state.entries.map((e) => e.narration);
      const releasePageThree = await pageThreeOnItsWay(list);
      const releasePageOne = list.hold(0);
      const refreshed = refresh(list);
      await wait(100);
      releasePageThree();
      await wait(150);
      releasePageOne();
      await refreshed;
      await wait(300);
      await pageToEnd(list);
      expect(list.held()).toEqual(all);
      expect(list.renders[list.renders.length - 1]).toEqual(all);
    });
  }

  it("leaves a pull at the first page when page three lands after it", async () => {
    const list = await mountList(72);
    const all = list.state.entries.map((e) => e.narration);
    const release = await pageThreeOnItsWay(list);
    await list.pull();
    await wait(100);
    release();
    await wait(300);
    // Asked after the 40 rows the pull replaced: dropped, not appended to
    // the first page with a gap before it.
    expect(list.held()).toEqual(all.slice(0, PAGE));
    expect(list.renders[list.renders.length - 1]).toEqual(all.slice(0, PAGE));
  });
});
