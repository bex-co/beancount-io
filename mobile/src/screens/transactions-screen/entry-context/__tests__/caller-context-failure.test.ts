import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/355: when transaction detail's context read failed, Entry Context
// sent a read of its own and drew the numbers it had just loaded under "Showing
// cached numbers — they may be out of date", the screen's failure. Edit and
// Delete stayed gone, because only the screen's read carries the checksum, and
// nothing offered to retry it.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react: Record<string, unknown> = {
  Fragment: "Fragment",
  useState: (value: unknown) => [value, () => undefined],
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};
react.default = react;
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

const labels: Record<string, string> = {
  journalEntryContext: "Entry Context",
  staleDataNotice: "Showing cached numbers — they may be out of date",
};

const context = {
  entry: { meta: { filename: "main.bean", lineno: 79 } },
  slice: '2026-08-22 * "CITY BUS"',
  sha256sum: "abc123",
  balances_before: {},
  balances_after: {},
};

/** Variables of every read Entry Context starts itself. */
let ownReads: unknown[] = [];

function loadEntryContext(): (props: Record<string, unknown>) => Node {
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      ScrollView: "ScrollView",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@/common/accessibility": { disclosureAccessibility: () => ({}) },
    "@/common/theme": { fonts: stub, fontSizes: stub, fontWeights: stub },
    "@/common/hooks": {
      useTheme: () => ({ colorTheme: stub }),
      useThemeStyle: (fn: any) => fn(stub),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => labels[key] ?? key }),
    },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left", LTR_SOURCE: {} },
    // The fallback read answers: the screen's own read failed, this one did
    // not, as on the simulator.
    "@/generated-graphql/graphql": {
      useGetLedgerEntryContextQuery: (options: {
        variables: unknown;
        skip?: boolean;
      }) => {
        if (options.skip) return { loading: false, refetch: async () => {} };
        ownReads.push(options.variables);
        return {
          data: { getLedgerEntryContext: context },
          loading: false,
          refetch: async () => {},
        };
      },
    },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "./source-text": {
      entryLocationLabel: (file: string, line: number) => `${file}:${line}`,
      entrySourceText: (slice: string) => slice,
    },
    "./format-entry-balances": { formatEntryBalances: () => [] },
    "./balance-section": { BalanceSection: "BalanceSection" },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(source, {
    exports,
    require: (id: string) => (id in modules ? modules[id] : stub),
  });
  return exports.EntryContext;
}

function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}

function textsOf(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object") return [];
  return ((node as Node).children ?? []).flatMap(textsOf);
}

const EntryContext = loadEntryContext();
const render = (props: Record<string, unknown>): Node => {
  ownReads = [];
  return EntryContext({
    // What the screen passed before w23-routine/355, so a revert still reads.
    entry: { entry_hash: "hash-1" },
    ledgerId: "qa/ledger",
    onRetryContext: () => undefined,
    ...props,
  });
};

describe("Entry Context when the screen's context read failed", () => {
  it("starts no read of its own and shows the failure tile, not numbers under a stale note", () => {
    const tree = render({ contextError: new Error("Network request failed") });
    expect(ownReads).toEqual([]);
    const tiles = findAll(tree, "CardLoadFailure");
    expect(tiles.length).toBe(1);
    expect(textsOf(tree).includes(labels.staleDataNotice)).toBe(false);
    expect(textsOf(tree).includes("main.bean:79")).toBe(false);
    // Lined up with the section titles: the screen's column already insets it.
    expect(tiles[0].props.flush).toBe(true);
  });

  it("has Try again re-read the screen's context, busy until that read settles", async () => {
    let retries = 0;
    let settle: () => void = () => undefined;
    const read = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const tree = render({
      contextError: new Error("Network request failed"),
      onRetryContext: () => {
        retries += 1;
        return read;
      },
    });
    const tile = findAll(tree, "CardLoadFailure")[0];
    const pending = tile.props.onRetry();
    expect(retries).toBe(1);
    // The tile waits on what the retry returns: the read itself.
    expect(pending).toBe(read);
    settle();
    await pending;
    expect(ownReads).toEqual([]);
  });
});

describe("Entry Context with the screen's context", () => {
  it("notes cached numbers only when that same read failed over them", () => {
    const tree = render({
      contextData: context,
      contextError: new Error("Network request failed"),
    });
    expect(findAll(tree, "CardLoadFailure")).toEqual([]);
    expect(textsOf(tree).includes(labels.staleDataNotice)).toBe(true);
    const header = findAll(tree, "TouchableOpacity")[0];
    expect(header.props.accessibilityValue.text).toBe(
      `main.bean:79, ${labels.staleDataNotice}`,
    );
  });

  it("shows fresh numbers without the note", () => {
    const tree = render({ contextData: context });
    expect(textsOf(tree).includes(labels.staleDataNotice)).toBe(false);
    expect(textsOf(tree).includes("main.bean:79")).toBe(true);
    expect(
      findAll(tree, "TouchableOpacity")[0].props.accessibilityValue.text,
    ).toBe("main.bean:79");
    expect(ownReads).toEqual([]);
  });

  it("shows the skeleton while the screen's read is first loading, reading nothing itself", () => {
    const tree = render({ contextLoading: true });
    expect(findAll(tree, "LoadingTile").length > 0).toBe(true);
    expect(findAll(tree, "CardLoadFailure")).toEqual([]);
    expect(ownReads).toEqual([]);
  });
});
