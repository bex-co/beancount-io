import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w23-routine/457: a native `Modal` and the ledger drawer are drawn over every
 * screen, so each has to close when a link opens a page. Runs the real
 * components over a small hook runtime, with everything else they use inert.
 */
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const SRC = path.join(__dirname, "..");

let slots: unknown[];
let cursor: number;
/** What the component last passed to `useCloseOnLink`. */
let registered: { visible: boolean; close: () => void };
let closed: number;

const slot = (initial: () => unknown) => {
  const at = cursor++;
  if (!(at in slots)) slots[at] = initial();
  return at;
};
const react = {
  useState: (initial: unknown) => {
    const at = slot(() => initial);
    return [slots[at], (next: unknown) => (slots[at] = next)];
  },
  useRef: (initial: unknown) => slots[slot(() => ({ current: initial }))],
  useMemo: (make: () => unknown) => make(),
  useCallback: (fn: unknown) => fn,
  useEffect: () => undefined,
  createContext: () => ({ Provider: "Provider" }),
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children.flat(),
  }),
};

/** Answers any property read, call or iteration, so a style or a hook is inert. */
const inert: any = new Proxy(() => undefined, {
  apply: () => inert,
  get: (_, key) => {
    if (key === Symbol.iterator) return () => [][Symbol.iterator]();
    if (key === Symbol.toPrimitive) return () => 0;
    return inert;
  },
  set: () => true,
});

function load(file: string, name: string): (props: any) => Node {
  const component: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(SRC, file), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  vm.runInNewContext(source, {
    exports: component,
    React: react,
    require: (id: string) => {
      if (id === "react") return { ...react, default: react, __esModule: true };
      if (id === "@/common/hooks/use-close-on-link") {
        return {
          useCloseOnLink: (visible: boolean, close: () => void) => {
            registered = { visible, close };
          },
        };
      }
      return inert;
    },
  });
  return (props) => {
    cursor = 0;
    return component[name](props);
  };
}

const find = (node: any, matches: (node: Node) => boolean): Node | undefined =>
  !node?.props
    ? undefined
    : matches(node)
      ? node
      : [...node.children, node.props.children]
          .map((child) => find(child, matches))
          .find(Boolean);

beforeEach(() => {
  slots = [];
  closed = 0;
});

describe("an overlay its screen controls", () => {
  const onClose = () => void (closed += 1);
  const holdings = { priced: [], atCostNoPrice: [], notInTotal: [] };
  const cases: [string, string, (shown: boolean) => object][] = [
    [
      "components/valuation-sheet/index.tsx",
      "ValuationSheet",
      (shown) => ({ valuation: shown ? holdings : null, onClose }),
    ],
    [
      "components/text-input-modal/index.tsx",
      "TextInputModal",
      (visible) => ({ visible, onCancel: onClose }),
    ],
    [
      "components/picker/index.tsx",
      "Picker",
      (visible) => ({ visible, items: [], onCancel: onClose }),
    ],
    [
      "components/date-picker-modal/date-picker-modal.tsx",
      "DatePickerModal",
      (isVisible) => ({ isVisible, onCancel: onClose }),
    ],
  ];
  for (const [file, name, props] of cases) {
    it(`${name} closes on a link while it shows, and only then`, () => {
      const render = load(file, name);
      render(props(false));
      expect(registered.visible).toBe(false);
      render(props(true));
      expect(registered.visible).toBe(true);
      registered.close();
      expect(closed).toBe(1);
    });
  }
});

describe("an overlay that keeps its own state", () => {
  it("MenuButton closes its menu on a link", () => {
    const render = load("components/menu-button/index.tsx", "MenuButton");
    const props = { items: [], accessibilityLabel: "More", testID: "more" };
    const tree = render(props);
    expect(registered.visible).toBe(false);
    (slots[0] as { current: unknown }).current = {
      measureInWindow: (at: (...box: number[]) => void) => at(0, 0, 44, 44),
    };
    find(tree, (node) => node.props.testID === "more")!.props.onPress();
    render(props);
    expect(registered.visible).toBe(true);
    registered.close();
    render(props);
    expect(registered.visible).toBe(false);
  });

  it("the ledger drawer closes on a link", () => {
    const render = load(
      "components/ledger-drawer/ledger-drawer-context.tsx",
      "LedgerDrawerProvider",
    );
    const tree = render({ data: {} });
    expect(registered.visible).toBe(false);
    find(tree, (node) => "onOpen" in node.props)!.props.onOpen();
    render({ data: {} });
    expect(registered.visible).toBe(true);
    registered.close();
    render({ data: {} });
    expect(registered.visible).toBe(false);
  });
});

it("every component that draws a native Modal closes it on a link", () => {
  const owners = (fs.readdirSync(SRC, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".tsx") && !file.includes("__tests__"))
    .map((file) => ({
      file,
      source: fs.readFileSync(path.join(SRC, file), "utf8"),
    }))
    .filter(({ source }) => /<(?:Modal|RNDateTimePickerModal)\b/.test(source));
  expect(owners.length >= 5).toBe(true);
  expect(
    owners
      .filter(({ source }) => !source.includes("useCloseOnLink("))
      .map(({ file }) => file),
  ).toEqual([]);
});
