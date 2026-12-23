import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as utils from "../utils";

/**
 * w23-routine/457: New Ledger File stayed up when a link switched ledgers, and
 * Create then wrote the file into the ledger the link named. Runs the real
 * screen over a small hook runtime.
 */
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let ledgerId: string;
let created: { ledgerId: string; path: string }[];
let listings: ((entries: unknown[]) => void)[];
let slots: unknown[];
let cursor: number;
let effects: (() => void)[];

const changed = (before: unknown[] | undefined, after?: unknown[]) =>
  !before || !after || after.some((dep, i) => !Object.is(dep, before[i]));
const memo = (make: () => unknown, deps?: unknown[]) => {
  const at = cursor++;
  const held = slots[at] as { deps?: unknown[]; value: unknown } | undefined;
  if (!held || changed(held.deps, deps)) slots[at] = { deps, value: make() };
  return (slots[at] as { value: unknown }).value;
};
const react = {
  useState: (initial: any) => {
    const at = cursor++;
    if (!(at in slots)) {
      slots[at] = typeof initial === "function" ? initial() : initial;
    }
    const set = (next: any) =>
      (slots[at] = typeof next === "function" ? next(slots[at]) : next);
    return [slots[at], set];
  },
  useRef: (initial: unknown) => memo(() => ({ current: initial }), []),
  useMemo: memo,
  useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
  useEffect: (effect: () => void, deps?: unknown[]) => {
    const at = cursor++;
    if (changed(slots[at] as unknown[] | undefined, deps)) effects.push(effect);
    slots[at] = deps;
  },
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children.flat(),
  }),
};

/** A module whose every export is a no-op, except those given. */
const inert = (given: Record<string, unknown> = {}) =>
  new Proxy(given, {
    get: (target, key) =>
      key in target ? target[key as string] : () => undefined,
  });

const modules: Record<string, Record<string, unknown>> = {
  react,
  "react-native": {
    StyleSheet: { create: (styles: unknown) => styles },
    useWindowDimensions: () => ({ fontScale: 1 }),
  },
  "expo-router": { useNavigation: () => ({ addListener: () => undefined }) },
  "@apollo/client": {
    useApolloClient: () => ({
      query: () =>
        new Promise((resolve) =>
          listings.push((getLedgerDirContent) =>
            resolve({ data: { getLedgerDirContent } }),
          ),
        ),
    }),
  },
  "@/common/theme": {
    relaxLineHeights: (styles: unknown) => styles,
    useTheme: () => ({ colorTheme: {} }),
  },
  "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
  "@/common/hooks/use-translations": {
    useTranslations: () => ({ t: (key: string) => key }),
  },
  "@/common/hooks/use-toast": {
    useToast: () => ({ showToast: () => undefined }),
  },
  "@/common/hooks/use-ledger-access": {
    useLedgerAccess: () => ({ canWrite: true }),
  },
  "@/common/hooks/use-is-here": { useIsHere: () => () => false },
  "@/common/haptics": { haptics: inert() },
  "@/common/settle-within": {
    settleWithin: async (promise: Promise<unknown>) => ({
      status: "done",
      value: await promise,
    }),
  },
  "@/components/ledger-guard": { useLedgerGuard: () => ledgerId },
  "@/components/text-input-modal": { TextInputModal: "TextInputModal" },
  "@/components/ledger-drawer": { LedgerDrawerHeader: "LedgerDrawerHeader" },
  "@/generated-graphql/graphql": {
    useGetLedgerDirContentQuery: () => ({
      data: {
        getLedgerDirContent: [
          { name: "2026", path: "2026", type: "dir", size: 0, sha: "d" },
        ],
      },
      loading: false,
    }),
    useCreateLedgerFileMutation: () => [
      async ({ variables }: { variables: (typeof created)[number] }) => {
        created.push({ ledgerId: variables.ledgerId, path: variables.path });
        return { data: { createLedgerFile: { path: variables.path } } };
      },
      { loading: false },
    ],
    useDeleteLedgerFileMutation: () => [],
    useUpdateLedgerFileMutation: () => [],
  },
  "./utils": utils,
};

const screen: Record<string, any> = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText,
  {
    exports: screen,
    React: react,
    require: (id: string) => inert(modules[id]),
  },
);

const find = (node: Node, type: string): Node | undefined =>
  node?.type === type
    ? node
    : (node?.children ?? [])
        .map((child) => find(child as Node, type))
        .find(Boolean);
/** Renders once and gives the dialog as drawn, before any effect has run. */
const render = () => {
  cursor = 0;
  effects = [];
  const tree = screen.LedgerFileBrowserScreen() as Node;
  effects.forEach((effect) => effect());
  return { tree, dialog: find(tree, "TextInputModal")!.props };
};
const openDialog = () => {
  find(render().tree, "LedgerDrawerHeader")!.props.action.onPress();
  return render().dialog;
};
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  ledgerId = "alice/books";
  created = [];
  listings = [];
  slots = [];
});

describe("New Ledger File when the ledger changes under it", () => {
  it("creates the file in the ledger it was opened on", async () => {
    const dialog = openDialog();
    expect(dialog.visible).toBe(true);
    dialog.onConfirm("notes.bean");
    await settle();
    expect(created).toEqual([{ ledgerId: "alice/books", path: "notes.bean" }]);
  });

  it("is gone as soon as the other ledger shows, and does not come back", () => {
    openDialog();
    ledgerId = "bob/taxes";
    expect(render().dialog.visible).toBe(false);
    ledgerId = "alice/books";
    expect(render().dialog.visible).toBe(false);
  });

  it("creates nothing when the folder lookup ends after the switch", async () => {
    openDialog().onConfirm("2026/notes.bean");
    await settle();
    expect(render().dialog.busy).toBe(true);
    ledgerId = "bob/taxes";
    render();
    listings.shift()!([]);
    await settle();
    expect(created).toEqual([]);
    expect(render().dialog.busy).toBe(false);
  });
});
