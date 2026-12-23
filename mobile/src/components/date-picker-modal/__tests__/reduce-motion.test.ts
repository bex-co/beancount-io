import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/416: with Reduce Motion on, the date picker still slid up (and
// faded its backdrop in) over 300 ms, because react-native-modal-datetime-
// picker animates its own Modal with Animated.timing and has no duration prop.
// Runs the real DatePickerModal and the real useReduceMotion, then renders the
// props it builds through the library's real iOS sources, so the test also
// fails if a library upgrade stops letting modalStyleIOS / backdropStyleIOS
// override the animated styles.
type Node = { type: any; props: Record<string, any>; children: Node[] };

let reduceMotionEnabled = false;
let slots: unknown[] = [];
let cursor = 0;

class Component {
  props: Record<string, any>;
  constructor(props: Record<string, any>) {
    this.props = props;
  }
  setState() {}
}

const react = {
  Component,
  PureComponent: Component,
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (next: unknown) => (slots[index] = next)];
  },
  useEffect: (effect: () => unknown) => {
    const index = cursor++;
    if (!(index in slots)) {
      slots[index] = true;
      effect();
    }
  },
  createElement: (type: any, props: any, ...children: unknown[]): Node => {
    const merged = { ...(props ?? {}) };
    for (const [key, value] of Object.entries(type?.defaultProps ?? {})) {
      if (merged[key] === undefined) merged[key] = value;
    }
    const kids = children
      .flat()
      .filter((child) => child != null && child !== false) as Node[];
    if (kids.length > 0) merged.children = kids.length === 1 ? kids[0] : kids;
    return { type, props: merged, children: kids };
  },
};
const reactModule = { __esModule: true, default: react, ...react };

// Stands in for the `prop-types` module: every member, call and `.isRequired`
// returns itself, which is all the library's static propTypes need.
const PropTypes: any = new Proxy(() => PropTypes, { get: () => PropTypes });

class AnimatedValue {
  constructor(readonly value: number) {}
  interpolate(config: { outputRange: number[] }) {
    return { interpolation: config.outputRange };
  }
}

const deviceWindow = { width: 390, height: 844 };
const reactNative = {
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(reduceMotionEnabled),
    addEventListener: () => ({ remove() {} }),
  },
  Animated: {
    Value: AnimatedValue,
    View: "Animated.View",
    timing: () => ({ start() {} }),
  },
  Appearance: { getColorScheme: () => "light" },
  DeviceEventEmitter: { addListener: () => ({ remove() {} }) },
  Dimensions: { get: () => deviceWindow },
  Easing: { inOut: () => () => 0, quad: () => 0 },
  Modal: "RNModal",
  Platform: { OS: "ios", isPad: false, isTVOS: false },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
  Text: "Text",
  TouchableHighlight: "TouchableHighlight",
  TouchableWithoutFeedback: "TouchableWithoutFeedback",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1 }),
};

function run(file: string, modules: Record<string, unknown>) {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    fileName: file.endsWith(".js") ? `${file}x` : file,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`unexpected import ${id}`);
      return modules[id];
    },
  });
  return exports;
}

const librarySrc = path.dirname(
  require.resolve("react-native-modal-datetime-picker"),
);
const libraryModal = run(path.join(librarySrc, "Modal.js"), {
  react: reactModule,
  "prop-types": PropTypes,
  "react-native": reactNative,
});
const libraryIOS = run(path.join(librarySrc, "DateTimePickerModal.ios.js"), {
  react: reactModule,
  "prop-types": PropTypes,
  "react-native": reactNative,
  "@react-native-community/datetimepicker": {
    __esModule: true,
    default: "NativeDatePicker",
  },
  "./Modal": libraryModal,
  "./utils": run(path.join(librarySrc, "utils.js"), {
    "react-native": reactNative,
  }),
});

const { DatePickerModal } = run(
  path.join(__dirname, "..", "date-picker-modal.tsx"),
  {
    react: reactModule,
    "react-native": reactNative,
    "react-native-modal-datetime-picker": {
      __esModule: true,
      default: libraryIOS.DateTimePickerModal,
    },
    "@apollo/client": { useReactiveVar: () => "en" },
    "@/common/theme": {
      useTheme: () => ({ colorTheme: { primary: "green" }, name: "light" }),
    },
    "@/common/vars": { localeVar: {} },
    "@/common/hooks/use-close-on-link": { useCloseOnLink: () => undefined },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/hooks/use-reduce-motion": run(
      path.join(__dirname, "../../../common/hooks/use-reduce-motion.ts"),
      { react: reactModule, "react-native": reactNative },
    ),
  },
) as { DatePickerModal: (props: Record<string, unknown>) => Node };

const flatten = (style: unknown): Record<string, any> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatten))
    : ((style as Record<string, any>) ?? {});

// The styles were built inside the vm, whose Object and Array prototypes differ
// from this file's, so compare them as JSON.
const json = (value: unknown) => JSON.stringify(value);

function find(node: Node, match: (node: Node) => boolean): Node | undefined {
  if (match(node)) return node;
  for (const child of node.children) {
    const found = find(child, match);
    if (found) return found;
  }
  return undefined;
}

const date = new Date(2026, 11, 13);

// Callers mount the picker closed, so AccessibilityInfo has answered by the
// time the date row is tapped. Returns what the library puts on screen.
async function openPicker() {
  slots = [];
  cursor = 0;
  DatePickerModal({ isVisible: false, date, onConfirm() {}, onCancel() {} });
  await Promise.resolve();
  await Promise.resolve();
  cursor = 0;
  const element = DatePickerModal({
    isVisible: true,
    mode: "date",
    date,
    onConfirm() {},
    onCancel() {},
  });
  const picker = new element.type(element.props);
  const modalElement = picker.render() as Node;
  const modal = new modalElement.type(modalElement.props);
  const tree = modal.render() as Node;
  const animated = tree.children.flatMap((child) =>
    child.type === "Animated.View" ? [child] : child.children,
  );
  return {
    element,
    tree,
    backdrop: flatten(animated[0].props.style),
    sheet: flatten(animated[1].props.style),
  };
}

describe("DatePickerModal with Reduce Motion (w23-routine/416)", () => {
  afterEach(() => {
    reduceMotionEnabled = false;
  });

  it("shows the sheet and its backdrop at rest when the setting is on", async () => {
    reduceMotionEnabled = true;
    const { backdrop, sheet } = await openPicker();
    expect(json(sheet.transform)).toBe(json([{ translateY: 0 }]));
    expect(backdrop.opacity).toBe(0.4);
  });

  it("slides the sheet up and fades the backdrop in when the setting is off", async () => {
    reduceMotionEnabled = false;
    const { backdrop, sheet } = await openPicker();
    expect(json(sheet.transform)).toBe(
      json([{ translateY: { interpolation: [deviceWindow.height, 0] } }]),
    );
    expect(json(backdrop.opacity)).toBe(json({ interpolation: [0, 0.4] }));
  });

  it("keeps the themed buttons and the selected wheel date either way", async () => {
    for (const enabled of [true, false]) {
      reduceMotionEnabled = enabled;
      const { element, tree } = await openPicker();
      expect(element.props.customConfirmButtonIOS.name).toBe(
        "ThemedConfirmButton",
      );
      expect(element.props.customCancelButtonIOS.name).toBe(
        "ThemedCancelButton",
      );
      const wheel = find(tree, (node) => node.type === "NativeDatePicker");
      expect(wheel?.props.value).toBe(date);
      expect(wheel?.props.display).toBe("spinner");
    }
  });
});
