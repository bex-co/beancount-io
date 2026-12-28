import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as routeLedger from "../../common/route-ledger";

// w23-routine/393: the selected ledger deleted elsewhere while New or Edit
// Transaction was open. The write guard said "Couldn't load ledgers" with a
// Try again that could never succeed, and the header kept the unmounted
// form's title, Cancel and Done, so Done still sent the hidden draft. Renders
// the guard with React stubbed shallowly and the real `isLedgerGone`.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => [value, () => undefined],
  useRef: (current: unknown) => ({ current }),
  useEffect: () => undefined,
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};

const transpile = (file: string) =>
  ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

const load = (file: string, modules: Record<string, unknown>) => {
  const exports: Record<string, any> = {};
  vm.runInNewContext(transpile(file), {
    exports,
    React: react,
    setTimeout,
    require: (id: string) => {
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  });
  return exports;
};

const reactNative = {
  AccessibilityInfo: { announceForAccessibility: () => undefined },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1 }),
};

/** The route's params: a link's form names its ledger. */
let params: { ledger?: string } = {};
let canGoBack = true;
let went: string[] = [];
let access: { canWrite: boolean; loading: boolean; error?: unknown } = {
  canWrite: false,
  loading: false,
};

const guard = load(path.join(__dirname, "..", "ledger-write-guard.tsx"), {
  react,
  "react-native": reactNative,
  "expo-router": {
    Stack: { Screen: "Stack.Screen" },
    useRouter: () => ({
      canGoBack: () => canGoBack,
      back: () => went.push("back"),
      replace: (href: string) => went.push(href),
    }),
  },
  "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
  "@apollo/client": { useReactiveVar: (read: () => unknown) => read() },
  "@/common/hooks/use-route-params": { useRouteParams: () => params },
  "@/common/opening-ledger": { useAwaitsLedger: () => false },
  "@/common/route-ledger": routeLedger,
  "@/common/rtl": { LEADING_TEXT_ALIGN: "leading-sentinel" },
  "@/common/vars": { ledgerVar: () => "alice/books" },
  "@/common/graphql-error-codes": load(
    path.join(__dirname, "../../common/graphql-error-codes.ts"),
    {},
  ),
  "@/common/hooks/use-ledger-access": {
    useLedgerAccess: () => ({ ...access, refetch: async () => undefined }),
  },
  "@/common/hooks/use-retry-busy": load(
    path.join(__dirname, "../../common/hooks/use-retry-busy.ts"),
    { react, "react-native": reactNative },
  ),
  "@/common/hooks/use-translations": {
    useTranslations: () => ({ t: (key: string) => key }),
  },
  "@/common/theme": {
    useTheme: () => ({ colorTheme: { primary: "green" } }),
  },
  "@/components/loading-tile": { LoadingTile: "LoadingTile" },
  "@/components/stack-back-button": { StackBackButton: "StackBackButton" },
});

const render = (): Node => guard.LedgerWriteGuard({ children: "screen" });
function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (match(el) ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, match)),
  );
}
const texts = (tree: Node) =>
  findAll(tree, (node) => node.type === "Text").flatMap((node) =>
    node.children.filter((child) => typeof child === "string"),
  );
const retryOf = (tree: Node): Node | undefined =>
  findAll(tree, (node) => node.props.testID === "ledger-write-guard-retry")[0];
const headerOf = (tree: Node) =>
  findAll(tree, (node) => node.type === "Stack.Screen")[0].props.options;

// Production's answer for a ledger that no longer exists.
const gone = {
  graphQLErrors: [
    {
      message: "Ledger not found",
      extensions: { code: "NOT_FOUND", reason: "relationship_denied" },
    },
  ],
};
const offline = { networkError: new TypeError("Network request failed") };

describe("LedgerWriteGuard on a ledger that is gone", () => {
  it("says the ledger is no longer available, as the tabs do, with no Try again", () => {
    access = { canWrite: false, loading: false, error: gone };
    const tree = render();
    expect(texts(tree).slice(0, 2)).toEqual([
      "ledgerGoneTitle",
      "ledgerGoneMessage",
    ]);
    expect(texts(tree).includes("discoveryLoadError")).toBe(false);
    expect(retryOf(tree)).toBe(undefined);
    // Browse ledgers and Back still lead out.
    expect(texts(tree).includes("discoveryTitle")).toBe(true);
    expect(
      findAll(tree, (node) => node.props.testID === "ledger-write-guard-back")
        .length,
    ).toBe(1);
  });

  it("keeps Couldn't load ledgers and Try again for a read that got no answer", () => {
    access = { canWrite: false, loading: false, error: offline };
    const tree = render();
    expect(texts(tree).includes("discoveryLoadError")).toBe(true);
    expect(texts(tree).includes("ledgerGoneTitle")).toBe(false);
    expect(retryOf(tree)).not.toBe(undefined);
  });

  it("keeps the read-only copy for a ledger that answers without push", () => {
    access = { canWrite: false, loading: false };
    const tree = render();
    expect(texts(tree).includes("ledgerReadOnly")).toBe(true);
    expect(retryOf(tree)).toBe(undefined);
  });
});

describe("LedgerWriteGuard's header while it blocks", () => {
  for (const [state, value] of [
    ["gone", { canWrite: false, loading: false, error: gone }],
    ["failed", { canWrite: false, loading: false, error: offline }],
    ["read-only", { canWrite: false, loading: false }],
    ["loading", { canWrite: false, loading: true }],
  ] as const) {
    it(`clears the hidden form's title, Cancel and Done or Save (${state})`, () => {
      access = value;
      const options = headerOf(render());
      expect(options.title).toBe("ledger");
      // Set and undefined, so the form's own headerTitle is cleared.
      expect("headerTitle" in options).toBe(true);
      expect(options.headerTitle).toBe(undefined);
      expect(options.headerRight()).toBe(null);
      const back = options.headerLeft({ tintColor: "black" });
      expect(back.type).toBe("StackBackButton");
      expect(back.props.label).toBe("back");
      expect(back.props.onPress).toBe(undefined);
    });
  }

  it("lets a writer straight through, leaving the form's header alone", () => {
    access = { canWrite: true, loading: false };
    expect(render() as unknown).toBe("screen");
  });
});

// w21/872: Scan Receipt is a full-screen modal with no header, Cancel or swipe.
// Opened by a link it cannot go back yet as the guard first renders, and no
// later render followed until the ledger was read (w23-routine/532).
describe("LedgerWriteGuard's ways out", () => {
  const press = (tree: Node, id: string) =>
    findAll(tree, (node) => node.props.testID === id)[0].props.onPress();

  for (const [state, value, browse] of [
    ["gone", { canWrite: false, loading: false, error: gone }, true],
    ["failed", { canWrite: false, loading: false, error: offline }, true],
    ["read-only", { canWrite: false, loading: false }, true],
    ["loading", { canWrite: false, loading: true }, false],
  ] as const) {
    it(`always has Back, and Browse ledgers once there is a refusal (${state})`, () => {
      access = value;
      canGoBack = false;
      const tree = render();
      expect(texts(tree).includes("back")).toBe(true);
      expect(texts(tree).includes("discoveryTitle")).toBe(browse);
      canGoBack = true;
      went = [];
      press(tree, "ledger-write-guard-back");
      expect(went).toEqual(["back"]);
    });
  }

  it("goes to the tabs when there is nothing behind it", () => {
    access = { canWrite: false, loading: false };
    canGoBack = false;
    went = [];
    press(render(), "ledger-write-guard-back");
    canGoBack = true;
    expect(went).toEqual(["/(app)/(tabs)"]);
  });
});

// w23-routine/524: the form a link opens for a ledger that is not selected.
describe("LedgerWriteGuard on a form for another ledger", () => {
  for (const [state, value] of [
    ["writable", { canWrite: true, loading: false }],
    ["read-only", { canWrite: false, loading: false }],
    ["gone", { canWrite: false, loading: false, error: gone }],
    ["not read", { canWrite: false, loading: false, error: offline }],
    ["still being read", { canWrite: false, loading: true }],
  ] as const) {
    it(`says so, and nothing about the selected ledger (${state})`, () => {
      access = value;
      params = { ledger: "bob/taxes" };
      const tree = render();
      params = {};
      expect(texts(tree)).toEqual([
        "formLedgerNotSelected",
        "discoveryTitle",
        "back",
      ]);
      expect(headerOf(tree).headerRight()).toBe(null);
    });
  }

  it("lets the form through on the ledger it names", () => {
    access = { canWrite: true, loading: false };
    params = { ledger: "Alice/books" };
    expect(render() as unknown).toBe("screen");
    params = {};
  });
});

// w23-routine/527: in Persian each of these lines started at the left edge.
describe("LedgerWriteGuard's lines", () => {
  for (const [state, value, ledger] of [
    ["another ledger", { canWrite: true, loading: false }, "bob/taxes"],
    ["gone", { canWrite: false, loading: false, error: gone }, undefined],
    ["failed", { canWrite: false, loading: false, error: offline }, undefined],
    ["read-only", { canWrite: false, loading: false }, undefined],
  ] as const) {
    it(`start at the layout's leading edge (${state})`, () => {
      access = value;
      params = { ledger };
      const tree = render();
      params = {};
      const lines = findAll(
        tree,
        (node) =>
          // Try again is as wide as its words, in a row that starts there.
          node.type === "Text" && node.children[0] !== "discoveryRetry",
      );
      expect(lines.length).toBe(state === "gone" ? 4 : 3);
      for (const line of lines) {
        expect(line.props.style.textAlign).toBe("leading-sentinel");
      }
    });
  }
});
