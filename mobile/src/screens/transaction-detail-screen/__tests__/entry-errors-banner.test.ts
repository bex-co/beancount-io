import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/469: the ledger's error on an entry was drawn on a transaction
// only, so a failed balance opened as its source line and "Edit entry". Runs the
// real screen on a context and an error list, with inert stand-ins for the hooks
// and native components it does not need a value from.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const dir = path.join(__dirname, "..");
const stub: any = new Proxy(function () {}, {
  get: (_target, key) =>
    key === "__esModule"
      ? true
      : key === Symbol.toPrimitive
        ? () => ""
        : key === Symbol.iterator
          ? undefined
          : stub,
  apply: () => stub,
});

const react = {
  useState: (initial: unknown) => [
    typeof initial === "function" ? initial() : initial,
    () => {},
  ],
  useMemo: (make: () => unknown) => make(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => {},
  useRef: (current: unknown) => ({ current }),
  Fragment: "Fragment",
  // A component of the screen's own is drawn in place, as React would.
  createElement: (
    type: unknown,
    props: any,
    ...children: unknown[]
  ): unknown =>
    typeof type === "function" && type !== stub
      ? type(props ?? {})
      : { type, props: props ?? {}, children: children.flat() },
};

let context: Record<string, unknown>;
let errors: unknown[];
let pushed: any[];

const modules: Record<string, unknown> = {
  react,
  "react-native": {
    StyleSheet: { create: (styles: unknown) => styles },
    ScrollView: "ScrollView",
    Text: "Text",
    View: "View",
    Pressable: "Pressable",
    useWindowDimensions: () => ({ fontScale: 1 }),
  },
  "expo-router": {
    Stack: { Screen: "Stack.Screen" },
    // Copied out of the sandbox, whose objects have another prototype.
    useRouter: () => ({
      push: (to: unknown) => pushed.push(JSON.parse(JSON.stringify(to))),
    }),
  },
  "@apollo/client": { useApolloClient: () => stub, useReactiveVar: () => null },
  "@/generated-graphql/graphql": {
    useDeleteLedgerEntrySourceSliceMutation: () => [() => {}],
  },
  "@/common/guest/guest-context": { useGuest: () => null },
  "@/common/route-text": { routeText: (text: string) => text },
  "@/common/hooks": {
    useThemeStyle: (make: (theme: unknown) => unknown) => make({}),
    useToast: () => stub,
  },
  "@/common/hooks/use-translations": {
    useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
  },
  "@/common/hooks/use-ledger-access": {
    useLedgerAccess: () => ({ canWrite: true }),
  },
  "@/common/hooks/use-ledger-errors": { useLedgerErrors: () => ({ errors }) },
  "@/components/ledger-guard": { useLedgerGuard: () => "qa/ledger" },
  "@/screens/transactions-screen/types": {
    isJournalTransaction: (entry: any) => Array.isArray(entry.postings),
  },
  "@/screens/transactions-screen/entry-context/source-text": {
    entrySourceText: (slice: string) => slice,
  },
  "./open-transaction-detail": { selectStashedTransaction: () => null },
  "./use-transaction-context": {
    useTransactionContext: () => ({
      data: { getLedgerEntryContext: context },
      loading: false,
      error: undefined,
    }),
  },
  "./use-removed-state": { useRemovedState: () => false },
  "./components/posting-row": { PostingRow: "PostingRow" },
};
for (const name of [
  "select-entry-errors",
  "select-hero-badges",
  "select-own-entry",
  "select-plugin-copy",
  "select-source-slice",
  "select-transaction-detail",
  "select-transaction-write-actions",
]) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  modules[`./selectors/${name}`] = require(`../selectors/${name}`);
}

const sandbox: Record<string, any> = {
  exports: {},
  React: react,
  require: (id: string) => modules[id] ?? stub,
};
vm.runInNewContext(
  `${
    ts.transpileModule(
      fs.readFileSync(path.join(dir, "transaction-detail-screen.tsx"), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React,
        },
      },
    ).outputText
  }\nexports.Detail = TransactionDetailImpl;`,
  sandbox,
);

function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object" || !("children" in node)) return [];
  const element = node as Node;
  return (match(element) ? [element] : []).concat(
    ...element.children.map((child) => findAll(child, match)),
  );
}
const words = (node: unknown): string[] =>
  findAll(node, (item) => item.type === "Text").map((item) =>
    item.children.join(""),
  );

const SLICE = "2026-12-21 balance Assets:Cash 5.00 USD";
const FAILED = {
  filename: "main.bean",
  lineno: 97,
  message: "Balance failed for Assets:Cash: expected 5.00 USD, got 0 USD",
};
const balance = (meta?: { filename: string; lineno: number }) => ({
  slice: SLICE,
  sha256sum: "sha",
  entry: { directive_type: "Balance", meta },
});
const AT_97 = { filename: "main.bean", lineno: 97 };

/** The page's scrolling part, as drawn for this context and error list. */
function open(entryContext: Record<string, unknown>, ledgerErrors: unknown[]) {
  context = entryContext;
  errors = ledgerErrors;
  pushed = [];
  const pages = findAll(
    sandbox.exports.Detail({ entryHash: "hash" }),
    (node) => node.type === "ScrollView",
  );
  expect(pages.length).toBe(1);
  return pages[0];
}
const banners = (page: Node) =>
  findAll(page, (node) => node.props.testID === "transaction-errors");

describe("the ledger's error on an entry that is not a transaction", () => {
  it("is above the source, which keeps its edit action", () => {
    expect(words(open(balance(AT_97), [FAILED]))).toEqual([
      FAILED.message,
      "transactionErrorOpenFile",
      SLICE,
      "editEntry",
    ]);
  });

  it("opens the file editor at its line", () => {
    const [banner] = banners(open(balance(AT_97), [FAILED]));
    const [action] = findAll(banner, (node) => Boolean(node.props.onPress));
    action.props.onPress();
    expect(pushed).toEqual([
      {
        pathname: "/(app)/ledger-file-editor",
        params: { path: "main.bean", ledger: "qa/ledger", initialLine: "97" },
      },
    ]);
  });

  it("is not drawn when the ledger reports none on the entry's lines", () => {
    for (const list of [[], [{ ...FAILED, lineno: 98 }]]) {
      expect(words(open(balance(AT_97), list))).toEqual([SLICE, "editEntry"]);
    }
  });

  it("is not drawn when the context names no file or line", () => {
    expect(words(open(balance(), [FAILED]))).toEqual([SLICE, "editEntry"]);
  });
});

describe("the ledger's error on a transaction", () => {
  const transaction = {
    slice:
      '2026-12-21 * "Lunch"\n  Assets:Cash  -1 EUR\n  Expenses:Food  2 EUR',
    sha256sum: "sha",
    entry: {
      directive_type: "Transaction",
      date: "2026-12-21",
      flag: "*",
      narration: "Lunch",
      meta: { filename: "main.bean", lineno: 116 },
      postings: [
        { account: "Assets:Cash", units: { number: "-1", currency: "EUR" } },
        { account: "Expenses:Food", units: { number: "2", currency: "EUR" } },
      ],
    },
  };
  const unbalanced = {
    filename: "main.bean",
    lineno: 116,
    message: "Transaction does not balance: residual 1 EUR",
  };

  it("is the same banner, above Money flow", () => {
    const page = open(transaction, [unbalanced]);
    const text = words(page);
    expect(banners(page).length).toBe(1);
    expect(text.slice(text.indexOf(unbalanced.message)).slice(0, 3)).toEqual([
      unbalanced.message,
      "transactionErrorOpenFile",
      "moneyFlow",
    ]);
    expect(banners(open(transaction, [])).length).toBe(0);
  });
});
