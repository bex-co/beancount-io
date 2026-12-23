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
 * swapped for the link's page. Runs the real `useAppLinkHandler` and
 * `openAppLinkTarget` over a one-screen router.
 */
const ORIGIN = "https://beancount.io";
const BOOKS = `${ORIGIN}/ledger/alice/books`;
let shown: rewrite.ShownRoute;
let ledger: string;
let filtered: string[];
let replaced: rewrite.ShownRoute[];
let checks: (() => void)[];
let initialUrl: string | null;
let render: () => void;
let overlayUp: boolean;
let emit: (url: string) => void;

const go = (href: Href) => {
  shown =
    typeof href === "string"
      ? { pathname: href, params: {} }
      : { pathname: href.pathname, params: { ...href.params } as never };
  render();
};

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
      new Promise((resolve) => checks.push(() => resolve({ data: {} }))),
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
          go(href);
          replaced.push(shown);
        },
        dismissTo: go,
      },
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

  it("stays when it opens in the last moment before the link's navigation", async () => {
    receive(`${BOOKS}/income-statement`);
    await Promise.resolve();
    checks.shift()!();
    // Past the check, waiting for the navigator.
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    go("/budget");
    await settle();
    expect(shown.pathname).toBe("/budget");
  });
});

describe("a ledger link nobody has moved on from", () => {
  it("replaces its own page once, under the ledger it names", async () => {
    receive(`${ORIGIN}/ledger/bob/taxes/account/Assets:Cash`);
    await finishCheck();
    expect(shown.pathname).toBe("/account-detail");
    expect(replaced.length).toBe(1);
    expect(ledger).toBe("bob/taxes");
  });

  it("knows the file editor after it has cleared the line it jumped to", async () => {
    receive(`${BOOKS}/files/blob/main/2024%20Q1.bean?lineNumber=7`);
    const { initialLine, ...rest } = shown.params;
    expect(initialLine).toBe("7");
    shown = { ...shown, params: { ...rest, initialLine: undefined } };
    render();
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
