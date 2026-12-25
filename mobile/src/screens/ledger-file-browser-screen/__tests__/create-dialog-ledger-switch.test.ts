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
let create: () => Promise<void>;
let include: () => Promise<boolean>;
let toasts: { message: string; type: string }[];
let opened: string[];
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
    TouchableOpacity: "TouchableOpacity",
    useWindowDimensions: () => ({ fontScale: 1 }),
  },
  "expo-router": {
    router: { push: (to: any) => opened.push(to.params.path) },
    useNavigation: () => ({ addListener: () => undefined }),
  },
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
    useToast: () => ({
      showToast: (toast: (typeof toasts)[number]) => {
        toasts.push(toast);
        return () => (toasts = toasts.filter((shown) => shown !== toast));
      },
    }),
  },
  "@/common/hooks/use-ledger-access": {
    useLedgerAccess: () => ({ canWrite: true }),
  },
  "@/common/hooks/use-is-here": { useIsHere: () => () => true },
  "@/common/vars": { ledgerVar: () => ledgerId },
  "@/common/route-text": { routeText: (text: string) => text },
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
        await create();
        return { data: { createLedgerFile: { path: variables.path } } };
      },
      { loading: false },
    ],
    useDeleteLedgerFileMutation: () => [],
  },
  "./include-new-file": {
    canIncludeNewFile: () => true,
    includeInEntryPoint: () => include(),
  },
  "./utils": utils,
  "./folder-list": { FolderList: "FlatList" },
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
  create = async () => undefined;
  include = async () => true;
  toasts = [];
  opened = [];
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

/**
 * w23-routine/485: Files showed nothing while a new file was created, and "+"
 * came back before main.bean was written, when a second Create still did
 * nothing.
 */
describe("Files while a new file is being created", () => {
  const messages = () => toasts.map((toast) => toast.message);
  /** Whether "+" and the empty folder's button are off. */
  const buttonsOff = () => {
    const { tree } = render();
    const empty = find(tree, "FlatList")!.props.ListEmptyComponent as Node;
    return [
      find(tree, "LedgerDrawerHeader")!.props.action.disabled,
      find(empty, "TouchableOpacity")!.props.disabled,
    ];
  };

  it("says so, with both buttons off, until main.bean is written", async () => {
    let written!: (included: boolean) => void;
    include = () => new Promise((resolve) => (written = resolve));
    openDialog().onConfirm("notes.bean");
    expect(messages()).toEqual(["saving"]);
    await settle();
    expect(render().dialog.visible).toBe(false);
    expect(messages()).toEqual(["saving"]);
    expect(buttonsOff()).toEqual([true, true]);
    expect(opened).toEqual([]);

    written(true);
    await settle();
    expect(messages()).toEqual(["ledgerCreateFileSuccess"]);
    expect(buttonsOff()).toEqual([false, false]);
    expect(opened).toEqual(["notes.bean"]);
  });

  const failures: [string, () => void, string][] = [
    [
      "create",
      () => (create = () => Promise.reject(new Error("offline"))),
      "ledgerCreateFileFailed",
    ],
    [
      "include",
      () => (include = async () => false),
      "ledgerCreateFileIncludeFailed",
    ],
  ];
  for (const [step, fail, message] of failures) {
    it(`takes another file after a failed ${step}`, async () => {
      fail();
      openDialog().onConfirm("notes.bean");
      expect(buttonsOff()).toEqual([true, true]);
      await settle();
      expect(messages()).toEqual([message]);
      expect(buttonsOff()).toEqual([false, false]);

      openDialog().onConfirm("more.bean");
      await settle();
      expect(created.map((file) => file.path)).toEqual([
        "notes.bean",
        "more.bean",
      ]);
    });
  }
});
