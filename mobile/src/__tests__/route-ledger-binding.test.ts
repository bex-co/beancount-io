import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { bindRouteLedger } from "../common/route-ledger";
import { resolveAppLink } from "../common/app-links/resolve-app-link";
import {
  openTransactionDetail,
  selectStashedTransaction,
  selectedTransactionVar,
} from "../screens/transaction-detail-screen/open-transaction-detail";
import type { JournalTransaction } from "../screens/transactions-screen/types";

// Retained detail routes (`.pm` w2/040, w2/042, w2/049): an app link selects
// its ledger and then replaces only the current history entry, so detail
// entries opened for the previous ledger survive behind it. Native Back revives
// one; it must not be read, queried or acted on under the new selection.

const EXAMPLE = "open_ledger/example";
const CRYPTO = "open_ledger/crypto-example";
const ORIGIN = "https://beancount.io";

const srcDir = path.join(__dirname, "..");
const read = (relative: string) =>
  fs.readFileSync(path.join(srcDir, relative), "utf8");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    if (entry.name === "__tests__" || entry.name === "generated-graphql") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** The innermost `{ … }` literal that encloses `index`. */
function enclosingObject(source: string, index: number): string {
  let depth = 0;
  let start = index;
  for (; start >= 0; start -= 1) {
    if (source[start] === "}") depth += 1;
    if (source[start] === "{") {
      if (depth === 0) break;
      depth -= 1;
    }
  }
  depth = 0;
  for (let end = start; end < source.length; end += 1) {
    if (source[end] === "{") depth += 1;
    if (source[end] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, end + 1);
    }
  }
  return source.slice(start);
}

/**
 * Every navigation object naming `route` whose params carry `subjectKey` must
 * also carry `ledger` — in each branch of a conditional params object.
 */
function pushesMissingLedger(route: string, subjectKey: string): string[] {
  const offenders: string[] = [];
  const routeLiteral = new RegExp(`"(?:/\\(app\\)|/examples)?/${route}"`, "g");
  for (const file of sourceFiles(srcDir)) {
    const source = fs.readFileSync(file, "utf8");
    routeLiteral.lastIndex = 0;
    let match = routeLiteral.exec(source);
    while (match !== null) {
      const navigation = enclosingObject(source, match.index);
      if (/\bpathname\s*:/.test(navigation)) {
        const paramObjects = navigation
          .slice(1)
          .match(new RegExp(`\\{[^{}]*\\b${subjectKey}\\b[^{}]*\\}`, "g"));
        if (!paramObjects?.length) {
          offenders.push(`${path.relative(srcDir, file)} (no params)`);
        }
        for (const params of paramObjects ?? []) {
          if (!/\bledger\s*:/.test(params)) {
            offenders.push(path.relative(srcDir, file));
          }
        }
      }
      match = routeLiteral.exec(source);
    }
  }
  return offenders;
}

/**
 * Every navigation object naming a write form's `route` whose params are not
 * empty must carry `ledger` in them. A form opened blank passes none.
 */
function prefillsMissingLedger(route: string): {
  prefilled: number;
  offenders: string[];
} {
  const offenders: string[] = [];
  let prefilled = 0;
  const routeLiteral = new RegExp(`"(?:/\\(app\\))?/${route}"`, "g");
  for (const file of sourceFiles(srcDir)) {
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(routeLiteral)) {
      const navigation = enclosingObject(source, match.index!);
      if (!/\bpathname\s*:/.test(navigation)) continue;
      let at = navigation.search(/\bparams\s*:/);
      while (at >= 0) {
        const open = navigation.indexOf("{", at);
        if (open < 0) break;
        const params = enclosingObject(navigation, open);
        at = open + params.length;
        if (/^\{\s*\}$/.test(params)) continue;
        prefilled += 1;
        if (!/\bledger\s*:/.test(params)) {
          offenders.push(path.relative(srcDir, file));
        }
      }
    }
  }
  return { prefilled, offenders };
}

describe("bindRouteLedger", () => {
  it("binds a route to the selected ledger when they agree", () => {
    expect(bindRouteLedger(EXAMPLE, EXAMPLE)).toEqual({
      status: "ready",
      ledgerId: EXAMPLE,
    });
  });

  it("refuses a revived route from another ledger, and recovers on return", () => {
    expect(bindRouteLedger(EXAMPLE, CRYPTO)).toEqual({
      status: "mismatch",
      routeLedgerId: EXAMPLE,
      selectedLedgerId: CRYPTO,
    });
    expect(bindRouteLedger(EXAMPLE, EXAMPLE).status).toBe("ready");
  });

  it("ignores the case of the owner, as the server does, and of nothing else", () => {
    expect(bindRouteLedger("Open_Ledger/example", EXAMPLE)).toEqual({
      status: "ready",
      ledgerId: EXAMPLE,
    });
    expect(bindRouteLedger("open_ledger/Example", EXAMPLE).status).toBe(
      "mismatch",
    );
  });

  it("trusts the selection for a route written without the param", () => {
    expect(bindRouteLedger(undefined, CRYPTO)).toEqual({
      status: "ready",
      ledgerId: CRYPTO,
    });
    expect(bindRouteLedger("", CRYPTO).status).toBe("ready");
    expect(bindRouteLedger([EXAMPLE, CRYPTO], CRYPTO).status).toBe("mismatch");
  });
});

describe("transaction detail is bound to its ledger (w2/040)", () => {
  const cafe = {
    entry_hash: "aff1ee23d8f70c970c137b006b4d8a62",
    payee: "Cafe Modagor",
  } as JournalTransaction;

  afterEach(() => {
    selectedTransactionVar(null);
  });

  it("an in-app tap pushes and stashes the entry with its ledger", () => {
    const pushes: { pathname: string; params: Record<string, string> }[] = [];
    const router = {
      push: (route: (typeof pushes)[number]) => pushes.push(route),
    } as unknown as Parameters<typeof openTransactionDetail>[0];

    openTransactionDetail(router, cafe, EXAMPLE);

    expect(pushes).toEqual([
      {
        pathname: "/transaction-detail",
        params: { entry_hash: cafe.entry_hash, ledger: EXAMPLE },
      },
    ]);
    // The exact reproduction: Example's Cafe detail, then a Crypto link, then
    // Back. The revived entry is refused rather than painted or queried.
    expect(bindRouteLedger(pushes[0].params.ledger, CRYPTO).status).toBe(
      "mismatch",
    );
    expect(bindRouteLedger(pushes[0].params.ledger, EXAMPLE).status).toBe(
      "ready",
    );
  });

  it("an equal hash in another ledger does not reuse the stash", () => {
    selectedTransactionVar({ ledgerId: EXAMPLE, entry: cafe });
    const stash = selectedTransactionVar();
    expect(
      selectStashedTransaction(stash, {
        entryHash: cafe.entry_hash,
        ledgerId: CRYPTO,
      }),
    ).toBe(null);
    expect(
      selectStashedTransaction(stash, {
        entryHash: cafe.entry_hash,
        ledgerId: EXAMPLE,
      }),
    ).toBe(cafe);
    expect(
      selectStashedTransaction(stash, {
        entryHash: "other",
        ledgerId: EXAMPLE,
      }),
    ).toBe(null);
    expect(
      selectStashedTransaction(null, {
        entryHash: cafe.entry_hash,
        ledgerId: EXAMPLE,
      }),
    ).toBe(null);
  });

  it("an entry app link names its ledger", () => {
    const target = resolveAppLink(
      `${ORIGIN}/ledger/${EXAMPLE}/entry/${cafe.entry_hash}`,
      { serverUrl: ORIGIN },
    );
    const params = (target!.href as { params: Record<string, string> }).params;
    expect(params).toEqual({ entry_hash: cafe.entry_hash, ledger: EXAMPLE });
    expect(bindRouteLedger(params.ledger, CRYPTO).status).toBe("mismatch");
  });

  it("every push to /transaction-detail passes a ledger param", () => {
    expect(pushesMissingLedger("transaction-detail", "entry_hash")).toEqual([]);
  });

  it("the screen resolves the route ledger before mounting its query body", () => {
    expectGuardedScreen({
      file: "screens/transaction-detail-screen/transaction-detail-screen.tsx",
      route: "TransactionDetailRoute",
      body: "TransactionDetailImpl",
      screen: "export const TransactionDetailScreen",
    });
  });
});

describe("merchant detail is bound to its ledger (w2/042)", () => {
  it("every push to /merchant-detail passes a ledger param", () => {
    expect(pushesMissingLedger("merchant-detail", "payee")).toEqual([]);
  });

  it("the same payee opened in two ledgers stays distinguishable", () => {
    // Cafe Modagor from Example, revived after a Crypto file link: refused.
    const fromExample = { payee: "Cafe Modagor", ledger: EXAMPLE };
    expect(bindRouteLedger(fromExample.ledger, CRYPTO).status).toBe("mismatch");
    expect(bindRouteLedger(fromExample.ledger, EXAMPLE).status).toBe("ready");
    const fromCrypto = { payee: "Cafe Modagor", ledger: CRYPTO };
    expect(bindRouteLedger(fromCrypto.ledger, CRYPTO).status).toBe("ready");
  });

  it("the screen resolves the route ledger before mounting its query body", () => {
    // The body owns the metadata/totals/journal queries and the recurring
    // toggle, so a mismatched route must never reach it.
    expectGuardedScreen({
      file: "screens/merchant-detail-screen/merchant-detail-screen.tsx",
      route: "MerchantDetailRoute",
      body: "MerchantDetailBody",
      screen: "export function MerchantDetailScreen",
    });
  });
});

describe("commit detail is bound to its ledger (w2/049)", () => {
  const HM = "open_ledger/hm";
  const SHA = "94b78d9aa1f0c3e5d7b9a1c3e5f7091b2d4f6a8c";

  it("every push to /commit-detail passes a ledger param", () => {
    expect(pushesMissingLedger("commit-detail", "sha")).toEqual([]);
  });

  it("a commit link names its repository, and identical SHAs stay apart", () => {
    const fromHm = resolveAppLink(`${ORIGIN}/ledger/${HM}/commit/${SHA}`, {
      serverUrl: ORIGIN,
    });
    const fromExample = resolveAppLink(
      `${ORIGIN}/ledger/${EXAMPLE}/commit/${SHA}`,
      { serverUrl: ORIGIN },
    );
    const hm = (fromHm!.href as { params: Record<string, string> }).params;
    const example = (fromExample!.href as { params: Record<string, string> })
      .params;
    expect(hm).toEqual({ sha: SHA, ledger: HM });
    expect(example).toEqual({ sha: SHA, ledger: EXAMPLE });
    // H&M's commit, revived after an Example file link: refused, then usable
    // again once H&M is reselected.
    expect(bindRouteLedger(hm.ledger, EXAMPLE).status).toBe("mismatch");
    expect(bindRouteLedger(hm.ledger, HM)).toEqual({
      status: "ready",
      ledgerId: HM,
    });
    expect(bindRouteLedger(example.ledger, EXAMPLE).status).toBe("ready");
  });

  it("the screen resolves the route ledger before mounting its query", () => {
    expectGuardedScreen({
      file: "screens/commit-detail-screen/commit-detail-screen.tsx",
      route: "CommitDetailRoute",
      body: "CommitDetailScreenImpl",
      screen: "export function CommitDetailScreen",
    });
    // The query takes the bound ledger from the route, not the global
    // selection, so no retained observer can pair this SHA with another one.
    const source = read(
      "screens/commit-detail-screen/commit-detail-screen.tsx",
    );
    expect(source.includes("ledgerVar")).toBe(false);
    expect(source.includes("ledgerId={binding.ledgerId}")).toBe(true);
  });
});

// Edit Transaction reads its ledger from the route, but only the selected one
// was checked for write access. Revived under another ledger it still saved,
// then returned to a detail screen that said the transaction isn't available.
describe("Edit Transaction is bound to its ledger", () => {
  const MINE = "alice/personal";
  const OTHER = "alice/business";
  const HASH = "aff1ee23d8f70c970c137b006b4d8a62";

  it("shows the unavailable state under another ledger, reading nothing of the entry", () => {
    const route = openEditRoute({ entryHash: HASH, ledgerId: MINE });
    const shown = route.show({ selected: OTHER });
    expect(shown.state).toBe("unavailable");
    expect(shown.props).toEqual({
      title: "editTransaction",
      message: "transactionDetailUnavailable",
    });
    expect(shown.entryReads).toEqual([]);
  });

  it("titles it as the kind of entry it was opened for", () => {
    const route = openEditRoute({
      entryHash: HASH,
      ledgerId: MINE,
      kind: "pad",
    });
    expect(route.show({ selected: OTHER }).props.title).toBe("editEntry");
  });

  it("edits the entry in its own ledger, and again once that is reselected", () => {
    const route = openEditRoute({ entryHash: HASH, ledgerId: MINE });
    const shown = [MINE, OTHER, MINE].map((selected) =>
      route.show({ selected }),
    );
    expect(shown.map(({ state }) => state)).toEqual([
      "editor",
      "unavailable",
      "editor",
    ]);
    expect(shown.map(({ entryReads }) => entryReads)).toEqual([
      [`${MINE} ${HASH}`],
      [],
      [`${MINE} ${HASH}`],
    ]);
  });

  it("waits, not unavailable, while the selected ledger is still loading", () => {
    const route = openEditRoute({ entryHash: HASH, ledgerId: MINE });
    const states = [
      route.show({ selected: null }),
      route.show({ selected: MINE, loading: true }),
      route.show({ selected: MINE }),
    ].map((shown) => shown.state);
    expect(states).toEqual(["guard", "guard", "editor"]);
  });
});

// A form's params outlive a ledger switch, and the form writes to whichever
// ledger is selected: one prefilled for another ledger is unavailable, and one
// opened blank is for the selection. Each form says which ledger that is.
describe("write forms are bound to the ledger they were prefilled for", () => {
  const MINE = "alice/personal";
  const OTHER = "alice/business";
  const FORMS: {
    route: string;
    prefill: Record<string, string>;
  }[] = [
    {
      route: "add-transaction",
      prefill: { prefillAmount: "12.50", prefillPayee: "Cafe" },
    },
    {
      route: "add-budget",
      prefill: { account: "Expenses:Food", currency: "USD" },
    },
    {
      route: "open-account",
      prefill: { prefill: "Coffee", prefillRoot: "Expenses" },
    },
  ];

  for (const { route, prefill } of FORMS) {
    it(`/${route} is unavailable, with nothing to save, under another ledger`, () => {
      const shown = openForm(route, { ...prefill, ledger: MINE }, OTHER);
      expect(shown.unavailable).toBe(true);
      expect(shown.writesTo).toEqual([]);
      expect(shown.names).toEqual([]);
    });

    it(`/${route} opens prefilled in its own ledger, and blank in any`, () => {
      for (const [params, selected] of [
        [{ ...prefill, ledger: MINE }, MINE],
        [{}, OTHER],
      ] as const) {
        const shown = openForm(route, params, selected);
        expect(shown.unavailable).toBe(false);
        expect(shown.writesTo).toEqual([selected]);
        expect(shown.names).toEqual([selected]);
      }
    });

    it(`every prefilled push to /${route} passes a ledger param`, () => {
      const { prefilled, offenders } = prefillsMissingLedger(route);
      expect(offenders).toEqual([]);
      expect(prefilled > 0).toBe(true);
    });
  }

  it("/receipt-capture names the selected ledger", () => {
    expect(openForm("receipt-capture", {}, MINE).names).toEqual([MINE]);
  });
});

/**
 * Renders a write form's real route file down through its `LedgerWriteGuard`
 * and its own components, with React, the router and the server stubbed; the
 * selected ledger is writable. Reports whether the guard says the form is for
 * another ledger, the ledgers its write hook was mounted for, and the ledgers
 * it names.
 */
function openForm(
  route: string,
  params: Record<string, string>,
  selected: string,
) {
  type Node = { type: any; props: Record<string, any> };
  const stub: any = new Proxy(function () {}, {
    get: (_target, key) =>
      key === "__esModule"
        ? true
        : key === Symbol.toPrimitive
          ? () => ""
          : stub,
    apply: () => stub,
  });
  const react = {
    Fragment: "Fragment",
    memo: (component: unknown) => component,
    createElement: (type: any, props: any, ...children: unknown[]): Node => ({
      type,
      props: children.length ? { ...props, children } : (props ?? {}),
    }),
    useState: (initial: unknown) => [
      typeof initial === "function" ? initial() : initial,
      () => undefined,
    ],
    useRef: (current: unknown) => ({ current }),
    useCallback: (fn: unknown) => fn,
    useMemo: (fn: () => unknown) => fn(),
    useEffect: () => undefined,
  };
  const writesTo: string[] = [];
  const passThrough = ({ children }: { children: unknown }) => children;
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      ...Object.fromEntries(
        ["Pressable", "ScrollView", "Text", "TextInput", "View"].map((n) => [
          n,
          n,
        ]),
      ),
      TouchableOpacity: "TouchableOpacity",
      Platform: { OS: "ios" },
      StyleSheet: { create: (styles: unknown) => styles },
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@apollo/client": { useReactiveVar: (read: () => unknown) => read() },
    "@/common/vars": { ledgerVar: () => selected },
    "@/common/hooks/use-route-params": { useRouteParams: () => params },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/bidi": { isolateLtr: (text: string) => text },
    "@/common/route-ledger": require("../common/route-ledger"),
    "@/common/opening-ledger": { useAwaitsLedger: () => false },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true, loading: false }),
    },
    "@/common/hooks/use-retry-busy": {
      useRetryBusy: () => ({ busy: false, retry: () => undefined }),
    },
    "@/components/ledger-guard": {
      LedgerGuard: passThrough,
      useLedgerGuard: () => selected,
    },
    "@/common/hooks/use-single-entry-write": {
      useSingleEntryWrite: (ledgerId: string) => {
        writesTo.push(ledgerId);
        return { writeEntry: () => undefined, loading: false };
      },
    },
    "@/common/hooks/use-ledger-write": {
      useLedgerWrite: (ledgerId: string) => {
        writesTo.push(ledgerId);
        return () => undefined;
      },
    },
  };
  const load = (file: string): Record<string, any> => {
    const exports: Record<string, any> = {};
    const { outputText } = ts.transpileModule(read(file), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    });
    vm.runInNewContext(outputText, {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    });
    return exports;
  };
  for (const name of ["form-ledger-name", "ledger-write-guard"]) {
    modules[`@/components/${name}`] = load(`components/${name}.tsx`);
  }
  modules["./open-account-screen"] = load(
    "screens/open-account-screen/open-account-screen.tsx",
  );
  for (const [id, file] of [
    ["@/screens/open-account-screen", "open-account-screen/index.tsx"],
    ["@/screens/add-budget-screen", "add-budget-screen/add-budget-screen.tsx"],
    [
      "@/screens/multi-postings-transaction",
      "multi-postings-transaction/multi-postings-transaction-screen.tsx",
    ],
    [
      "@/screens/receipt-capture-screen",
      "receipt-capture-screen/receipt-capture-screen.tsx",
    ],
  ]) {
    modules[id] = load(`screens/${file}`);
  }

  let unavailable = false;
  const names: string[] = [];
  const text = (node: any): string =>
    Array.isArray(node)
      ? node.map(text).join("")
      : typeof node === "string"
        ? node
        : node?.props
          ? text(node.props.children)
          : "";
  const walk = (node: any): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object" || !node.props) return;
    const { type, props } = node as Node;
    if ([props.children].flat().includes("formLedgerNotSelected")) {
      unavailable = true;
    } else if (props.testID === "form-ledger-name") {
      names.push(text(node).replace(/^ledger /, ""));
    } else if (typeof type === "function" && type !== stub) walk(type(props));
    else walk(props.children);
  };
  walk({ type: load(`../app/(app)/${route}.tsx`).default, props: {} });
  return { unavailable, writesTo, names };
}

/**
 * Opens the real `/edit-transaction` route (its `LedgerWriteGuard`, permission
 * read and screen) with React, the router and the server stubbed. `show`
 * renders it under a selection and says which of the three it shows.
 */
function openEditRoute(params: Record<string, string>) {
  type Node = { type: any; props: Record<string, any>; children: unknown[] };
  let selection: { selected: string | null; loading?: boolean };
  let entryReads: string[] = [];

  const stub: any = new Proxy(function () {}, {
    get: (_target, key) => (key === "__esModule" ? true : stub),
    apply: () => stub,
  });
  const react = {
    createElement: (type: any, props: any, ...children: unknown[]): Node => ({
      type,
      props: props ?? {},
      children,
    }),
    useState: (initial: unknown) => [initial, () => undefined],
    useRef: (current: unknown) => ({ current }),
    useCallback: (fn: unknown) => fn,
    useEffect: () => undefined,
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      ...Object.fromEntries(
        ["ActivityIndicator", "Pressable", "Text", "View"].map((n) => [n, n]),
      ),
      Platform: { OS: "ios" },
      StyleSheet: { create: (styles: unknown) => styles },
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@apollo/client": {
      useApolloClient: () => ({}),
      useReactiveVar: (value: () => unknown) => value(),
    },
    "@/common/vars": { ledgerVar: () => selection.selected },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/common/hooks/use-route-params": { useRouteParams: () => params },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/hooks/use-retry-busy": {
      useRetryBusy: () => ({ busy: false, retry: () => undefined }),
    },
    "@/components/route-ledger-unavailable": {
      RouteLedgerUnavailable: "RouteLedgerUnavailable",
    },
    "@/generated-graphql/graphql": {
      useGetLedgerQuery: (options: { variables: { ledgerId: string } }) => ({
        loading: Boolean(selection.loading),
        refetch: () => undefined,
        data:
          selection.loading || !selection.selected
            ? undefined
            : {
                getLedger: {
                  id: options.variables.ledgerId,
                  permissions: { push: true, admin: true },
                },
              },
      }),
      useGetLedgerEntryContextQuery: ({
        variables,
        skip,
      }: {
        variables: { ledgerId: string; entryHash: string };
        skip: boolean;
      }) => {
        if (!skip)
          entryReads.push(`${variables.ledgerId} ${variables.entryHash}`);
        return { loading: true, refetch: () => undefined };
      },
      useUpdateLedgerEntrySourceSliceMutation: () => [() => undefined],
    },
    "@/components/keyboard-accessory-bar/use-keyboard-height": {
      useKeyboardHeight: () => 0,
    },
    "@/screens/transaction-detail-screen/selectors/select-entry-gone": {
      isEntryGone: () => false,
    },
    "@/screens/transaction-detail-screen/selectors/select-shown-checksum": {
      isOtherSlice: () => false,
    },
    "@/common/route-ledger": require("../common/route-ledger"),
    "@/common/ledger-access": require("../common/ledger-access"),
    "@/common/graphql-error-codes": require("../common/graphql-error-codes"),
    "./editor-wording": require("../screens/edit-transaction-screen/editor-wording"),
  };
  const load = (file: string): Record<string, any> => {
    const exports: Record<string, any> = {};
    const { outputText } = ts.transpileModule(read(file), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    });
    vm.runInNewContext(outputText, {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    });
    return exports;
  };
  modules["@/common/hooks/use-ledger-access"] = load(
    "common/hooks/use-ledger-access.ts",
  );
  const { LedgerWriteGuard } = load("components/ledger-write-guard.tsx");
  const { EditTransactionScreen } = load(
    "screens/edit-transaction-screen/edit-transaction-screen.tsx",
  );

  return {
    show(next: typeof selection) {
      selection = next;
      entryReads = [];
      const screen = react.createElement(EditTransactionScreen, {});
      const guarded: Node = LedgerWriteGuard({ children: screen });
      if (guarded !== screen) {
        return { state: "guard", props: {}, entryReads };
      }
      const node: Node = EditTransactionScreen({});
      if (node.type === "RouteLedgerUnavailable") {
        return { state: "unavailable", props: { ...node.props }, entryReads };
      }
      // The editor itself, run for the reads it sends.
      if (typeof node.type === "function") node.type(node.props);
      return { state: "editor", props: {}, entryReads };
    },
  };
}

/**
 * `route` resolves `bindRouteLedger` and returns early on a mismatch before it
 * renders `body`; the exported `screen` mounts `route` (passing the `ledger`
 * param) and never `body` directly.
 */
function expectGuardedScreen(args: {
  file: string;
  route: string;
  body: string;
  screen: string;
}): void {
  const source = read(args.file);
  const routeStart = source.search(
    new RegExp(`(?:const|function) ${args.route}\\b`),
  );
  expect(routeStart >= 0).toBe(true);
  const route = source.slice(routeStart);
  const guard = route.indexOf("bindRouteLedger(ledger");
  const mismatch = route.indexOf('binding.status === "mismatch"');
  const body = route.indexOf(`<${args.body}`);
  expect(guard > 0 && mismatch > guard && body > mismatch).toBe(true);
  const screen = source.slice(source.indexOf(args.screen));
  expect(screen.includes(`<${args.route}`)).toBe(true);
  expect(screen.includes(`<${args.body}`)).toBe(false);
  expect(screen.includes("ledger={params.ledger}")).toBe(true);
}
