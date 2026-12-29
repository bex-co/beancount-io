import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import type { Href } from "expo-router";
import * as guard from "../../unsaved-edits-guard";
import * as ledgerAccess from "../../ledger-access";
import * as routeLedger from "../../route-ledger";
import * as modalRoutes from "../modal-routes";
import { resolveAppLink } from "../resolve-app-link";
import * as rewrite from "../rewrite-system-path";

/**
 * w23-routine/456: a ledger link navigated a second time once its ledger check
 * had finished, whatever was showing by then, so a screen opened meanwhile was
 * swapped for the link's page. w23-routine/463: with nothing opened meanwhile,
 * that second navigation slid the link's page in twice. w23-routine/464: until
 * the check had finished, the page said its account wasn't available, or showed
 * the previous ledger. w23-routine/524: a form's link to a ledger that could not
 * be opened left the form open on the previous one. Runs the real
 * `useAppLinkHandler` and `openAppLinkTarget` over a small stack router, and the
 * real pages' guards.
 */
const ORIGIN = "https://beancount.io";
const BOOKS = `${ORIGIN}/ledger/alice/books`;
type Screen = rewrite.ShownRoute & { key: string };
let stack: Screen[];
let shown: rewrite.ShownRoute;
/** The page of every screen opened, in order: each one slides in. */
let slides: string[];
/** The ledger id the server answers with, when it is not the link's. */
let serverId: string | undefined;
let ledger: string;
/** The ledgers the user can read and not write. */
let readOnly: string[];
let filtered: string[];
let replaced: rewrite.ShownRoute[];
let checks: ((readable?: boolean, error?: Error) => void)[];
let session: { userId: string; serverUrl: string } | null;
let browsed: string[];
let vars: Record<string, unknown>;
let openingLedger: Record<string, any>;
let initialUrl: string | null;
let render: () => void;
let overlayUp: boolean;
let emit: (url: string) => void;
/** Waiting for the navigator to render a change dispatched to it. */
let rendered: (() => void)[];
let changing: boolean;
/** The app's own screens, or `examples` for a guest. */
let group: string;

const show = (next: Screen[]) => {
  stack = next;
  shown = stack[stack.length - 1];
  render();
};
const newScreen = (href: Href): Screen => {
  const page =
    typeof href === "string"
      ? { pathname: href, params: {} }
      : { pathname: href.pathname, params: { ...href.params } as never };
  slides.push(page.pathname);
  return { ...page, key: `${page.pathname}-${slides.length}` };
};
/**
 * Back to the screen on the link's route with the link's params, as Expo Router
 * does when the stack holds one; else a new screen over the first `keep`.
 */
const openPage = (href: Href, keep = stack.length) => {
  const pathname = typeof href === "string" ? href : href.pathname;
  const at = stack.findIndex((screen) => screen.pathname === pathname);
  if (at < 0) return show([...stack.slice(0, keep), newScreen(href)]);
  const params = typeof href === "string" ? {} : { ...href.params };
  show([...stack.slice(0, at), { ...stack[at], params: params as never }]);
};
/** The user's own navigation. */
const go = (href: Href) => openPage(href);

const compiled = new Map<string, string>();
function compile(file: string): string {
  const source =
    compiled.get(file) ??
    ts.transpileModule(
      fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React,
        },
      },
    ).outputText;
  compiled.set(file, source);
  return source;
}

/** Without a `fallback`, a module the file needs and is not given is an error. */
function load(
  file: string,
  modules: Record<string, unknown>,
  fallback?: unknown,
) {
  const exports: Record<string, any> = {};
  vm.runInNewContext(compile(file), {
    exports,
    React: modules.react,
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    require: (id: string) => {
      if (id in modules) return modules[id];
      if (fallback) return fallback;
      throw new Error(`Unexpected dependency ${id}`);
    },
  });
  return exports;
}

type Element = { type: any; props: Record<string, any>; children: any[] };

/** The screen whose page is being drawn. */
let drawing: Screen;

/**
 * The real pages a link opens, each in the real `LedgerGuard`, with their
 * bodies and the server stubbed. The function returned says what a screen's
 * page shows: "loading", "unavailable", the ledger it reads, or that ledger
 * "(covered)". A form is "form on" the ledger Done writes to, or the sentence
 * shown in its place.
 */
function loadPages(): (screen?: Screen) => string {
  const stub: any = new Proxy(function () {}, {
    // A stub counts as a number, for the sizes a screen computes as it loads.
    get: (_target, key) =>
      key === "__esModule" ? true : key === Symbol.toPrimitive ? () => 0 : stub,
    apply: () => stub,
  });
  // Each screen keeps the refs of its guard, as React does while it is open.
  const refs: Record<string, { current: unknown }> = {};
  const react = {
    Fragment: "Fragment",
    memo: (component: unknown) => component,
    createContext: () => ({ Provider: "Provider" }),
    useRef: (current: unknown) => (refs[drawing.key] ??= { current }),
    useEffect: () => undefined,
    createElement: (type: any, props: any, ...children: any[]): Element => ({
      type,
      props: children.length ? { ...props, children: children[0] } : props,
      children,
    }),
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@apollo/client": { useReactiveVar: (read: () => unknown) => read() },
    "@/common/vars": vars,
    "@/common/opening-ledger": openingLedger,
    "@/common/route-ledger": routeLedger,
    "../../common/route-ledger": routeLedger,
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/common/hooks/use-route-params": { useRouteParams: () => drawing.params },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/graphql-error-codes": { isLedgerGone: () => false },
    "@/generated-graphql/graphql": {
      useListLedgersQuery: () => ({}),
      useLedgerReadContextQuery: () => ({}),
      useGetLedgerQuery: (query: {
        variables: { ledgerId: string };
        skip: boolean;
      }) => {
        const id = query.variables.ledgerId;
        const permissions = { push: !readOnly.includes(id), admin: false };
        return query.skip ? {} : { data: { getLedger: { id, permissions } } };
      },
    },
    "@/common/ledger-access": ledgerAccess,
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/components/route-ledger-unavailable": {
      RouteLedgerUnavailable: "RouteLedgerUnavailable",
    },
    "./ledger-opening": { LedgerOpening: "LedgerOpening" },
  };
  const { LedgerGuard } = load(
    "../../components/ledger-guard/ledger-guard.tsx",
    modules,
    stub,
  );
  modules["@/components/ledger-guard"] = {
    LedgerGuard,
    LedgerOpening: "LedgerOpening",
    useLedgerGuard: () => ledger,
  };
  const at = (file: string) => load(`../../screens/${file}`, modules, stub);
  modules["@/common/hooks/use-ledger-access"] = load(
    "../hooks/use-ledger-access.ts",
    modules,
    stub,
  );
  modules["@/components/ledger-write-guard"] = load(
    "../../components/ledger-write-guard.tsx",
    modules,
    stub,
  );
  const route = (file: string) =>
    load(`../../../app/(app)/${file}`, modules, stub).default;
  modules["@/screens/account-detail-screen/select-account-detail-target"] = at(
    "account-detail-screen/select-account-detail-target.ts",
  );
  modules["@/screens/ledger-file-editor-screen"] = at(
    "ledger-file-editor-screen/index.tsx",
  );
  const pages: Record<string, () => Element> = {
    "/account-detail": at("account-detail-screen/account-detail-screen.tsx")
      .AccountDetailScreen,
    "/transaction-detail": at(
      "transaction-detail-screen/transaction-detail-screen.tsx",
    ).TransactionDetailScreen,
    "/commit-detail": at("commit-detail-screen/commit-detail-screen.tsx")
      .CommitDetailScreen,
    "/ledger-file-editor": route("ledger-file-editor.tsx"),
    "/budget": at("budget-screen/budget-screen.tsx").BudgetScreen,
    "/reports": at("reports-screen/reports-screen.tsx").ReportsScreen,
  };
  const forms: Record<string, () => Element> = {
    "/add-transaction": route("add-transaction.tsx"),
    "/open-account": route("open-account.tsx"),
  };
  const has = (node: any, what: string): boolean =>
    node === what ||
    (Array.isArray(node) && node.some((child) => has(child, what))) ||
    (!!node?.children && (node.type === what || has(node.children, what)));
  return (screen = stack[stack.length - 1]) => {
    drawing = screen;
    if (screen.pathname in forms) {
      const page = forms[screen.pathname]();
      const drawn = page.type(page.props);
      if (drawn === page.props.children) return `form on ${ledger}`;
      if (has(drawn, "LoadingTile")) return "loading";
      return ["formLedgerNotSelected", "ledgerReadOnly"].filter((sentence) =>
        has(drawn, sentence),
      )[0];
    }
    const page = pages[screen.pathname]();
    // `LedgerGuard`, then the component it renders for a signed-in user.
    const guard = page.type(page.props);
    const drawn: Element = guard.type(guard.props);
    if (drawn.type === "Fragment") return "loading";
    const [body, cover] = drawn.children;
    // A page bound to a ledger answers for itself; the others read what is
    // selected as soon as they are mounted.
    const bound = "ledger" in screen.params;
    if (bound && body.type(body.props).type === "RouteLedgerUnavailable") {
      return cover ? "loading" : "unavailable";
    }
    return cover ? `${ledger} (covered)` : ledger;
  };
}

function mount() {
  const slots: { current: any }[] = [];
  let cursor = 0;
  const client = {
    query: () =>
      new Promise((resolve, reject) =>
        checks.push((readable = true, error = new Error("FORBIDDEN")) =>
          readable
            ? resolve({ data: { getLedger: { id: serverId } } })
            : reject(error),
        ),
      ),
  };
  const sessionVar = () => session;
  vars = {
    sessionVar,
    ledgerVar: (next?: string) => (next ? (ledger = next) : ledger),
  };
  openingLedger = load("../opening-ledger.ts", {
    "@apollo/client": {
      makeVar: (value: unknown) => (next?: unknown) =>
        next === undefined ? value : (value = next),
      useReactiveVar: (read: () => unknown) => read(),
    },
    "@/common/vars": vars,
    "@/common/hooks/use-route-params": {
      useRouteParams: () => drawing.params,
    },
    "@/common/route-ledger": routeLedger,
  });
  const modules: Record<string, unknown> = {
    react: {
      useRef: (initial: unknown) => (
        (slots[cursor] ??= { current: initial }),
        slots[cursor++]
      ),
      useEffect: (effect: () => unknown, deps: unknown[]) => {
        const before = slots[cursor]?.current;
        slots[cursor++] = { current: deps };
        if (!before || deps.some((dep, i) => dep !== before[i])) effect();
      },
    },
    "expo-web-browser": {},
    "react-native": {
      Platform: { OS: "ios" },
      InteractionManager: { runAfterInteractions: (fn: () => void) => fn() },
      Linking: {
        getInitialURL: async () => null,
        openURL: async (url: string) => browsed.push(url),
      },
    },
    "expo-linking": {
      getLinkingURL: () => initialUrl,
      addEventListener: (_: string, listener: (e: { url: string }) => void) => {
        emit = (url) => listener({ url });
        return { remove() {} };
      },
    },
    "expo-router": {
      router: {
        replace: (href: Href) => {
          show([...stack.slice(0, -1), newScreen(href)]);
          replaced.push(shown);
        },
        // Takes the place of the screen showing when the stack has no such one.
        dismissTo: (href: Href) => openPage(href, stack.length - 1),
        setParams: (params: Record<string, string>) => {
          const top = stack[stack.length - 1];
          show([
            ...stack.slice(0, -1),
            { ...top, params: { ...top.params, ...params } },
          ]);
        },
      },
      useNavigationContainerRef: () => ({
        current: {
          getRootState: () => ({
            routes: [
              {
                key: group,
                name: group,
                state: {
                  key: "stack",
                  routes: stack.map((screen) => ({
                    ...screen,
                    name: screen.pathname.slice(1) || "(tabs)",
                  })),
                },
              },
            ],
          }),
          getCurrentRoute: () => stack[stack.length - 1],
          addListener: (_: "state", listener: () => void) => {
            rendered.push(listener);
            return () => {
              rendered = rendered.filter((other) => other !== listener);
            };
          },
          // Rendered later, as React does; until then a link's page is lost
          // (`openInRouter`).
          dispatch: (action: {
            target: string;
            payload: { routes: Screen[]; index: number };
          }) => {
            const { routes, index } = action.payload;
            expect([action.target, index]).toEqual([
              "stack",
              routes.length - 1,
            ]);
            changing = true;
            show(stack.filter(({ key }) => routes.some((r) => r.key === key)));
            setTimeout(() => {
              changing = false;
              for (const listener of rendered) listener();
            }, 0);
          },
        },
      }),
      usePathname: () => shown.pathname,
      useGlobalSearchParams: () => shown.params,
    },
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: (read: () => unknown) => read(),
    },
    "@/generated-graphql/graphql": {},
    "@/common/vars": vars,
    "@/common/opening-ledger": openingLedger,
    "@/common/vars/server-url": { getServerUrl: () => ORIGIN },
    "@/common/site-url": { withAppMarker: (url: string) => url },
    "@/common/guest/guest-state": {},
    "@/common/unsaved-edits-guard": guard,
    "@/common/hooks/use-close-on-link": {
      closeOpenOverlays: async () => void (overlayUp = false),
    },
    "@/screens/examples/example-routes": {},
    "@/screens/transactions-screen/filters/var": {
      setTransactionFiltersForLedger: (id: string) => filtered.push(id),
    },
    "./oauth-callback-url": { isOAuthCallbackUrl: () => false },
    "./guest-link-visit": {},
    "./pending-app-link": {
      routeIncomingAppLink: () => true,
      takePendingAppLink: () => null,
    },
    "./rewrite-system-path": rewrite,
    "./modal-routes": modalRoutes,
    "./server-link": {
      resolveServerLink: (url: string) => {
        const target = resolveAppLink(url);
        return target ? { kind: "open", target, url } : { kind: "ignore" };
      },
    },
  };
  modules["./open-in-browser"] = load("open-in-browser.ts", modules);
  modules["./open-app-link"] = load("open-app-link.ts", modules);
  const handler = load("use-app-link-handler.ts", modules);
  render = () => {
    cursor = 0;
    handler.useAppLinkHandler();
  };
  render();
}

/** A link reaching the running app; Expo Router opens it unless it is held. */
const receive = (url: string) => {
  const held = guard.hasUnsavedEdits();
  emit(url);
  if (held) return;
  const target = resolveAppLink(url);
  go(target ? target.href : (rewrite.screenLinkPath(url) as Href));
};
/**
 * The same through the real `+native-intent`, which Expo Router waits for. A
 * page that reaches the navigator while its screens are changing is lost.
 */
const { redirectSystemPath } = load("../../../app/+native-intent.tsx", {
  "@/common/app-links/rewrite-system-path": rewrite,
  "@/common/app-links/resolve-app-link": { HOSTED_APP_ORIGIN: ORIGIN },
  "@/common/app-links/modal-routes": modalRoutes,
  "@/common/app-links/open-in-browser": {},
  "@/common/app-links/server-link": {
    resolveServerLink: () => ({ kind: "open" }),
  },
  "@/common/vars/server-url": { getServerUrl: () => ORIGIN },
});
const openInRouter = async (url: string) => {
  emit(url);
  const target = await redirectSystemPath({ path: url, initial: false });
  if (target === null || changing) return;
  const screen = rewrite.screenLinkPath(url)?.split("?")[0];
  go(resolveAppLink(url)?.href ?? (screen as Href));
};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const finishCheck = async (readable = true) => {
  await settle();
  checks.shift()!(readable);
  await settle();
};

let asked: number;
let answer: boolean;
let unregister: () => void;
const edit = () => {
  unregister = guard.registerUnsavedEditsGuard(async () => {
    asked += 1;
    return answer;
  });
};

beforeEach(() => {
  shown = { pathname: "/", params: {} };
  stack = [{ ...shown, key: "home" }];
  slides = [];
  serverId = undefined;
  ledger = "alice/books";
  readOnly = [];
  filtered = [];
  replaced = [];
  overlayUp = false;
  rendered = [];
  changing = false;
  group = "(app)";
  checks = [];
  initialUrl = null;
  session = { userId: "u1", serverUrl: ORIGIN };
  browsed = [];
  asked = 0;
  answer = false;
  unregister = () => {};
  mount();
});
afterEach(() => unregister());

describe("a screen opened while a ledger link is still opening", () => {
  it("stays when it came from a link straight to a screen", async () => {
    receive(`${BOOKS}/income-statement`);
    receive("beancount:///budget");
    await finishCheck();
    expect(shown.pathname).toBe("/budget");
    expect(replaced).toEqual([]);
  });

  it("stays when the user tapped to it, and the link still picks its ledger and filters", async () => {
    receive(`${ORIGIN}/ledger/bob/taxes/journal?account=Assets:Cash`);
    go("/accounts");
    await finishCheck();
    expect(shown.pathname).toBe("/accounts");
    expect(replaced).toEqual([]);
    expect(ledger).toBe("bob/taxes");
    expect(filtered).toEqual(["bob/taxes"]);
  });

  it("stays when the user went back to where they were", async () => {
    receive(`${BOOKS}/account/Assets:Cash`);
    go("/");
    await finishCheck();
    expect(shown.pathname).toBe("/");
    expect(replaced).toEqual([]);
  });

  it("stays when it is the same screen for another account", async () => {
    receive(`${BOOKS}/account/Assets:Cash`);
    const bank = { account: "Assets:Bank", ledger: "alice/books" };
    go({ pathname: "/account-detail", params: bank });
    await finishCheck();
    expect(shown.params).toEqual(bank);
    expect(replaced).toEqual([]);
  });

  it("stays when it is back in the last moment before the link's navigation", async () => {
    receive(`${BOOKS}/income-statement`);
    await Promise.resolve();
    checks.shift()!();
    // Past the check, waiting for the navigator.
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    go("/");
    await settle();
    expect(shown.pathname).toBe("/");
  });
});

// w23-routine/559: a check on a dead connection ends after two minutes.
describe("a ledger link whose check got no answer", () => {
  const BOB = `${ORIGIN}/ledger/bob/taxes/budget`;
  const noAnswer = async () => {
    await settle();
    checks.shift()!(
      false,
      Object.assign(new Error(), { networkError: new Error("no answer") }),
    );
    await settle();
  };

  it("does not bring up the browser over what the user went on to", async () => {
    receive(BOB);
    go("/reports");
    const before = stack;
    await noAnswer();
    expect(browsed).toEqual([]);
    expect(stack).toBe(before);
    expect(ledger).toBe("alice/books");
  });

  it("still opens the browser for a user who waits on the link's page", async () => {
    receive(BOB);
    await noAnswer();
    expect(browsed).toEqual([BOB]);
  });
});

describe("a ledger link nobody has moved on from", () => {
  it("opens its page once, under the ledger it names", async () => {
    for (const owner of ["alice/books", "bob/taxes"]) {
      for (const [page, pathname] of [
        ["budget", "/budget"],
        ["account/Assets:Cash", "/account-detail"],
      ]) {
        show(stack.slice(0, 1));
        slides = [];
        receive(`${ORIGIN}/ledger/${owner}/${page}`);
        await finishCheck();
        expect(shown.pathname).toBe(pathname);
        expect(slides).toEqual([pathname]);
        expect(ledger).toBe(owner);
      }
    }
  });

  it("opens its page once when the server spells its ledger another way", async () => {
    serverId = "alice/books";
    receive(`${ORIGIN}/ledger/Alice/books/account/Assets:Cash`);
    await finishCheck();
    expect(slides).toEqual(["/account-detail"]);
    expect(shown.params).toEqual({
      account: "Assets:Cash",
      ledger: "alice/books",
    });
  });

  it("starts a screen that was already open afresh, once", async () => {
    const bank = { account: "Assets:Bank", ledger: "alice/books" };
    go({ pathname: "/account-detail", params: bank });
    go("/budget");
    slides = [];
    receive(`${BOOKS}/account/Assets:Cash`);
    await finishCheck();
    expect(slides).toEqual(["/account-detail"]);
    expect(shown.params.account).toBe("Assets:Cash");
    expect(stack.length).toBe(2);
  });

  it("knows the file editor after it has cleared the line it jumped to", async () => {
    const editor = `${BOOKS}/files/blob/main/2024%20Q1.bean`;
    go(resolveAppLink(editor)!.href);
    receive(`${editor}?lineNumber=7`);
    const { initialLine, ...rest } = shown.params;
    expect(initialLine).toBe("7");
    const params = { ...rest, initialLine: undefined };
    show([stack[0], { ...stack[1], params }]);
    await finishCheck();
    expect(replaced.length).toBe(1);
  });

  it("is navigated to at a cold start, where the tabs' first route shows", async () => {
    initialUrl = `${BOOKS}/income-statement`;
    mount();
    await finishCheck();
    expect(shown.pathname).toBe("/reports");
  });
});

// w23-routine/464
describe("a page while the ledger its link names is being checked", () => {
  const BOB = `${ORIGIN}/ledger/bob/taxes`;
  const BOUND = [
    "account/Assets:Cash",
    "entry/aff1ee23",
    "commit/94b78d9a",
    "files/blob/main/main.bean",
  ];
  let view: (screen?: Screen) => string;
  beforeEach(() => {
    view = loadPages();
  });

  it("loads, instead of saying its account, entry, commit or file isn't available", async () => {
    for (const page of BOUND) {
      ledger = "alice/books";
      receive(`${BOB}/${page}`);
      expect([page, view()]).toEqual([page, "loading"]);
      await finishCheck();
      expect([page, view()]).toEqual([page, "bob/taxes"]);
    }
  });

  it("loads, instead of reading the previous ledger, when it names none", async () => {
    for (const page of ["budget", "income-statement"]) {
      ledger = "alice/books";
      show(stack.slice(0, 1));
      receive(`${BOB}/${page}`);
      expect([page, view()]).toEqual([page, "loading"]);
      await finishCheck();
      expect([page, view()]).toEqual([page, "bob/taxes"]);
    }
  });

  it("is there at once under the selected ledger, however the link spells its owner", () => {
    for (const page of [...BOUND, "budget"]) {
      receive(`${ORIGIN}/ledger/Alice/books/${page}`);
      expect([page, view()]).toEqual([page, "alice/books"]);
    }
  });

  it("goes back to what it showed when the link's ledger cannot be read", async () => {
    for (const [page, shows] of [
      ["account/Assets:Cash", "unavailable"],
      ["budget", "alice/books"],
    ]) {
      receive(`${BOB}/${page}`);
      expect(view()).toBe("loading");
      await finishCheck(false);
      expect(browsed.pop()).toBe(`${BOB}/${page}`);
      expect(ledger).toBe("alice/books");
      expect(view()).toBe(shows);
    }
  });

  it("stays mounted under the loading state when it was already open", async () => {
    go("/reports");
    expect(view()).toBe("alice/books");
    receive(`${BOB}/income-statement`);
    expect(view()).toBe("alice/books (covered)");
    await finishCheck(false);
    expect(view()).toBe("alice/books");
  });

  it("does not hold up Back to a page of another ledger", async () => {
    const of = (id: string) => ({
      pathname: "/account-detail" as const,
      params: { account: "Assets:Cash", ledger: id },
    });
    const [old, current] = [newScreen(of("carol/old")), newScreen(of(ledger))];
    show([stack[0], old, current]);
    receive(`${BOB}/budget`);
    expect([view(old), view(current)]).toEqual(["unavailable", "alice/books"]);
    await finishCheck();
    expect([view(old), view(current)]).toEqual(["unavailable", "unavailable"]);
  });

  it("is not held for a link that waits on unsaved edits, or once signed out", async () => {
    go("/budget");
    expect(view()).toBe("alice/books");
    edit();
    receive(`${BOB}/income-statement`);
    expect(view()).toBe("alice/books");
    await finishCheck();
    unregister();

    receive(`${BOB}/income-statement`);
    expect(view()).toBe("loading");
    session = null;
    render();
    expect(view()).toBe("alice/books");
  });
});

// w23-routine/524: Done wrote to the ledger selected before the link.
describe("a link to a form of a ledger", () => {
  const BOB = `${ORIGIN}/ledger/bob/taxes`;
  const FORMS = [
    ["journal?action=new-entry", "/add-transaction"],
    ["accounts?action=open-account", "/open-account"],
  ] as const;
  let view: (screen?: Screen) => string;
  beforeEach(() => {
    view = loadPages();
  });

  it("offers no form for the selected ledger when the link's cannot be opened", async () => {
    for (const [page, pathname] of FORMS) {
      for (const read of [[], ["alice/books"]]) {
        readOnly = read;
        show(stack.slice(0, 1));
        const url = `${BOB}/${page}&for=${read.length}`;
        receive(url);
        expect([page, view()]).toEqual([page, "loading"]);
        await finishCheck(false);
        expect(browsed.pop()).toBe(url);
        expect([page, view()]).toEqual([page, "formLedgerNotSelected"]);
        expect(ledger).toBe("alice/books");
        // Back leads to where the user was.
        expect(stack.map((s) => s.pathname)).toEqual(["/", pathname]);
        // The same link at once again: handed to the browser, not checked.
        receive(url);
        await settle();
        expect(checks.length).toBe(0);
        expect([page, view()]).toEqual([page, "formLedgerNotSelected"]);
      }
    }
  });

  it("offers none either over a form that was open and untouched", async () => {
    for (const [page, pathname] of FORMS) {
      go(pathname);
      expect(view()).toBe("form on alice/books");
      receive(`${BOB}/${page}`);
      expect(view()).toBe("loading");
      await finishCheck(false);
      expect(view()).toBe("formLedgerNotSelected");
      show(stack.slice(0, 1));
    }
  });

  it("opens the form on the link's ledger, once, and loads until then", async () => {
    for (const [page, pathname] of FORMS) {
      ledger = "alice/books";
      show(stack.slice(0, 1));
      slides = [];
      receive(`${BOB}/${page}`);
      expect([page, view()]).toEqual([page, "loading"]);
      await finishCheck();
      expect([page, view()]).toEqual([page, "form on bob/taxes"]);
      expect(slides).toEqual([pathname]);
    }
  });

  it("opens the form on the selected ledger at once, however its owner is spelled", async () => {
    for (const [page] of FORMS) {
      receive(`${ORIGIN}/ledger/Alice/books/${page}`);
      expect([page, view()]).toEqual([page, "form on alice/books"]);
      // A check that fails says nothing about the ledger already selected.
      await finishCheck(false);
      expect([page, view()]).toEqual([page, "form on alice/books"]);
    }
  });

  it("opens the form on the new name of a ledger that was renamed", async () => {
    for (const [page] of FORMS) {
      ledger = "alice/books";
      serverId = "bob/taxes-2025";
      show(stack.slice(0, 1));
      receive(`${BOB}/${page}`);
      await finishCheck();
      expect([page, view()]).toEqual([page, "form on bob/taxes-2025"]);
      expect(shown.params.ledger).toBe("bob/taxes-2025");
    }
  });

  it("says the link's ledger is read-only when it can only be read", async () => {
    readOnly = ["bob/taxes"];
    for (const [page] of FORMS) {
      ledger = "alice/books";
      receive(`${BOB}/${page}`);
      await finishCheck();
      expect([page, ledger, view()]).toEqual([
        page,
        "bob/taxes",
        "ledgerReadOnly",
      ]);
    }
  });

  it("does not move the form to a ledger selected after it", async () => {
    for (const [page] of FORMS) {
      ledger = "alice/books";
      show(stack.slice(0, 1));
      receive(`${BOB}/${page}`);
      await finishCheck();
      const form = stack[1];
      receive(`${BOOKS}/budget`);
      await finishCheck();
      expect(ledger).toBe("alice/books");
      expect([page, view(form)]).toEqual([page, "formLedgerNotSelected"]);
    }
  });

  it("leaves the forms opened inside the app, which name no ledger, as they are", async () => {
    for (const [page, pathname] of FORMS) {
      ledger = "alice/books";
      show(stack.slice(0, 1));
      receive(`${BOB}/${page}`);
      await finishCheck(false);
      show(stack.slice(0, 1));
      go({ pathname, params: { prefill: "Assets:Bank" } } as Href);
      expect([page, view()]).toEqual([page, "form on alice/books"]);
      ledger = "bob/taxes";
      expect([page, view()]).toEqual([page, "form on bob/taxes"]);
    }
  });

  it("keeps a form with unsaved edits on its own ledger when the link is refused", async () => {
    for (const [page, pathname] of FORMS) {
      show(stack.slice(0, 1));
      go(pathname);
      const before = stack;
      edit();
      receive(`${BOB}/${page}`);
      expect([page, view()]).toEqual([page, "form on alice/books"]);
      await finishCheck(false);
      expect([page, view()]).toEqual([page, "form on alice/books"]);
      expect(stack).toBe(before);
      expect(asked).toBe(0);
      unregister();
    }
  });

  it("offers no form once the user has signed out during the check", async () => {
    for (const [page] of FORMS) {
      session = { userId: "u1", serverUrl: ORIGIN };
      show(stack.slice(0, 1));
      receive(`${BOB}/${page}`);
      session = null;
      render();
      expect([page, view()]).toEqual([page, "formLedgerNotSelected"]);
      await finishCheck();
      expect(ledger).toBe("alice/books");
      expect([page, view()]).toEqual([page, "formLedgerNotSelected"]);
    }
  });
});

describe("unsaved edits and a ledger link that is still opening", () => {
  it("leaves a form the link opened, and what was typed in it, alone", async () => {
    receive(`${BOOKS}/journal?action=new-entry`);
    edit();
    await finishCheck();
    expect(asked).toBe(0);
    expect(shown.pathname).toBe("/add-transaction");
    expect(replaced).toEqual([]);
  });

  it("asks before the ledger changes under them, and Cancel keeps both", async () => {
    receive(`${ORIGIN}/ledger/bob/taxes/income-statement`);
    go("/add-transaction");
    edit();
    await finishCheck();
    expect(asked).toBe(1);
    expect(ledger).toBe("alice/books");
    expect(shown.pathname).toBe("/add-transaction");
  });

  it("follows the link once the user agrees to discard them", async () => {
    answer = true;
    receive(`${ORIGIN}/ledger/bob/taxes/income-statement`);
    go("/add-transaction");
    edit();
    await finishCheck();
    expect(asked).toBe(1);
    expect(ledger).toBe("bob/taxes");
    expect(shown.pathname).toBe("/reports");
  });

  it("opens the link's page once when they are discarded for it", async () => {
    answer = true;
    go("/add-transaction");
    edit();
    slides = [];
    receive(`${BOOKS}/budget`);
    await finishCheck();
    receive("beancount:///plan");
    await settle();
    expect(slides).toEqual(["/budget", "/plan"]);
  });

  it("gives a form linked over itself a fresh start once they are discarded", async () => {
    answer = true;
    go("/add-transaction");
    edit();
    slides = [];
    receive(`${BOOKS}/journal?action=new-entry`);
    await finishCheck();
    expect(slides).toEqual(["/add-transaction"]);
  });

  it("opens a link held for edits that were saved while an earlier one was opening", async () => {
    receive(`${BOOKS}/journal?action=new-entry`);
    edit();
    receive(`${BOOKS}/income-statement`);
    expect(shown.pathname).toBe("/add-transaction");
    unregister();
    await finishCheck();
    await finishCheck();
    expect(shown.pathname).toBe("/reports");
  });
});

// w23-routine/457: a sheet, a dialog, a picker and the ledger drawer are drawn
// over every screen, so one left up covered the page a link opened.
describe("an overlay that is up when a link arrives", () => {
  beforeEach(() => {
    overlayUp = true;
  });

  it("closes as the link's page opens, before the ledger check", () => {
    receive(`${BOOKS}/income-statement`);
    expect(shown.pathname).toBe("/reports");
    expect(overlayUp).toBe(false);
  });

  it("closes for a link straight to a screen, and for one to the app itself", () => {
    receive("beancount:///budget");
    expect(overlayUp).toBe(false);
    overlayUp = true;
    emit("beancount://");
    expect(overlayUp).toBe(false);
  });

  it("stays for a link that only opens the browser", () => {
    emit("beancount:///ledger/alice");
    expect(overlayUp).toBe(true);
  });

  it("stays with the unsaved edits under it when the user keeps them", async () => {
    edit();
    receive(`${BOOKS}/income-statement`);
    await finishCheck();
    receive("beancount:///budget");
    await settle();
    expect(asked).toBe(2);
    expect(overlayUp).toBe(true);
  });

  it("closes once the user agrees to discard them", async () => {
    answer = true;
    edit();
    receive(`${BOOKS}/income-statement`);
    expect(overlayUp).toBe(true);
    await finishCheck();
    expect(overlayUp).toBe(false);
    overlayUp = true;
    receive("beancount:///budget");
    await settle();
    expect(overlayUp).toBe(false);
  });
});

describe("an overlay opened while a ledger link is still opening", () => {
  it("stays when the link names the selected ledger", async () => {
    receive(`${BOOKS}/files`);
    overlayUp = true;
    await finishCheck();
    expect(overlayUp).toBe(true);
  });

  it("closes when the ledger is about to change under it", async () => {
    receive(`${ORIGIN}/ledger/bob/taxes/income-statement`);
    go("/ledger");
    overlayUp = true;
    await finishCheck();
    expect(ledger).toBe("bob/taxes");
    expect(overlayUp).toBe(false);
  });
});

// w23-routine/475: Filters and the receipt camera are routes in the stack, and
// iOS draws every page above one as a second sheet.
describe("a sheet that is a route in the stack when a link arrives", () => {
  const pages = () => stack.map((screen) => screen.pathname);

  it("is gone from under the link's page, with the picker opened from it", async () => {
    for (const sheet of [
      ["/transaction-filters"],
      ["/transaction-filters", "/account-picker"],
      ["/receipt-capture"],
    ]) {
      for (const [url, page] of [
        [`${BOOKS}/account/Assets:Cash`, "/account-detail"],
        [`${ORIGIN}/ledger/bob/taxes/budget`, "/budget"],
        [`${BOOKS}/journal?action=new-entry`, "/add-transaction"],
      ]) {
        ledger = "alice/books";
        show(stack.slice(0, 1));
        sheet.forEach(go);
        slides = [];
        await openInRouter(url);
        await finishCheck();
        expect([sheet, pages()]).toEqual([sheet, ["/", page]]);
        expect(slides).toEqual([page]);
      }
      show(stack.slice(0, 1));
      sheet.forEach(go);
      await openInRouter("beancount:///settings");
      expect([sheet, pages()]).toEqual([sheet, ["/", "/settings"]]);
    }
  });

  it("stays, with what was set in it, for a link to itself", async () => {
    go("/transaction-filters");
    const { key } = shown as Screen;
    await openInRouter("beancount:///transaction-filters?from=mail");
    expect(pages()).toEqual(["/", "/transaction-filters"]);
    expect((shown as Screen).key).toBe(key);
  });

  it("does not hold up the first page of a cold start", () => {
    const link = { path: `${BOOKS}/budget`, initial: true };
    expect(redirectSystemPath(link)).toBe("/budget");
  });

  it("is left to the link handler in a guest's example", async () => {
    group = "examples";
    go("/transaction-filters");
    await redirectSystemPath({ path: `${BOOKS}/budget`, initial: false });
    expect(pages()).toEqual(["/", "/transaction-filters"]);
  });

  it("stays for a link that only opens the browser", async () => {
    go("/transaction-filters");
    await openInRouter("beancount:///ledger/alice");
    expect(pages()).toEqual(["/", "/transaction-filters"]);
  });

  it("stays when the user keeps their unsaved edits", async () => {
    go("/transaction-filters");
    edit();
    await openInRouter(`${BOOKS}/budget`);
    await finishCheck();
    expect(asked).toBe(1);
    expect(pages()).toEqual(["/", "/transaction-filters"]);
  });
});

describe("isHrefShowing", () => {
  it("reads a param with a percent sign as Expo Router reports it", () => {
    const { href } = resolveAppLink(
      `${BOOKS}/files/blob/main/2024%2520Q1.bean`,
    )!;
    const params = { path: "2024%20Q1.bean", ledger: "alice/books" };
    const pathname = "/ledger-file-editor";
    expect(rewrite.isHrefShowing(href, { pathname, params })).toBe(true);
    params.path = "2024 Q1.bean";
    expect(rewrite.isHrefShowing(href, { pathname, params })).toBe(false);
  });
});
