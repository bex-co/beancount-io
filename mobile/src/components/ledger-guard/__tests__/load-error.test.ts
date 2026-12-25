import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { en } from "../../../translations/en";

// w21/295: a ledger list that failed to load read "No ledger selected" with
// Create and Discover, inviting a duplicate ledger on a flaky sign-in.
// w23-routine/366: its Try again then showed no sign the tap was taken, and a
// read that failed again the same way rendered nothing. Renders the guard
// with no ledger selected and the list read stubbed, React stubbed shallowly
// with state kept across renders, and the busy hook's timer and the screen
// reader under the test's control.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let slots: unknown[] = [];
let slot = 0;
const react = {
  Fragment: "Fragment",
  createContext: () => ({ Provider: "Provider" }),
  useContext: () => undefined,
  memo: (component: unknown) => component,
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

let list: { data?: unknown; loading: boolean; error?: unknown } = {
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
  StyleSheet: {
    create: (styles: unknown) => styles,
    absoluteFill: "absoluteFill",
  },
  Text: "Text",
  TouchableOpacity: "TouchableOpacity",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1 }),
};

const retryBusy: Record<string, any> = {};
vm.runInNewContext(
  transpile(path.join(__dirname, "../../../common/hooks/use-retry-busy.ts")),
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
  `${transpile(path.join(__dirname, "..", "ledger-guard.tsx"))}\nexports.LedgerGuardProviderComponent = LedgerGuardProviderComponent;`,
  {
    exports: guard,
    React: react,
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react,
        "react-native": reactNative,
        "expo-router": { useRouter: () => ({ push: () => undefined }) },
        "@/common/theme": {
          useTheme: () => ({ colorTheme: { white: "white", black: "black" } }),
        },
        "@/common/hooks": { useThemeStyle: () => ({}) },
        "@/common/hooks/use-translations": {
          useTranslations: () => ({ t: (key: string) => key }),
        },
        "@/common/hooks/use-retry-busy": retryBusy,
        "@/types/theme-props": {},
        "@expo/vector-icons": { Ionicons: "Ionicons" },
        "@apollo/client": { useReactiveVar: () => null },
        "@/common/vars": { ledgerVar: () => null },
        "@/common/opening-ledger": { useAwaitsLedger: () => false },
        "./ledger-opening": { LedgerOpening: "LedgerOpening" },
        "@/generated-graphql/graphql": {
          useLedgerReadContextQuery: () => ({}),
          useListLedgersQuery: () => ({
            ...list,
            refetch: () => {
              refetches += 1;
              return refetchResult();
            },
          }),
        },
        "@/common/graphql-error-codes": { isLedgerGone: () => false },
        "@/common/ledger-directory/ledger-directory-provider": {
          useOptionalLedgerDirectory: () => null,
        },
        "@/common/guest/guest-context": { useGuest: () => null },
        "@/components/inline-error": { InlineError: "InlineError" },
      };
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);

function render(): Node {
  slot = 0;
  return guard.LedgerGuardProviderComponent({ children: "tabs" });
}
function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (match(el) ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, match)),
  );
}
const byTestID = (tree: Node, testID: string) =>
  findAll(tree, (node) => node.props.testID === testID);
const retryOf = (tree: Node) => byTestID(tree, "ledger-guard-retry")[0];
const spinners = (tree: Node) =>
  findAll(tree, (node) => node.type === "ActivityIndicator");
const texts = (tree: Node): string[] =>
  findAll(tree, (node) => node.type === "Text").flatMap((node) =>
    node.children.filter((child) => typeof child === "string"),
  ) as string[];

const offline = new TypeError("Network request failed");

beforeEach(() => {
  slots = [];
  timers = [];
  announced = [];
  list = { loading: false, error: offline };
  refetches = 0;
  refetchResult = async () => undefined;
});

describe("the ledger guard when the ledger list fails", () => {
  it("shows the failure with Try again and Settings, never Create", () => {
    const tree = render();
    const [failure] = byTestID(tree, "ledger-guard-load-error");
    expect(
      findAll(failure, (node) => node.type === "InlineError")[0].props.message,
    ).toBe("discoveryLoadError");
    expect(texts(retryOf(failure))).toEqual(["discoveryRetry"]);
    expect(byTestID(failure, "ledger-guard-settings").length).toBe(1);
    expect(texts(tree).includes("createLedgerEmptyCreate")).toBe(false);
    expect(en.discoveryLoadError).toBe(
      "Couldn’t load ledgers. Please try again.",
    );
  });

  it("offers Create only when the list loaded empty", () => {
    list = { loading: false, data: { listLedgers: [] } };
    const tree = render();
    expect(byTestID(tree, "ledger-guard-load-error")).toEqual([]);
    expect(texts(tree).includes("createLedgerEmptyCreate")).toBe(true);
  });

  it("is busy while the list is read again, and ignores a second tap", async () => {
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
    // The spinner takes the label's place; the label keeps its room.
    expect(spinners(busy).length).toBe(1);
    expect(texts(busy)).toEqual(["discoveryRetry"]);
  });

  it("ends the busy state when the read fails again, and says so again", async () => {
    refetchResult = async () => {
      throw offline;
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

  it("announces nothing once the list loads", async () => {
    refetchResult = async () => {
      list = { loading: false, data: { listLedgers: [{ id: "alice/books" }] } };
    };
    retryOf(render()).props.onPress();
    await settle();
    expect(byTestID(render(), "ledger-guard-load-error")).toEqual([]);
    fireTimers();
    await settle();
    expect(announced).toEqual([]);
  });
});
