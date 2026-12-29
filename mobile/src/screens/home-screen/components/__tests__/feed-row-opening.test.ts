import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { makeVar } from "@apollo/client";
import * as feedLogic from "../feed-logic";
import { FeedSource } from "../../../../generated-graphql/types";

/**
 * w23-routine/525: a ledger row's page opens once its ledger has been checked. A
 * second tap meanwhile opened it twice, and it opened wherever the user was by
 * then, over a form that moved to the row's ledger. Runs the real card, with the
 * real `openAppLinkTarget` and overlay list, and the checks held open.
 */
type Session = { userId: string; serverUrl: string; accessToken: string };
type Node = { type: any; props: Record<string, any>; children: any[] };
type Answer = "readable" | "refused" | "dropped";

const SERVER = "https://books.example/";
const alice: Session = {
  userId: "alice",
  serverUrl: SERVER,
  accessToken: "first",
};
const ANSWERS: Answer[] = ["readable", "refused", "dropped"];
const ROOT = path.join(__dirname, "../../../..");
const item = (id: string, link: string, source = FeedSource.LedgerRss) => ({
  id,
  link,
  source,
  title: `Row ${id}`,
  publishedAt: "2026-12-12T00:00:00Z",
});
const BOB = "/ledger/bob/books/commit/b1";
const CAROL = "/ledger/carol/books/commit/c1";
const FEED = [
  item("bob", BOB),
  item("carol", CAROL),
  item("home", "/ledger/alice/books"),
  item("post", "https://books.example/blog", FeedSource.Blog),
  item("news", "/changelog"),
];

const compiled = new Map<string, string>();
function load(file: string, modules: Record<string, unknown>) {
  const source =
    compiled.get(file) ??
    ts.transpileModule(fs.readFileSync(path.join(ROOT, file), "utf8"), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    }).outputText;
  compiled.set(file, source);
  const exports: Record<string, any> = {};
  vm.runInNewContext(source, {
    exports,
    React: modules.react,
    setTimeout: modules.setTimeout,
    clearTimeout: modules.clearTimeout,
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
      return modules[id];
    },
  });
  return exports;
}

const nodes = (node: any): Node[] =>
  node && typeof node === "object"
    ? [node, ...(node.children ?? []).flatMap(nodes)]
    : [];
const text = (node: any): string =>
  typeof node === "string" ? node : (node?.children ?? []).map(text).join("");
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Home's card, mounted, and everything that can happen around it. */
function openHome() {
  const state = {
    session: alice as Session | null,
    focused: true,
    pushed: [] as string[],
    browsed: [] as string[],
    toasts: [] as string[],
    /** What the browser does with a link handed to it. */
    browser: () => undefined as void,
    /** Times "Discard your changes?" was asked. */
    asked: 0,
  };
  const ledgerVar = makeVar("alice/books");

  // React: the hooks of each mounted component, by its key.
  const mounted = new Map<string, { slots: any[]; cleanups: any[] }>();
  let slots: any[] = [];
  let cleanups: any[] = [];
  let cursor = 0;
  let effects: (() => void)[] = [];
  const react = {
    useRef: (initial: unknown) => (slots[cursor++] ??= { current: initial }),
    useState: (initial: unknown) => {
      const slot = (slots[cursor++] ??= { value: initial });
      return [slot.value, (next: unknown) => void (slot.value = next)];
    },
    useEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const [at, before, own] = [cursor++, slots[cursor - 1], cleanups];
      if (before && deps.every((dep, i) => Object.is(dep, before[i]))) return;
      slots[at] = deps;
      effects.push(() => {
        own[at]?.();
        own[at] = effect();
      });
    },
    createElement: (type: any, props: any, ...children: any[]): Node => ({
      type,
      props: props ?? {},
      children: children.flat(),
    }),
  };
  const run = (key: string, component: () => Node): Node => {
    const own = mounted.get(key) ?? { slots: [], cleanups: [] };
    mounted.set(key, own);
    ({ slots, cleanups } = own);
    cursor = 0;
    const drawn = component();
    for (const effect of effects.splice(0)) effect();
    return drawn;
  };

  // The clock of the spinner's delay.
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];

  const blurs = new Set<() => void>();
  const appStates = new Set<(state: string) => void>();
  const checks: { ledger: string; answer: (how: Answer) => Promise<void> }[] =
    [];
  const client = {
    query: ({ variables }: { variables: { ledgerId: string } }) =>
      new Promise((resolve, reject) => {
        const { ledgerId } = variables;
        checks.push({
          ledger: ledgerId,
          answer: async (how) => {
            if (how === "readable") {
              resolve({ data: { getLedger: { id: ledgerId } } });
            } else {
              reject(
                Object.assign(new Error(how), {
                  networkError: how === "dropped" ? new Error("lost") : null,
                }),
              );
            }
            await settle();
          },
        });
      }),
  };
  const navigation = {
    isFocused: () => state.focused,
    addListener: (event: string, listener: () => void) => {
      expect(event).toBe("blur");
      blurs.add(listener);
      return () => void blurs.delete(listener);
    },
  };

  const modules: Record<string, unknown> = {
    react,
    setTimeout: (run: () => void, ms: number) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer: unknown) => {
      timers = timers.filter((other) => other !== timer);
    },
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Pressable: "Pressable",
      Text: "Text",
      View: "View",
      ActivityIndicator: "ActivityIndicator",
      useWindowDimensions: () => ({ fontScale: 1 }),
      InteractionManager: { runAfterInteractions: (fn: () => void) => fn() },
      Platform: { OS: "ios" },
      Linking: {
        openURL: async (url: string) => {
          state.browsed.push(url);
          state.browser();
        },
      },
      AppState: {
        addEventListener: (_: "change", listener: (s: string) => void) => {
          appStates.add(listener);
          return { remove: () => void appStates.delete(listener) };
        },
      },
    },
    "@apollo/client": { useApolloClient: () => client },
    "expo-router": {
      useNavigation: () => navigation,
      router: {
        push: (href: { params: { sha: string } }) =>
          state.pushed.push(href.params.sha),
      },
    },
    "expo-web-browser": { dismissBrowser: () => undefined },
    "@/common/site-url": { withAppMarker: (url: string) => url },
    "@/common/vars": { sessionVar: () => state.session, ledgerVar },
    "@/common/vars/server-url": { getServerUrl: () => SERVER },
    "@/common/unsaved-edits-guard": {
      confirmDiscardUnsavedEdits: async () => {
        state.asked += 1;
        return true;
      },
      hasUnsavedEdits: () => false,
    },
    "@/screens/transactions-screen/filters/var": {
      setTransactionFiltersForLedger: () => undefined,
    },
    "./oauth-callback-url": {},
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/common/theme": {
      fontSizes: {},
      fontWeights: {},
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: (styles: (theme: unknown) => unknown) => styles({}),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/hooks/use-toast": {
      useToast: () => ({
        showToast: ({ message }: { message: string }) =>
          state.toasts.push(message),
      }),
    },
    "@/common/hooks/use-current-user": { useCurrentUser: () => ({}) },
    "@/common/number-locale": { partSeparator: () => " · " },
    "./home-skeletons": { FeedSkeleton: "FeedSkeleton" },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/components/dashboard-card": { DashboardCard: "DashboardCard" },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/generated-graphql/graphql": {
      GetLedgerDocument: "GetLedger",
      useGetFeedQuery: () => ({
        data: { getFeed: { items: FEED } },
        loading: false,
        refetch: () => undefined,
      }),
    },
    "@/generated-graphql/types": { FeedSource },
    "@/common/apollo/card-load-state": { selectCardLoadState: () => "ready" },
    "./feed-logic": feedLogic,
  };
  const overlays = load("common/hooks/use-close-on-link.ts", modules);
  modules["@/common/hooks/use-close-on-link"] = overlays;
  modules["@/common/hooks/use-debounced-value"] = load(
    "common/hooks/use-debounced-value.ts",
    modules,
  );
  modules["./open-in-browser"] = load(
    "common/app-links/open-in-browser.ts",
    modules,
  );
  const opener = load("common/app-links/open-app-link.ts", modules);
  modules["@/common/app-links/open-app-link"] = opener;
  modules["@/common/hooks/use-pending-tap"] = load(
    "common/hooks/use-pending-tap.ts",
    modules,
  );
  modules["../hooks/use-open-feed-row"] = load(
    "screens/home-screen/hooks/use-open-feed-row.ts",
    modules,
  );
  const { FeedCard } = load(
    "screens/home-screen/components/feed-card.tsx",
    modules,
  );

  /** Draw the card and one of its rows, twice, for what an effect has set. */
  const row = (id: string): Node => {
    let drawn!: Node;
    for (const _ of [1, 2]) {
      const rows = nodes(run("card", () => FeedCard({}))).filter(
        ({ type }) => typeof type === "function",
      );
      for (const { type, props } of rows) {
        const button = run(props.key, () => type(props));
        if (props.key === id) drawn = button;
      }
    }
    return drawn;
  };
  row("bob");

  return {
    state,
    checks,
    opener,
    client,
    ledger: () => ledgerVar(),
    switchLedger: (id: string) => ledgerVar(id),
    tap: async (id: string) => {
      row(id).props.onPress();
      await settle();
    },
    row,
    busy: () =>
      FEED.filter(({ id }) => row(id).props.accessibilityState.busy).map(
        ({ id }) => id,
      ),
    /** The rows showing a spinner. */
    spinning: () =>
      FEED.filter(({ id }) =>
        nodes(row(id)).some(({ type }) => type === "ActivityIndicator"),
      ).map(({ id }) => id),
    wait: (ms: number) => {
      row("bob");
      now += ms;
      const due = timers.filter(({ at }) => at <= now);
      timers = timers.filter(({ at }) => at > now);
      for (const timer of due) timer.run();
    },
    leaveHome: () => {
      state.focused = false;
      for (const blur of [...blurs]) blur();
    },
    appState: (next: string) => {
      for (const listener of [...appStates]) listener(next);
    },
    /** An overlay over Home, such as the drawer; returns what closes it. */
    openOverlay: () => {
      const draw = (visible: boolean) =>
        void run("overlay", () => {
          overlays.useCloseOnLink(visible, () => undefined);
          return { type: "Modal", props: {}, children: [] };
        });
      draw(false);
      draw(true);
      return () => draw(false);
    },
    followLink: () => overlays.closeOpenOverlays(),
    unmount: () => {
      for (const own of mounted.values()) {
        for (const cleanup of own.cleanups) cleanup?.();
      }
    },
    listening: () => blurs.size + appStates.size,
  };
}
type Home = ReturnType<typeof openHome>;

const nothing = { pushed: [], browsed: [], toasts: [] };
const outcome = ({ state: { pushed, browsed, toasts } }: Home) => ({
  pushed,
  browsed,
  toasts,
});

describe("tapping a ledger row", () => {
  it("opens its page once however often it is tapped during the check", async () => {
    const home = openHome();
    await home.tap("bob");
    await home.tap("bob");
    await home.tap("bob");
    expect(home.checks.length).toBe(1);
    await home.checks[0].answer("readable");
    expect(outcome(home)).toEqual({ ...nothing, pushed: ["b1"] });
    expect(home.ledger()).toBe("bob/books");
  });

  // w21/851: disabled, it was announced as "dimmed".
  it("does nothing where the row links to nothing, which is not a button", () => {
    const { props } = openHome().row("news");
    expect([props.onPress, props.accessibilityRole, props.disabled]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("ignores a tap that lands while the page slides in", async () => {
    const home = openHome();
    await home.tap("bob");
    await home.checks[0].answer("readable");
    home.leaveHome();
    await home.tap("bob");
    await home.tap("carol");
    expect(home.checks.length).toBe(1);
  });

  it("opens again once the user is back", async () => {
    const home = openHome();
    await home.tap("bob");
    await home.checks[0].answer("readable");
    home.leaveHome();
    home.state.focused = true;
    await home.tap("bob");
    await home.checks[1].answer("readable");
    expect(home.state.pushed).toEqual(["b1", "b1"]);
  });

  for (const how of ANSWERS) {
    it(`gives way to another row tapped during its check (${how})`, async () => {
      const home = openHome();
      await home.tap("bob");
      const watching = home.listening();
      await home.tap("carol");
      expect(home.listening()).toBe(watching);
      expect(home.busy()).toEqual(["carol"]);
      await home.checks[0].answer(how);
      expect(outcome(home)).toEqual(nothing);
      expect(home.busy()).toEqual(["carol"]);
      await home.checks[1].answer("readable");
      expect(outcome(home)).toEqual({ ...nothing, pushed: ["c1"] });
      expect(home.ledger()).toBe("carol/books");
    });
  }

  it("selects the ledger of a row that names no page", async () => {
    const home = openHome();
    home.switchLedger("bob/books");
    await home.tap("home");
    await home.checks[0].answer("readable");
    expect(outcome(home)).toEqual(nothing);
    expect(home.ledger()).toBe("alice/books");
    expect(home.busy()).toEqual([]);
  });

  it("hands a ledger the server refuses to the browser, once", async () => {
    const home = openHome();
    await home.tap("bob");
    await home.tap("bob");
    await home.checks[0].answer("refused");
    expect(outcome(home)).toEqual({
      ...nothing,
      browsed: [`https://books.example${BOB}`],
    });
    expect(home.ledger()).toBe("alice/books");
    expect(home.busy()).toEqual([]);
  });

  it("says so when the browser does not open, unless the user has left", async () => {
    for (const [leaves, toasts] of [
      [false, ["discoveryActionError"]],
      [true, []],
    ] as const) {
      const home = openHome();
      home.state.browser = () => {
        if (leaves) home.leaveHome();
        throw new Error("no browser");
      };
      await home.tap("bob");
      await home.checks[0].answer("refused");
      expect(home.state.toasts).toEqual([...toasts]);
    }
  });

  it("says so when the check gets no answer, and opens at the next tap", async () => {
    const home = openHome();
    await home.tap("bob");
    await home.checks[0].answer("dropped");
    expect(outcome(home)).toEqual({
      ...nothing,
      toasts: ["discoveryActionError"],
    });
    expect(home.busy()).toEqual([]);
    await home.tap("bob");
    await home.checks[1].answer("readable");
    expect(home.state.pushed).toEqual(["b1"]);
  });
});

/** What the user can do during the check, and the ledger selected after it. */
const MOVES: [string, (home: Home) => unknown, string?][] = [
  ["another tab or a page over Home", (home) => home.leaveHome()],
  ["a page that has only just opened", (home) => (home.state.focused = false)],
  ["the drawer, a menu or a sheet", (home) => home.openOverlay()],
  ["the same, closed again", (home) => home.openOverlay()()],
  ["a link that is followed", (home) => home.followLink()],
  [
    "a ledger picked by hand",
    (home) => home.switchLedger("carol/books"),
    "carol/books",
  ],
  ["the app sent to the background", (home) => home.appState("background")],
  [
    "the same, and brought back",
    (home) => {
      for (const next of ["inactive", "background", "active"]) {
        home.appState(next);
      }
    },
  ],
  ["signing out", (home) => (home.state.session = null)],
  [
    "another user",
    (home) => (home.state.session = { ...alice, userId: "bob" }),
  ],
  [
    "another server",
    (home) =>
      (home.state.session = { ...alice, serverUrl: "https://other.example/" }),
  ],
  ["Home closed", (home) => home.unmount()],
];

describe("moving on during the check", () => {
  for (const [move, act, ledger = "alice/books"] of MOVES) {
    for (const how of ANSWERS) {
      it(`leaves the user alone: ${move} (${how})`, async () => {
        const home = openHome();
        await home.tap("bob");
        await act(home);
        await home.checks[0].answer(how);
        expect(outcome(home)).toEqual(nothing);
        expect(home.state.asked).toBe(0);
        expect(home.ledger()).toBe(ledger);
        expect(home.listening()).toBe(0);
      });
    }
  }

  it("stays off once the user is back on Home, and the row can be tapped again", async () => {
    const home = openHome();
    await home.tap("bob");
    home.leaveHome();
    home.state.focused = true;
    expect(home.busy()).toEqual([]);
    await home.tap("bob");
    await home.checks[0].answer("readable");
    expect(outcome(home)).toEqual(nothing);
    await home.checks[1].answer("readable");
    expect(home.state.pushed).toEqual(["b1"]);
  });

  it("opens a post tapped meanwhile, and only that", async () => {
    const home = openHome();
    await home.tap("bob");
    await home.tap("post");
    await home.checks[0].answer("readable");
    expect(outcome(home)).toEqual({
      ...nothing,
      browsed: ["https://books.example/blog"],
    });
    expect(home.ledger()).toBe("alice/books");
  });

  it("does not count Control Center or a token refresh", async () => {
    const home = openHome();
    await home.tap("bob");
    home.appState("inactive");
    home.appState("active");
    home.state.session = { ...alice, accessToken: "second" };
    await home.checks[0].answer("readable");
    expect(home.state.pushed).toEqual(["b1"]);
  });

  it("reads nothing when tapped signed out", async () => {
    const home = openHome();
    home.state.session = null;
    await home.tap("bob");
    expect(home.checks.length).toBe(0);
    expect(home.busy()).toEqual([]);
  });
});

describe("a row whose ledger is being checked", () => {
  it("is busy for a screen reader at once, and shows a spinner only on a slow check", async () => {
    const home = openHome();
    expect(home.busy()).toEqual([]);
    await home.tap("bob");
    expect(home.busy()).toEqual(["bob"]);
    home.wait(750);
    expect(home.spinning()).toEqual([]);
    home.wait(250);
    expect(home.spinning()).toEqual(["bob"]);
    await home.checks[0].answer("dropped");
    expect(home.spinning()).toEqual([]);
    expect(home.busy()).toEqual([]);
  });

  it("keeps every line, so that nothing moves", async () => {
    const home = openHome();
    const before = text(home.row("bob"));
    await home.tap("bob");
    home.wait(1000);
    const row = home.row("bob");
    expect(text(row)).toBe(before);
    const meta = nodes(row).filter(({ type }) => type === "View")[0];
    const [line, spinner] = meta.children;
    expect(line.props.style[1].opacity).toBe(0);
    expect(spinner.type).toBe("ActivityIndicator");
    expect(spinner.props.style.position).toBe("absolute");
  });
});

describe("a link from outside the app", () => {
  it("still goes to the browser when its check gets no answer", async () => {
    const home = openHome();
    const opening = home.opener.openAppLinkTarget({
      client: home.client,
      target: { ledgerFullName: "bob/books", href: "/" },
      sourceUrl: `https://books.example${BOB}`,
      isCurrentSession: () => true,
    });
    await home.checks[0].answer("dropped");
    expect((await opening).reason).toBe("unreadable");
    expect(home.state.browsed).toEqual([`https://books.example${BOB}`]);
  });
});
