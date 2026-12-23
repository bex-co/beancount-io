import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import type { Href } from "expo-router";
import * as guard from "../../unsaved-edits-guard";
import { resolveAppLink } from "../resolve-app-link";
import * as rewrite from "../rewrite-system-path";

/**
 * w23-routine/456: a ledger link navigated a second time once its ledger check
 * had finished, whatever was showing by then, so a screen opened meanwhile was
 * swapped for the link's page. w23-routine/463: with nothing opened meanwhile,
 * that second navigation slid the link's page in twice. Runs the real
 * `useAppLinkHandler` and `openAppLinkTarget` over a small stack router.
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
let filtered: string[];
let replaced: rewrite.ShownRoute[];
let checks: (() => void)[];
let initialUrl: string | null;
let render: () => void;
let overlayUp: boolean;
let emit: (url: string) => void;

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

function load(file: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  vm.runInNewContext(source, {
    exports,
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
      return modules[id];
    },
  });
  return exports;
}

function mount() {
  const slots: { current: unknown }[] = [];
  let cursor = 0;
  let mounted = false;
  const session = { userId: "u1", serverUrl: ORIGIN };
  const client = {
    query: () =>
      new Promise((resolve) =>
        checks.push(() => resolve({ data: { getLedger: { id: serverId } } })),
      ),
  };
  const modules: Record<string, unknown> = {
    react: {
      useRef: (initial: unknown) => (
        (slots[cursor] ??= { current: initial }),
        slots[cursor++]
      ),
      useEffect: (effect: () => unknown) => {
        if (!mounted) effect();
      },
    },
    "react-native": {
      InteractionManager: { runAfterInteractions: (fn: () => void) => fn() },
      Linking: { getInitialURL: async () => null },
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
            routes: [{ key: "(app)", state: { routes: stack } }],
          }),
          getCurrentRoute: () => stack[stack.length - 1],
        },
      }),
      usePathname: () => shown.pathname,
      useGlobalSearchParams: () => shown.params,
    },
    "@apollo/client": {
      useApolloClient: () => client,
      useReactiveVar: () => session,
    },
    "@/generated-graphql/graphql": {},
    "@/common/vars": {
      sessionVar: {},
      ledgerVar: (next?: string) => (next ? (ledger = next) : ledger),
    },
    "@/common/vars/server-url": { getServerUrl: () => ORIGIN },
    "@/common/site-url": {},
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
    "./server-link": {
      resolveServerLink: (url: string) => {
        const target = resolveAppLink(url);
        return target ? { kind: "open", target, url } : { kind: "ignore" };
      },
    },
  };
  modules["./open-app-link"] = load("open-app-link.ts", modules);
  const handler = load("use-app-link-handler.ts", modules);
  render = () => {
    cursor = 0;
    handler.useAppLinkHandler();
    mounted = true;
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
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const finishCheck = async () => {
  await settle();
  checks.shift()!();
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
  filtered = [];
  replaced = [];
  overlayUp = false;
  checks = [];
  initialUrl = null;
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
