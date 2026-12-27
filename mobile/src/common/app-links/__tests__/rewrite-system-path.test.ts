import fs from "fs";
import { createRequire } from "module";
import path from "path";
import { resolveAppLink } from "../resolve-app-link";
import {
  screenLinkPath,
  browserFallbackUrl,
  hrefToPath,
  rewriteSystemPath,
} from "../rewrite-system-path";
import {
  clearPendingAppLink,
  peekPendingAppLink,
  routeIncomingAppLink,
  takePendingAppLink,
} from "../pending-app-link";
import { resolveServerLink } from "../server-link";
import { registerUnsavedEditsGuard } from "../../unsaved-edits-guard";
import type { PendingOAuthAuthorization } from "../../oauth/authorization-result";

// The app's `URL` is the one Expo installs, not Node's.
const NodeURL = globalThis.URL;
const ExpoURL: typeof URL = createRequire(require.resolve("expo/package.json"))(
  "whatwg-url-minimum",
).URL;

describe("rewriteSystemPath", () => {
  afterEach(() => {
    clearPendingAppLink();
  });

  it("opens a link's form with the ledger it adds to (w23-routine/524)", () => {
    const base = "/ledger/alice/books";
    expect(rewriteSystemPath(`${base}/journal?action=new-entry`)).toBe(
      "/add-transaction?ledger=alice%2Fbooks",
    );
    expect(rewriteSystemPath(`${base}/accounts?action=open-account`)).toBe(
      "/open-account?ledger=alice%2Fbooks",
    );
  });

  it("rewrites a ledger balance-sheet path to reports and stashes the target", () => {
    const path = "/ledger/open_ledger/example/balance-sheet";
    const rewritten = rewriteSystemPath(path);
    expect(rewritten).toBe("/reports");
    const pending = takePendingAppLink();
    expect(pending?.target.ledgerFullName).toBe("open_ledger/example");
    expect(pending?.target.href).toBe("/reports");
  });

  it("rewrites custom-scheme ledger paths the same way", () => {
    clearPendingAppLink();
    expect(
      rewriteSystemPath(
        "beancount:///ledger/open_ledger/example/balance-sheet",
      ),
    ).toBe("/reports");
    expect(takePendingAppLink()?.target.href).toBe("/reports");
  });

  it("leaves unrelated paths alone", () => {
    expect(rewriteSystemPath("/auth/welcome")).toBe("/auth/welcome");
  });

  it("serializes param hrefs for account detail", () => {
    const target = resolveAppLink(
      "https://beancount.io/ledger/open_ledger/example/account/Assets:Cash",
      { serverUrl: "https://beancount.io" },
    );
    expect(target === null).toBe(false);
    expect(hrefToPath(target!.href)).toBe(
      "/account-detail?account=Assets%3ACash&ledger=open_ledger%2Fexample",
    );
  });
});

describe("an https ledger link on another host", () => {
  const origin = "https://books.example.test";
  const url = `${origin}/ledger/bob/household/journal`;

  afterEach(() => {
    clearPendingAppLink();
  });

  it("is rewritten to its screen and not kept", () => {
    expect(rewriteSystemPath(url, origin)).toBe("/transactions");
    expect(peekPendingAppLink()).toBe(null);
  });

  it("leaves a beancount.io link that is waiting for sign-in in place", () => {
    const hosted = "https://beancount.io/ledger/alice/books/accounts";
    rewriteSystemPath(hosted, "https://beancount.io");
    rewriteSystemPath(url, origin);
    expect(takePendingAppLink()?.sourceUrl).toBe(hosted);
  });

  it("waits for sign-in through the link handler when its server is selected", () => {
    rewriteSystemPath(url, origin);
    const link = resolveServerLink(url, `${origin}/`);
    if (link.kind !== "open") throw new Error(`Unexpected ${link.kind}`);
    expect(routeIncomingAppLink(link.target, link.url, false)).toBe(false);
    expect(takePendingAppLink()?.sourceUrl).toBe(url);
  });
});

// w23-routine/446: Expo Router navigated to a link itself, and its navigation
// skipped the dirty form's `beforeRemove`, so the draft went without a word.
describe("a ledger link reaching a running app over unsaved edits", () => {
  const link = "beancount:///ledger/alice/books/accounts";
  let unregister: () => void = () => {};

  beforeEach(() => {
    unregister = registerUnsavedEditsGuard(async () => true);
  });
  afterEach(() => {
    unregister();
    clearPendingAppLink();
  });

  it("keeps the app where it is, the link still stashed for the handler", () => {
    expect(rewriteSystemPath(link, undefined, false)).toBe(null);
    expect(takePendingAppLink()?.target.href).toBe("/accounts");
  });

  it("is rewritten as before with nothing unsaved, or at a cold start", () => {
    expect(rewriteSystemPath(link, undefined, true)).toBe("/accounts");
    unregister();
    expect(rewriteSystemPath(link, undefined, false)).toBe("/accounts");
  });

  it("holds a link straight to a screen, and lets it through otherwise", () => {
    for (const screen of [
      "beancount:///accounts",
      "beancount:///(app)/settings",
      "/auth/welcome",
    ]) {
      expect(rewriteSystemPath(screen, undefined, false)).toBe(null);
      expect(rewriteSystemPath(screen, undefined, true)).toBe(screen);
    }
    unregister();
    expect(rewriteSystemPath("beancount:///accounts", undefined, false)).toBe(
      "beancount:///accounts",
    );
  });

  it("holds a web link that maps to no screen, and lets it through otherwise", () => {
    const other = "https://beancount.io/pricing";
    const foreign = "https://books.example.test/ledger/bob";
    expect(rewriteSystemPath(other, undefined, false)).toBe(null);
    expect(rewriteSystemPath(foreign, undefined, false)).toBe(null);
    expect(rewriteSystemPath(other, undefined, true)).toBe(other);
    expect(rewriteSystemPath(foreign, undefined, true)).toBe("/");
    unregister();
    expect(rewriteSystemPath(other, undefined, false)).toBe(other);
    expect(rewriteSystemPath(foreign, undefined, false)).toBe("/");
  });

  it("is told by the native intent whether the app was running", () => {
    const intent = fs
      .readFileSync(
        path.join(__dirname, "../../../../app/+native-intent.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(intent.includes("rewriteSystemPath(path,serverUrl,initial);")).toBe(
      true,
    );
  });
});

describe("an OAuth callback reaching a running app over unsaved edits", () => {
  const callbacks = [
    "io.beancount.ios:/oauth/callback",
    "io.beancount.ios:/oauth/callback?code=x",
    "io.beancount.android:/oauth/callback?code=x",
    "beancount:///oauth/callback?error=access_denied",
  ];
  const secureStorePath = require.resolve("expo-secure-store");
  const storagePath =
    require.resolve("../../oauth/pending-authorization-storage");
  const originalSecureStore = require.cache[secureStorePath];
  const stored = new Map<string, string>();
  let readStored: (key: string) => string | null;
  let storage: typeof import("../../oauth/pending-authorization-storage");
  let unregister: () => void = () => {};

  const expectAll = (initial: boolean, held: boolean) => {
    for (const callback of callbacks) {
      expect(rewriteSystemPath(callback, undefined, initial)).toBe(
        held ? null : callback,
      );
    }
  };

  beforeEach(() => {
    stored.clear();
    readStored = (key) => stored.get(key) ?? null;
    require.cache[secureStorePath] = {
      exports: {
        getItem: (key: string) => readStored(key),
        setItemAsync: async (key: string, value: string) => {
          stored.set(key, value);
        },
        deleteItemAsync: async (key: string) => {
          stored.delete(key);
        },
      },
    } as NodeModule;
    delete require.cache[storagePath];
    storage = require("../../oauth/pending-authorization-storage");
    unregister = registerUnsavedEditsGuard(async () => true);
  });
  afterEach(() => {
    unregister();
    delete require.cache[storagePath];
    if (originalSecureStore) {
      require.cache[secureStorePath] = originalSecureStore;
    } else {
      delete require.cache[secureStorePath];
    }
  });

  it("is held with no sign-in pending", () => {
    expectAll(false, true);
  });

  it("passes through while a sign-in is pending, and is held once it ends", async () => {
    await storage.savePendingAuthorization({
      serverUrl: "https://beancount.io/",
      state: "state",
    } as PendingOAuthAuthorization);
    expectAll(false, false);
    await storage.clearPendingAuthorization();
    expectAll(false, true);
  });

  it("passes through when the pending sign-in cannot be read", () => {
    readStored = () => {
      throw new Error("locked");
    };
    expectAll(false, false);
  });

  it("passes through with nothing unsaved, or at a cold start", () => {
    expectAll(true, false);
    unregister();
    expectAll(false, false);
  });
});

// w21/346: the AASA claims /ledger/*, so profile links reached the app and
// were rewritten to Home; Android's /ledger prefix also claimed the ledger
// list, the gallery and the assets.
describe("browserFallbackUrl", () => {
  it("names the browser URL for a ledger link the app has no screen for", () => {
    for (const path of [
      "https://beancount.io/ledger/open_ledger",
      "/ledger/open_ledger",
      "beancount:///ledger/open_ledger",
    ]) {
      expect(browserFallbackUrl(path)).toBe(
        "https://beancount.io/ledger/open_ledger",
      );
    }
  });

  it("leaves mapped links, other paths and foreign hosts alone", () => {
    expect(
      browserFallbackUrl("/ledger/open_ledger/example/balance-sheet"),
    ).toBe(null);
    expect(browserFallbackUrl("/ledger/alice/books")).toBe(null);
    expect(browserFallbackUrl("/auth/welcome")).toBe(null);
    expect(browserFallbackUrl("https://evil.example/ledger/x")).toBe(null);
  });

  for (const [name, Implementation] of [
    ["Node", NodeURL],
    ["Expo", ExpoURL],
  ] as const) {
    it(`names only a normalized URL under /ledger, parsed by ${name}'s URL`, () => {
      globalThis.URL = Implementation;
      try {
        for (const link of [
          "beancount:///ledger/../settings",
          "/ledger/../settings",
          "https://beancount.io/ledger/%2e%2e/settings",
          "https://beancount.io/docs/ledger/x",
          "https://beancount.io\\@books.example.test/ledger/a",
        ]) {
          expect(browserFallbackUrl(link)).toBe(null);
        }
        expect(browserFallbackUrl("beancount:///ledger/a/../b?tab=x#y")).toBe(
          "https://beancount.io/ledger/b?tab=x#y",
        );
        expect(browserFallbackUrl("https://beancount.io/ledger/")).toBe(
          "https://beancount.io/ledger/",
        );
      } finally {
        globalThis.URL = NodeURL;
      }
    });
  }

  it("is what the native intent opens, and Android claims only owner/name paths", () => {
    const intent = fs
      .readFileSync(
        path.join(__dirname, "../../../../app/+native-intent.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      intent.includes(
        "constbrowserUrl=browserFallbackUrl(path);if(browserUrl){if(/^https?:\\/\\//i.test(path)){voidLinking.openURL(withAppMarker(browserUrl)).catch(()=>undefined);}returnnull;}",
      ),
    ).toBe(true);
    const config = JSON.parse(
      fs.readFileSync(path.join(__dirname, "../../../../app.json"), "utf8"),
    );
    const data = config.expo.android.intentFilters[0].data[0];
    expect(data.pathPattern).toBe("/ledger/..*/..*");
    expect(data.pathPrefix).toBe(undefined);
  });
});

// w21/347: the branch segment was dropped, so a link naming another branch
// opened main's file, editable.
describe("a file link on a branch other than main", () => {
  const base = "https://beancount.io/ledger/alice/books/files/blob";

  it("is no app link and goes to the browser", () => {
    expect(resolveAppLink(`${base}/feature-x/main.bean`)).toBe(null);
    expect(browserFallbackUrl(`${base}/feature-x/main.bean`)).toBe(
      `${base}/feature-x/main.bean`,
    );
  });

  it("still opens main's file in the editor", () => {
    expect(resolveAppLink(`${base}/main/accounts/bank.bean`)?.href).toEqual({
      pathname: "/ledger-file-editor",
      params: { path: "accounts/bank.bean", ledger: "alice/books" },
    });
  });
});

// w21/349: these dashboard links all fell to Home although the app has a
// screen for each.
describe("dashboard links with a native counterpart", () => {
  const base = "https://beancount.io/ledger/alice/books";
  const href = (suffix: string) => resolveAppLink(`${base}${suffix}`)?.href;
  // The forms name the ledger they add to (w23-routine/524).
  const form = (pathname: string) => ({
    pathname,
    params: { ledger: "alice/books" },
  });

  it("opens Accounts, and the open-account form for its action", () => {
    expect(href("/accounts")).toBe("/accounts");
    expect(href("/accounts?search=cash&type=Assets")).toBe("/accounts");
    expect(href("/accounts?action=open-account")).toEqual(
      form("/open-account"),
    );
  });

  it("opens the Files tab for the tree on main, and no app link for another branch", () => {
    expect(href("/files/tree/main")).toBe("/ledger");
    expect(href("/files/tree/main/accounts/2025")).toBe("/ledger");
    expect(resolveAppLink(`${base}/files/tree/feature-x/accounts`)).toBe(null);
  });

  it("opens the add-transaction form for the new-entry action", () => {
    expect(href("/journal?action=new-entry&directive=transaction")).toEqual(
      form("/add-transaction"),
    );
    expect(href("/journal?action=new-entry")).toEqual(form("/add-transaction"));
    expect(href("/journal?action=new-entry&directive=account")).toEqual(
      form("/open-account"),
    );
  });

  it("keeps the journal for directives the app cannot add and for plain links", () => {
    expect(href("/journal?action=new-entry&directive=balance")).toBe(
      "/transactions",
    );
    expect(href("/journal?action=new-entry&directive=note")).toBe(
      "/transactions",
    );
    expect(href("/journal")).toBe("/transactions");
  });
});

describe("screenLinkPath", () => {
  it("reads the screen a custom-scheme link names", () => {
    for (const [link, screen] of [
      ["beancount://plan", "/plan"],
      ["beancount:///(app)/settings", "/(app)/settings"],
      ["io.beancount.ios:/accounts", "/accounts"],
      [
        "beancount://account-detail?account=Assets%3ACash#top",
        "/account-detail?account=Assets%3ACash",
      ],
    ]) {
      expect(screenLinkPath(link)).toBe(screen);
    }
  });

  it("is null for ledger and web links, and links that name no screen", () => {
    for (const link of [
      "beancount:///ledger/alice/books/accounts",
      "beancount://ledger/alice",
      "https://beancount.io/pricing",
      "beancount:@beancount.io/ledger/a/b",
      "beancount://",
      "exp+beancount://expo-development-client/?url=http%3A%2F%2F127.0.0.1",
    ]) {
      expect(screenLinkPath(link)).toBe(null);
    }
  });
});
