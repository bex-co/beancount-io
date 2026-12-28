import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as routeLedger from "../../common/route-ledger";

// w23-routine/366: the write guard's Try again re-read the permissions with
// no sign the tap was taken, and a read that failed again the same way
// rendered nothing. Renders the guard on a failed permission read with the
// shared busy hook, React stubbed shallowly with state kept across renders.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let slots: unknown[] = [];
let slot = 0;
const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => {
    const i = slot++;
    if (!(i in slots)) slots[i] = value;
    return [
      slots[i],
      (next: unknown) => {
        slots[i] = next;
      },
    ];
  },
  useRef: (current: unknown) => {
    const i = slot++;
    if (!(i in slots)) slots[i] = { current };
    return slots[i];
  },
  useEffect: () => undefined,
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};

let timers: (() => void)[] = [];
let announced: string[] = [];
const fireTimers = () => {
  const due = timers;
  timers = [];
  due.forEach((fire) => fire());
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

let access: { canWrite: boolean; loading: boolean; error?: unknown } = {
  canWrite: false,
  loading: false,
};
let refetches = 0;
let refetchResult: () => Promise<unknown> = async () => undefined;

const transpile = (file: string) =>
  ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

const reactNative = {
  AccessibilityInfo: {
    announceForAccessibility: (text: string) => announced.push(text),
  },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1 }),
};

const retryBusy: Record<string, any> = {};
vm.runInNewContext(
  transpile(path.join(__dirname, "../../common/hooks/use-retry-busy.ts")),
  {
    exports: retryBusy,
    setTimeout: (fire: () => void) => timers.push(fire),
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react,
        "react-native": reactNative,
      };
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);

const guard: Record<string, any> = {};
vm.runInNewContext(
  transpile(path.join(__dirname, "..", "ledger-write-guard.tsx")),
  {
    exports: guard,
    React: react,
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react,
        "react-native": reactNative,
        "expo-router": {
          Stack: { Screen: "Stack.Screen" },
          useRouter: () => ({ canGoBack: () => false }),
        },
        "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
        "@apollo/client": { useReactiveVar: (read: () => unknown) => read() },
        "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
        "@/common/opening-ledger": { useAwaitsLedger: () => false },
        "@/common/route-ledger": routeLedger,
        "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
        "@/common/vars": { ledgerVar: () => "alice/books" },
        "@/common/graphql-error-codes": { isLedgerGone: () => false },
        "@/common/hooks/use-ledger-access": {
          useLedgerAccess: () => ({
            ...access,
            refetch: () => {
              refetches += 1;
              return refetchResult();
            },
          }),
        },
        "@/common/hooks/use-retry-busy": retryBusy,
        "@/common/hooks/use-translations": {
          useTranslations: () => ({ t: (key: string) => key }),
        },
        "@/common/theme": {
          useTheme: () => ({ colorTheme: { primary: "green" } }),
        },
        "@/components/loading-tile": { LoadingTile: "LoadingTile" },
        "@/components/stack-back-button": { StackBackButton: "Back" },
      };
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);

function render(): Node {
  slot = 0;
  return guard.LedgerWriteGuard({ children: "screen" });
}
function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (match(el) ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, match)),
  );
}
const retryOf = (tree: Node) =>
  findAll(tree, (node) => node.props.testID === "ledger-write-guard-retry")[0];
const spinners = (tree: Node) =>
  findAll(tree, (node) => node.type === "ActivityIndicator");

const offline = { networkError: new TypeError("Network request failed") };

beforeEach(() => {
  slots = [];
  timers = [];
  announced = [];
  access = { canWrite: false, loading: false, error: offline };
  refetches = 0;
  refetchResult = async () => undefined;
});

describe("LedgerWriteGuard's Try again", () => {
  it("is busy while the permission read is on its way, and ignores a second tap", async () => {
    refetchResult = () => new Promise(() => undefined);
    const idle = retryOf(render());
    expect(idle.props.disabled).toBe(false);
    expect(spinners(idle)).toEqual([]);
    idle.props.onPress();
    idle.props.onPress();
    await settle();
    expect(refetches).toBe(1);
    const busy = retryOf(render());
    expect(busy.props.disabled).toBe(true);
    expect({ ...busy.props.accessibilityState }).toEqual({
      busy: true,
      disabled: true,
    });
    expect(spinners(busy).length).toBe(1);
  });

  it("ends the busy state when the read fails again, and says so again", async () => {
    refetchResult = async () => {
      throw offline.networkError;
    };
    retryOf(render()).props.onPress();
    await settle();
    expect(retryOf(render()).props.disabled).toBe(true);
    expect(announced).toEqual([]);
    fireTimers();
    await settle();
    const after = retryOf(render());
    expect(after.props.disabled).toBe(false);
    expect(spinners(after)).toEqual([]);
    expect(announced).toEqual(["discoveryLoadError"]);
  });

  it("lets a writer through and announces nothing once the read answers", async () => {
    refetchResult = async () => {
      access = { canWrite: true, loading: false };
    };
    retryOf(render()).props.onPress();
    await settle();
    expect(render() as unknown).toBe("screen");
    fireTimers();
    await settle();
    expect(announced).toEqual([]);
  });
});
