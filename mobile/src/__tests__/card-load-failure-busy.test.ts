import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w21/936: "Try again" showed no progress, and a refetch that failed the same way
// rendered nothing, so offline the tap looked dead. Renders the tile with the
// shared busy hook (w23-routine/366), React stubbed shallowly with state kept
// across renders, and the hook's timer and the screen reader under the test's
// control.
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

let timers: { ms: number; fire: () => void }[] = [];
let announced: string[] = [];
const fireTimers = () => {
  const due = timers;
  timers = [];
  due.forEach((timer) => timer.fire());
};
const settle = () => new Promise((resolve) => setImmediate(resolve));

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
  StyleSheet: { create: (styles: unknown) => styles },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1 }),
};

const retryBusy: Record<string, any> = {};
vm.runInNewContext(
  transpile(path.join(__dirname, "../common/hooks/use-retry-busy.ts")),
  {
    exports: retryBusy,
    setTimeout: (fire: () => void, ms: number) => timers.push({ ms, fire }),
    require: (id: string) =>
      ({ react, "react-native": reactNative })[id] ??
      (() => {
        throw new Error(`Unexpected dependency ${id}`);
      })(),
  },
);

const tile: Record<string, any> = {};
vm.runInNewContext(
  transpile(path.join(__dirname, "../components/card-load-failure/index.tsx")),
  {
    exports: tile,
    React: react,
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react,
        "react-native": reactNative,
        "@/common/theme": {
          useTheme: () => ({ colorTheme: { primary: "green" } }),
          fontSizes: { md: 16 },
          gutter: 16,
        },
        "@/common/hooks/use-theme-style": {
          useThemeStyle: () => ({}),
        },
        "@/common/hooks/use-retry-busy": retryBusy,
        "@/common/hooks/use-translations": {
          useTranslations: () => ({ t: (key: string) => key }),
        },
        "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
        "@/types/theme-props": {},
      };
      if (id in modules) return modules[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);

function render(props: Record<string, unknown>): Node {
  slot = 0;
  return tile.CardLoadFailure(props);
}
function findAll(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return (el.type === type ? [el] : []).concat(
    ...(el.children ?? []).map((child) => findAll(child, type)),
  );
}
const button = (tree: Node) => findAll(tree, "Pressable")[0];

beforeEach(() => {
  slots = [];
  timers = [];
  announced = [];
});

describe("CardLoadFailure's retry", () => {
  it("is busy until the retry settles, and ignores taps meanwhile", async () => {
    let retries = 0;
    let land: () => void = () => undefined;
    const onRetry = () => {
      retries += 1;
      return new Promise<void>((resolve) => {
        land = resolve;
      });
    };
    button(render({ onRetry })).props.onPress();
    button(render({ onRetry })).props.onPress();
    await settle();
    expect(retries).toBe(1);
    const busy = button(render({ onRetry }));
    expect(busy.props.disabled).toBe(true);
    expect({ ...busy.props.accessibilityState }).toEqual({
      busy: true,
      disabled: true,
    });
    expect(findAll(busy, "ActivityIndicator").length).toBe(1);
    // The least time has passed; the retry has not landed.
    fireTimers();
    await settle();
    expect(button(render({ onRetry })).props.disabled).toBe(true);
    land();
    await settle();
    expect(button(render({ onRetry })).props.disabled).toBe(false);
  });

  it("shows the busy state for at least a moment when the retry fails at once", async () => {
    const onRetry = () => Promise.reject(new Error("Network request failed"));
    button(render({ onRetry })).props.onPress();
    await settle();
    expect(button(render({ onRetry })).props.disabled).toBe(true);
    expect(timers.map((timer) => timer.ms)).toEqual([600]);
    fireTimers();
    await settle();
    const idle = button(render({ onRetry }));
    expect(idle.props.disabled).toBe(false);
    expect(findAll(idle, "ActivityIndicator")).toEqual([]);
  });

  it("announces the failure again when it is still there afterwards", async () => {
    const onRetry = () => undefined;
    button(render({ onRetry })).props.onPress();
    await settle();
    fireTimers();
    await settle();
    expect(announced).toEqual(["ledgerLoadError"]);
    button(
      render({ onRetry, message: "Couldn't load the budget." }),
    ).props.onPress();
    await settle();
    fireTimers();
    await settle();
    expect(announced).toEqual(["ledgerLoadError", "Couldn't load the budget."]);
  });

  it("reads Try again, or what the button does instead", () => {
    const label = (props: Record<string, unknown>) =>
      findAll(button(render(props)), "Text")[0].children;
    expect(label({ onRetry: () => undefined })).toEqual(["discoveryRetry"]);
    expect(
      label({ onRetry: () => undefined, retryLabel: "Clear account filter" }),
    ).toEqual(["Clear account filter"]);
  });
});
