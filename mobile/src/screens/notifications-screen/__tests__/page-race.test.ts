/**
 * w23-routine/377: "Show older changes" merged a page into whatever Recent
 * changes held when it landed. A page still on its way when page one was read
 * again (a pull, a return to the app) was appended to the new first page, so
 * the list showed commits 1-30 and 61-90, and 31-60 were gone. A short last
 * page landing that way also recorded the end at the gapped row count, and the
 * button went away.
 *
 * Renders the real screen with just enough of React for its hooks, over a real
 * Apollo client and the real `loaded-depth` and `commit-pages`, and presses
 * its own Show older button and pull to refresh, as Merchant detail's
 * `page-race.test.ts` does (w23-routine/376).
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };
type Commit = {
  __typename: "CommitListItem";
  sha: string;
  shortSha: string;
  message: string;
  author: { __typename: "CommitAuthor"; name: string; date: string };
};

const PAGE = 30;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Hook slots in call order, effects after the render when their deps change,
// and a state update that renders again.
let slots: any[] = [];
let cursor = 0;
let effects: (() => void)[] = [];
let scheduleRender: () => void = () => undefined;
const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((dep, i) => dep === b[i]);
const react = {
  Fragment: "Fragment",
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
  useEffect: (fn: () => void, deps: unknown[]) => {
    const i = cursor++;
    const slot = slots[i];
    if (slot && sameDeps(slot.deps, deps)) return;
    effects.push(() => {
      slots[i] = { deps };
      fn();
    });
  },
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

function transpile(file: string): string {
  return ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
}

function loadLoadedDepth(): Record<string, unknown> {
  const exports: Record<string, unknown> = {};
  const modules: Record<string, unknown> = {
    react,
    "@apollo/client": require("@apollo/client"),
  };
  new Function(
    "exports",
    "require",
    transpile(
      path.join(__dirname, "..", "..", "..", "common", "loaded-depth.ts"),
    ),
  )(exports, (id: string) => modules[id]);
  return exports;
}

/**
 * A server that pages `commits` 50 ms after each request, or after the answer
 * for that page is let go (`hold`).
 */
function makeClient(commits: Commit[]) {
  const {
    ApolloClient,
    InMemoryCache,
    ApolloLink,
    Observable,
    gql,
  } = require("@apollo/client");
  const {
    APOLLO_DEFAULT_OPTIONS,
  } = require("../../../common/apollo/default-options");
  const held = new Map<number, Promise<void>>();
  /** Answers on their way: asked for and not held, or let go, not yet given. */
  let answering = 0;
  /** Pages whose requests fail, as offline. */
  const failing = new Set<number>();
  const link = new ApolloLink(
    (operation: { variables: { page: number; limit: number } }) =>
      new Observable(
        (observer: {
          next: (v: unknown) => void;
          complete: () => void;
          error: (e: unknown) => void;
        }) => {
          const { page, limit } = operation.variables;
          const data = {
            listCommits: commits.slice((page - 1) * limit, page * limit),
          };
          const offline = failing.has(page);
          void (held.get(page) ?? Promise.resolve()).then(() => {
            answering += 1;
            setTimeout(() => {
              answering -= 1;
              if (offline) {
                observer.error(new Error("offline"));
                return;
              }
              observer.next({ data });
              observer.complete();
            }, 50);
          });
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
        "..",
        "..",
        "common",
        "graphql",
        "queries",
        "listCommits.graphql",
      ),
      "utf8",
    ),
  );
  /** Answers for `page` wait until the returned function is called. */
  const hold = (page: number) => {
    let release = () => undefined as void;
    held.set(page, new Promise<void>((done) => (release = done)));
    return () => {
      held.delete(page);
      release();
    };
  };
  return { client, query, hold, failing, answering: () => answering };
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

async function mountNotifications(count: number) {
  slots = [];
  effects = [];
  const commits: Commit[] = Array.from({ length: count }, (_, i) => {
    const sha = `c${String(i + 1).padStart(3, "0")}`;
    return {
      __typename: "CommitListItem",
      sha,
      shortSha: sha,
      message: `commit ${count - i}`,
      author: {
        __typename: "CommitAuthor",
        name: "QA",
        date: "2026-12-12T12:00:00Z",
      },
    };
  });
  const { client, query, hold, failing, answering } = makeClient(commits);
  /**
   * Waits until the server has given every answer it was not told to hold and
   * the screen has taken them in: no answer on its way for three polls in a
   * row, since Apollo hands a cache update to its watchers on a timer and a
   * render can ask for the next page. Fixed waits failed on a loaded CI runner,
   * whose stalls outlast any window (Release (mobile) run 49035611244).
   */
  const settle = async () => {
    const deadline = Date.now() + 5000;
    let quiet = 0;
    while (quiet < 3 && Date.now() < deadline) {
      await wait(20);
      quiet = answering() === 0 ? quiet + 1 : 0;
    }
  };
  let watch: any = null;
  // What the hook last delivered: useQuery hands a render the last result
  // its query emitted, not one read at render time.
  let latest: object | null = null;
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Stack: { Screen: "StackScreen" },
      router: { push: () => undefined },
    },
    "@apollo/client": {
      NetworkStatus: require("@apollo/client").NetworkStatus,
      useReactiveVar: () => "ledger-1",
    },
    "@/common/loaded-depth": loadLoadedDepth(),
    "@/common/apollo/stale-data": require("../../../common/apollo/stale-data"),
    "@/common/apollo/card-load-state": require("../../../common/apollo/card-load-state"),
    "@/common/bidi": { isolateLtr: (text: string) => text },
    "@/common/content-column": { contentColumn: {} },
    "@/common/theme": { fonts: stub, useTheme: () => ({ colorTheme: stub }) },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn(stub), useToast: stub },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ locale: "en", t: (key: string) => key }),
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({
        errors: [],
        loaded: true,
        loading: false,
        error: undefined,
        count: 0,
        refetch: async () => undefined,
      }),
    },
    "@/components/dashboard-scroll-view": {
      ThemedRefreshControl: "ThemedRefreshControl",
    },
    "./section-state": require("../section-state"),
    "./commit-pages": require("../commit-pages"),
    "./formatting": require("../formatting"),
    "@/generated-graphql/graphql": {
      useListCommitsQuery: (options: {
        variables: object;
        fetchPolicy?: string;
        notifyOnNetworkStatusChange?: boolean;
      }) => {
        if (!watch) {
          watch = client.watchQuery({
            query,
            variables: options.variables,
            fetchPolicy: options.fetchPolicy,
            notifyOnNetworkStatusChange: options.notifyOnNetworkStatusChange,
          });
          watch.subscribe({
            next: (result: object) => {
              latest = result;
              scheduleRender();
            },
            error: scheduleRender,
          });
        }
        return {
          ...(latest ?? watch.getCurrentResult()),
          refetch: () => watch.refetch(),
          fetchMore: (more: object) => watch.fetchMore(more),
        };
      },
    },
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    `${transpile(path.join(__dirname, "..", "notifications-screen.tsx"))}\nexports.NotificationsScreenImpl = NotificationsScreenImpl;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );

  let tree: unknown = null;
  const render = () => {
    cursor = 0;
    tree = exports.NotificationsScreenImpl();
    const run = effects;
    effects = [];
    run.forEach((effect) => effect());
  };
  let queued = false;
  scheduleRender = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      render();
    });
  };
  render();
  await settle();
  /** The commits Recent changes lists, in order. */
  const shown = () => {
    const shas = new Set(commits.map((commit) => commit.sha));
    return findAll(tree, "View")
      .map((node) => node.props.key)
      .filter((key) => shas.has(key));
  };
  const olderButton = () =>
    findAll(tree, "TouchableOpacity").find(
      (node) => node.props.testID === "notifications-show-older",
    );
  /** A tap on Show older, which a disabled button ignores. */
  const showOlder = async () => {
    const button = olderButton();
    if (button && !button.props.disabled) button.props.onPress();
    await settle();
  };
  expect(shown().length).toBe(PAGE);
  // The reader reaches page two.
  await showOlder();
  expect(shown().length).toBe(2 * PAGE);
  return {
    client,
    hold,
    failing,
    settle,
    shown,
    showOlder,
    hasShowOlder: () => olderButton() !== undefined,
    all: commits.map((commit) => commit.sha),
    /** A commit made elsewhere: the newest, so every page moves by one. */
    commitElsewhere: (sha: string) =>
      commits.unshift({ ...commits[0], sha, shortSha: sha }),
    pull: () =>
      findAll(tree, "ScrollView")[0].props.refreshControl.props.onRefresh(),
  };
}

describe("Show older when page one is read again while a page loads", () => {
  const {
    refreshOnForeground,
  } = require("../../../common/apollo/refresh-on-foreground");
  type Screen = Awaited<ReturnType<typeof mountNotifications>>;
  const refreshes: [string, (screen: Screen) => Promise<unknown>][] = [
    ["a pull", (screen) => screen.pull()],
    [
      "a return to the app",
      (screen) => refreshOnForeground(screen.client, () => undefined),
    ],
  ];

  /** Page three is asked for and held; it is let go by the returned call. */
  async function pageThreeOnItsWay(screen: Screen) {
    const release = screen.hold(3);
    await screen.showOlder();
    expect(screen.shown().length).toBe(2 * PAGE);
    return release;
  }

  for (const [name, refresh] of refreshes) {
    it(`lists commits without a gap when page three lands after ${name}`, async () => {
      const screen = await mountNotifications(95);
      const release = await pageThreeOnItsWay(screen);
      await refresh(screen);
      await screen.settle();
      expect(screen.shown()).toEqual(screen.all.slice(0, PAGE));
      release();
      await screen.settle();
      // Asked after the 60 rows page one replaced: dropped, not appended to
      // the first page after a gap.
      expect(screen.shown()).toEqual(screen.all.slice(0, PAGE));
      // Show older walks on from the rows shown, a page at a time.
      await screen.showOlder();
      expect(screen.shown()).toEqual(screen.all.slice(0, 2 * PAGE));
      await screen.showOlder();
      expect(screen.shown()).toEqual(screen.all.slice(0, 3 * PAGE));
      await screen.showOlder();
      expect(screen.shown()).toEqual(screen.all);
      expect(screen.hasShowOlder()).toBe(false);
    });

    it(`keeps Show older when a short last page lands after ${name}`, async () => {
      // Pages of 30, 30 and 5: page three is the end of the history.
      const screen = await mountNotifications(65);
      const release = await pageThreeOnItsWay(screen);
      await refresh(screen);
      await screen.settle();
      release();
      await screen.settle();
      // The dropped page records no end: the button stays.
      expect(screen.shown()).toEqual(screen.all.slice(0, PAGE));
      expect(screen.hasShowOlder()).toBe(true);
      await screen.showOlder();
      await screen.showOlder();
      expect(screen.shown()).toEqual(screen.all);
      expect(screen.hasShowOlder()).toBe(false);
    });

    it(`drops page two read before a new commit when it lands after ${name}`, async () => {
      const screen = await mountNotifications(95);
      // Back to the first page, then page two is asked for and held.
      await screen.pull();
      await screen.settle();
      const release = screen.hold(2);
      await screen.showOlder();
      expect(screen.shown().length).toBe(PAGE);
      // A commit lands elsewhere and page one is read again: it now ends a
      // row earlier, so page two as it was read would skip that row. The
      // list is 30 rows long either way; only the re-read tells it apart.
      screen.commitElsewhere("c000");
      const all = ["c000", ...screen.all];
      await refresh(screen);
      await screen.settle();
      release();
      await screen.settle();
      expect(screen.shown()).toEqual(all.slice(0, PAGE));
      await screen.showOlder();
      expect(screen.shown()).toEqual(all.slice(0, 2 * PAGE));
    });
  }
});

describe("Show older with nothing else loading", () => {
  it("ends the history at a short last page", async () => {
    const screen = await mountNotifications(65);
    await screen.showOlder();
    expect(screen.shown()).toEqual(screen.all);
    expect(screen.hasShowOlder()).toBe(false);
  });

  it("lets Show older try again after a page fails to load", async () => {
    const screen = await mountNotifications(95);
    screen.failing.add(3);
    await screen.showOlder();
    // The rows shown stay, and the button is not left busy.
    expect(screen.shown()).toEqual(screen.all.slice(0, 2 * PAGE));
    screen.failing.delete(3);
    await screen.showOlder();
    expect(screen.shown()).toEqual(screen.all.slice(0, 3 * PAGE));
  });
});
