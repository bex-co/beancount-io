import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as guard from "../../unsaved-edits-guard";

/**
 * w21/090: an app link to another ledger switched `ledgerVar` before it
 * navigated, which remounted the file editor clean and threw its draft away
 * without the unsaved-changes alert. Runs the real `openAppLinkTarget`.
 */
let ledger: string | null = "alice/books";
const replaced: string[] = [];
const dismissed: string[] = [];
// Whether the screens' own guards stood aside for each navigation.
const discarding: boolean[] = [];
const pushed: unknown[] = [];
const opened: string[] = [];
function load() {
  const modules: Record<string, unknown> = {
    "@apollo/client": {},
    "expo-router": {
      router: {
        replace: (href: string) => {
          replaced.push(href);
          discarding.push(guard.discardingUnsavedEdits());
        },
        dismissTo: (href: string) => {
          dismissed.push(href);
          discarding.push(guard.discardingUnsavedEdits());
        },
        push: (href: unknown) => pushed.push(href),
      },
    },
    "expo-web-browser": {},
    "react-native": {
      Platform: { OS: "ios" },
      InteractionManager: { runAfterInteractions: (fn: () => void) => fn() },
      Linking: {
        openURL: async (url: string) => {
          opened.push(url);
        },
      },
    },
    "@/generated-graphql/graphql": { GetLedgerDocument: "GetLedger" },
    "@/common/vars": {
      ledgerVar: (next?: string) => {
        if (next !== undefined) ledger = next;
        return ledger;
      },
    },
    "@/common/unsaved-edits-guard": guard,
    "@/common/hooks/use-close-on-link": {
      closeOpenOverlays: () => undefined,
    },
    "@/common/site-url": { withAppMarker: (url: string) => url },
    "./oauth-callback-url": { isOAuthCallbackUrl: () => false },
    "@/screens/transactions-screen/filters/var": {
      setTransactionFiltersForLedger: () => undefined,
    },
  };
  const run = (file: string) => {
    const exports: Record<string, any> = {};
    const source = ts.transpileModule(
      fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText;
    vm.runInNewContext(source, {
      exports,
      setTimeout,
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
        return modules[id];
      },
    });
    return exports;
  };
  modules["./open-in-browser"] = run("open-in-browser.ts");
  return run("open-app-link.ts");
}

const { openAppLinkTarget, openScreenLink } = load();
const client = { query: async () => ({ data: {} }) };
// Results come from the vm's realm, so compare them as JSON.
const open = async (ledgerFullName: string) =>
  JSON.stringify(
    await openAppLinkTarget({
      client,
      target: { ledgerFullName, href: "/transactions" },
      sourceUrl: `https://beancount.io/ledger/${ledgerFullName}/journal`,
      isCurrentSession: () => true,
    }),
  );

describe("an app link to another ledger with a dirty editor", () => {
  let unregister: () => void = () => {};
  let asked = 0;
  let answer = false;

  beforeEach(() => {
    ledger = "alice/books";
    replaced.length = 0;
    dismissed.length = 0;
    discarding.length = 0;
    asked = 0;
    unregister = guard.registerUnsavedEditsGuard(async () => {
      asked += 1;
      return answer;
    });
  });
  afterEach(() => unregister());

  it("keeps the editor, its draft and the ledger on Cancel", async () => {
    answer = false;
    expect(await open("bob/other")).toBe(
      JSON.stringify({ ok: false, reason: "aborted" }),
    );
    expect(asked).toBe(1);
    expect(ledger).toBe("alice/books");
    expect(replaced).toEqual([]);
  });

  it("switches the ledger and navigates on Discard", async () => {
    answer = true;
    expect(await open("bob/other")).toBe(JSON.stringify({ ok: true }));
    expect(ledger).toBe("bob/other");
    expect(dismissed).toEqual(["/transactions"]);
    expect(replaced).toEqual(["/transactions"]);
  });

  // w23-routine/446: Expo Router's own navigation to a same-ledger link
  // skipped the editor's `beforeRemove`, so the draft went unasked. The link
  // is left to the handler (`rewriteSystemPath`), which asks first.
  it("asks for a link to the same ledger too, and Cancel keeps the screen", async () => {
    answer = false;
    expect(await open("alice/books")).toBe(
      JSON.stringify({ ok: false, reason: "aborted" }),
    );
    expect(asked).toBe(1);
    expect(dismissed).toEqual([]);
    expect(replaced).toEqual([]);
  });

  it("navigates on Discard, with the screens' own guards standing aside", async () => {
    answer = true;
    expect(await open("alice/books")).toBe(JSON.stringify({ ok: true }));
    expect(asked).toBe(1);
    // Back to the tab already in the stack, as Expo Router's navigation went.
    expect(dismissed).toEqual(["/transactions"]);
    expect(replaced).toEqual(["/transactions"]);
    expect(discarding).toEqual([true, true]);
    expect(guard.discardingUnsavedEdits()).toBe(false);
  });

  it("asks for a link straight to a screen, and opens it only on Discard", async () => {
    answer = false;
    await openScreenLink("/plan", () => true);
    expect(asked).toBe(1);
    expect([...dismissed, ...replaced]).toEqual([]);

    answer = true;
    await openScreenLink("/plan", () => true);
    expect(asked).toBe(2);
    expect(dismissed).toEqual(["/plan"]);
    expect(replaced).toEqual(["/plan"]);
    expect(discarding).toEqual([true, true]);
    expect(ledger).toBe("alice/books");
  });

  it("does not ask for a same-ledger link tapped inside the app", async () => {
    pushed.length = 0;
    const result = await openAppLinkTarget({
      client,
      target: { ledgerFullName: "alice/books", href: "/account-detail" },
      sourceUrl: "https://beancount.io/ledger/alice/books/account/Assets:Cash",
      isCurrentSession: () => true,
      navigation: "push",
    });
    expect(JSON.stringify(result)).toBe(JSON.stringify({ ok: true }));
    expect(asked).toBe(0);
    expect(pushed).toEqual(["/account-detail"]);
  });

  it("follows the link directly once the editor is clean", async () => {
    unregister();
    expect(await open("bob/other")).toBe(JSON.stringify({ ok: true }));
    expect(asked).toBe(0);
    // As at a cold start: nothing says the link's page is open.
    expect(dismissed).toEqual([]);
    expect(replaced).toEqual(["/transactions"]);
    expect(discarding).toEqual([false]);
  });

  // w21/974: the editor registered twice, once by the hook and once itself, and
  // the stack of guards (w21/923) asked each, so a link prompted twice.
  it("is registered once by the editor, through the hook, while it has unsaved changes", () => {
    const read = (...parts: string[]) =>
      fs.readFileSync(path.join(__dirname, "..", "..", "..", ...parts), "utf8");
    const editor = read("screens", "ledger-file-editor-screen", "index.tsx");
    expect(
      editor.includes(
        "useUnsavedChangesGuard(hasUnsavedChanges, undefined, saving || restoring);",
      ),
    ).toBe(true);
    expect(editor.includes("registerUnsavedEditsGuard")).toBe(false);
    const hook = read("common", "hooks", "use-unsaved-changes-guard.ts");
    expect(hook.split("registerUnsavedEditsGuard(").length - 1).toBe(1);
    // And while a save is on its way (w23-routine/401).
    expect(hook.includes("const guarded = hasUnsavedChanges || writing;")).toBe(
      true,
    );
    expect(hook.includes("if (!guarded) return undefined;")).toBe(true);
  });
});

// w21/131: the owner in a link is matched case-insensitively, but the typed
// spelling was selected, so the app read its own ledger as read-only.
describe("an app link with a differently-cased owner", () => {
  const canonicalClient = {
    query: async () => ({ data: { getLedger: { id: "alice.smith/books" } } }),
  };
  const openAs = async (target: { ledgerFullName: string; href: unknown }) =>
    JSON.stringify(
      await openAppLinkTarget({
        client: canonicalClient,
        target,
        sourceUrl: "https://beancount.io/ledger/Alice.Smith/books",
        isCurrentSession: () => true,
      }),
    );

  beforeEach(() => {
    ledger = "alice.smith/books";
    replaced.length = 0;
  });

  it("selects the ledger id the server returned", async () => {
    expect(
      await openAs({ ledgerFullName: "Alice.Smith/books", href: "/" }),
    ).toBe(JSON.stringify({ ok: true }));
    expect(ledger).toBe("alice.smith/books");
  });

  it("binds a detail screen to that id too", async () => {
    await openAs({
      ledgerFullName: "Alice.Smith/books",
      href: {
        pathname: "/account-detail",
        params: { account: "Assets:Cash", ledger: "Alice.Smith/books" },
      },
    });
    expect(JSON.stringify(replaced)).toBe(
      JSON.stringify([
        {
          pathname: "/account-detail",
          params: { account: "Assets:Cash", ledger: "alice.smith/books" },
        },
      ]),
    );
  });
});

// w21/137: a link tapped inside the app pushes, so Back returns to Home; the
// ledger's own home is Home itself.
describe("an app link opened from inside the app", () => {
  const openFromApp = async (href: unknown) =>
    JSON.stringify(
      await openAppLinkTarget({
        client,
        target: { ledgerFullName: "bob/other", href },
        sourceUrl: "https://beancount.io/ledger/bob/other",
        isCurrentSession: () => true,
        navigation: "push",
      }),
    );

  beforeEach(() => {
    ledger = "alice/books";
    replaced.length = 0;
    pushed.length = 0;
  });

  it("selects the ledger and pushes the commit", async () => {
    const href = { pathname: "/commit-detail", params: { sha: "abc" } };
    expect(await openFromApp(href)).toBe(JSON.stringify({ ok: true }));
    expect(ledger).toBe("bob/other");
    expect(JSON.stringify(pushed)).toBe(JSON.stringify([href]));
    expect(replaced).toEqual([]);
  });

  it("only selects the ledger for its home", async () => {
    await openFromApp("/");
    expect(ledger).toBe("bob/other");
    expect(pushed).toEqual([]);
    expect(replaced).toEqual([]);
  });
});

// w21/980: on Android the browser hand-off re-opened the app on the same https
// URL, which probed and handed it over again, without end.
describe("an app link to a ledger the user cannot read", () => {
  const failing = {
    query: async () => {
      throw new Error("FORBIDDEN");
    },
  };
  let urlCounter = 0;
  const openUnreadable = (sourceUrl: string) =>
    openAppLinkTarget({
      client: failing,
      target: { ledgerFullName: "alice/private", href: "/" },
      sourceUrl,
      isCurrentSession: () => true,
    });

  beforeEach(() => {
    opened.length = 0;
    urlCounter += 1;
  });

  it("hands the URL to the browser once, however often it is delivered again", async () => {
    const url = `https://beancount.io/ledger/alice/private/journal?n=${urlCounter}`;
    const first = JSON.stringify(await openUnreadable(url));
    const again = JSON.stringify(await openUnreadable(url));
    const third = JSON.stringify(await openUnreadable(url));
    expect(first).toBe(JSON.stringify({ ok: false, reason: "unreadable" }));
    expect(again).toBe(first);
    expect(third).toBe(first);
    expect(opened).toEqual([url]);
  });

  it("probes a re-delivered URL no more than once", async () => {
    let probes = 0;
    const counting = {
      query: async () => {
        probes += 1;
        throw new Error("FORBIDDEN");
      },
    };
    const url = `https://beancount.io/ledger/alice/private/journal?probe=${urlCounter}`;
    for (let i = 0; i < 3; i += 1) {
      await openAppLinkTarget({
        client: counting,
        target: { ledgerFullName: "alice/private", href: "/" },
        sourceUrl: url,
        isCurrentSession: () => true,
      });
    }
    expect(probes).toBe(1);
  });

  it("still hands over a different URL", async () => {
    await openUnreadable(
      `https://beancount.io/ledger/alice/private/a?n=${urlCounter}`,
    );
    await openUnreadable(
      `https://beancount.io/ledger/alice/private/b?n=${urlCounter}`,
    );
    expect(opened.length).toBe(2);
  });
});
