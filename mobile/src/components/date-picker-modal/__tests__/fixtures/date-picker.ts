import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { getFormatDate } from "../../../../common/format-util";

/**
 * Runs the real DatePickerModal and the real useReduceMotion, then renders the
 * props it builds through the library's real iOS sources, so a test on it also
 * fails if a library upgrade stops drawing what those props ask for.
 */
export type Node = { type: any; props: Record<string, any>; children: Node[] };

/** The phone's settings, as the component's hooks report them. */
export const phone = { reduceMotion: false, calendar: "gregory" };

let slots: unknown[] = [];
let cursor = 0;

class Component {
  props: Record<string, any>;
  constructor(props: Record<string, any>) {
    this.props = props;
  }
  state: Record<string, any> = {};
  setState(next: Record<string, any>) {
    this.state = { ...this.state, ...next };
  }
}

const react = {
  Component,
  Fragment: "Fragment",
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

export const deviceWindow = { width: 390, height: 844 };
const reactNative = {
  AccessibilityInfo: {
    isReduceMotionEnabled: () => Promise.resolve(phone.reduceMotion),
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

const nativePicker = { __esModule: true, default: "NativeDatePicker" };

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
  "@react-native-community/datetimepicker": nativePicker,
  "./Modal": libraryModal,
  "./utils": run(path.join(librarySrc, "utils.js"), {
    "react-native": reactNative,
  }),
});

const { DatePickerModal } = run(
  path.join(__dirname, "../..", "date-picker-modal.tsx"),
  {
    react: reactModule,
    "react-native": reactNative,
    "react-native-modal-datetime-picker": {
      __esModule: true,
      default: libraryIOS.DateTimePickerModal,
    },
    "@react-native-community/datetimepicker": nativePicker,
    "expo-localization": {
      useCalendars: () => [{ calendar: phone.calendar }],
    },
    "@apollo/client": { useReactiveVar: () => "en" },
    "@/common/format-util": { getFormatDate },
    "@/common/theme": {
      useTheme: () => ({ colorTheme: { primary: "green" }, name: "light" }),
    },
    "@/common/vars": { localeVar: {} },
    "@/common/hooks/use-close-on-link": { useCloseOnLink: () => undefined },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/hooks/use-reduce-motion": run(
      path.join(__dirname, "../../../../common/hooks/use-reduce-motion.ts"),
      { react: reactModule, "react-native": reactNative },
    ),
  },
) as { DatePickerModal: (props: Record<string, unknown>) => Node };

export const flatten = (style: unknown): Record<string, any> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatten))
    : ((style as Record<string, any>) ?? {});

// The styles were built inside the vm, whose Object and Array prototypes differ
// from this file's, so compare them as JSON.
export const json = (value: unknown) => JSON.stringify(value);

export function find(
  node: Node,
  match: (node: Node) => boolean,
): Node | undefined {
  if (match(node)) return node;
  for (const child of node.children) {
    const found = find(child, match);
    if (found) return found;
  }
  return undefined;
}

export const date = new Date(2026, 11, 13);

// Callers mount the picker closed, so AccessibilityInfo has answered by the
// time the date row is tapped. Returns what the library puts on screen;
// `redraw` is that again, after the wheel was turned.
export async function openPicker(props: Record<string, unknown> = {}) {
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
    ...props,
  });
  const picker = new element.type(element.props);
  const redraw = (): Node => {
    const modalElement = picker.render() as Node;
    return new modalElement.type(modalElement.props).render();
  };
  const tree = redraw();
  const animated = tree.children.flatMap((child) =>
    child.type === "Animated.View" ? [child] : child.children,
  );
  return {
    element,
    tree,
    redraw,
    backdrop: flatten(animated[0].props.style),
    sheet: flatten(animated[1].props.style),
  };
}
