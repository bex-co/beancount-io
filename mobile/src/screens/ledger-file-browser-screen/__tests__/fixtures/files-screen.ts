import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as utils from "../../utils";

/**
 * The real Files screen over a small hook runtime. Whatever a test does not
 * give is a no-op.
 */
export type Node = {
  type: unknown;
  props: Record<string, any>;
  children: unknown[];
};

type Modules = Record<string, Record<string, unknown>>;

export type Toast = { message: string; type: string; duration?: number };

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

const SCREEN = ts.transpileModule(
  fs.readFileSync(path.join(__dirname, "..", "..", "index.tsx"), "utf8"),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  },
).outputText;

export const find = (node: Node, type: string): Node | undefined =>
  node?.type === type
    ? node
    : (node?.children ?? [])
        .map((child) => find(child as Node, type))
        .find(Boolean);

/** Mounts the screen on `ledger()`, shown while `focused()`. */
export function filesScreen({
  ledger,
  focused = () => true,
  modules,
}: {
  ledger: () => string;
  focused?: () => boolean;
  modules: Modules;
}) {
  slots = [];
  const toasts: { shown: Toast[] } = { shown: [] };
  const opened: string[] = [];
  const base: Modules = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      TouchableOpacity: "TouchableOpacity",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "expo-router": {
      router: { push: (to: any) => opened.push(to.params.path) },
      useNavigation: () => ({ addListener: () => undefined }),
      useFocusEffect: (effect: () => void) => {
        const shown = focused();
        react.useEffect(() => {
          if (shown) effect();
        }, [effect, shown]);
      },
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
        showToast: (toast: Toast) => {
          toasts.shown.push(toast);
          return () =>
            (toasts.shown = toasts.shown.filter((shown) => shown !== toast));
        },
      }),
    },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true }),
    },
    "@/common/hooks/use-is-here": { useIsHere: () => focused },
    "@/common/vars": { ledgerVar: ledger },
    "@/common/route-text": { routeText: (text: string) => text },
    "@/common/haptics": { haptics: inert() },
    "@/common/settle-within": {
      settleWithin: async (promise: Promise<unknown>) => ({
        status: "done",
        value: await promise,
      }),
    },
    "@/components/ledger-guard": { useLedgerGuard: ledger },
    "@/components/text-input-modal": { TextInputModal: "TextInputModal" },
    "@/components/ledger-drawer": { LedgerDrawerHeader: "LedgerDrawerHeader" },
    "./utils": utils,
    "./folder-list": { FolderList: "FlatList" },
  };
  const screen: Record<string, any> = {};
  vm.runInNewContext(SCREEN, {
    exports: screen,
    React: react,
    // The clock of the test, which may change it.
    Date,
    require: (id: string) => inert(modules[id] ?? base[id]),
  });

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
  return {
    render,
    openDialog,
    opened,
    toasts: () => toasts.shown,
    messages: () => toasts.shown.map((toast) => toast.message),
  };
}

export const settle = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));
