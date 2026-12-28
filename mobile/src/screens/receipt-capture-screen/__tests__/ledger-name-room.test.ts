import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import * as dynamicType from "../../../common/theme/dynamic-type";
import * as typography from "../../../common/theme/typography";

/**
 * w23-routine/570: Scan Receipt draws the ledger's name in one place over every
 * state, and the states that are all text were centered with no regard for it.
 * At AX2 a two-line name lay over "Here's what we read", a six-line one over
 * the camera's explanation. They now start below the name when centering would
 * reach it, and what still does not fit scrolls above the buttons.
 */
const DIR = "screens/receipt-capture-screen/";
const INSETS = { top: 47, bottom: 34 };
const SCREEN = 844;

const reactNative = {
  AccessibilityInfo: {
    announceForAccessibility: () => undefined,
    isScreenReaderEnabled: () => Promise.resolve(false),
  },
  ActivityIndicator: "ActivityIndicator",
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  Image: "Image",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  StyleSheet: { create: (styles: unknown) => styles },
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ fontScale: 1.941 }),
};
const shared = {
  "react-native": reactNative,
  "react-native-safe-area-context": { useSafeAreaInsets: () => INSETS },
  "react-native-reanimated": {
    __esModule: true,
    default: { View: "Animated.View" },
    FadeIn: { duration: () => undefined },
    FadeInDown: { duration: () => undefined },
  },
  "@/common/hooks/use-translations": {
    useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
  },
  "@/common/theme": { ...dynamicType, ...typography, durations: {} },
};

const flat = (style: unknown): Record<string, any> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : ((style as Record<string, any>) ?? {});
const ofType = (type: string) => (node: Node) => node.type === type;

describe("a state of Scan Receipt that is all text", () => {
  type Item = { size: number; grow: number; shrink: number; min: number };
  const item = (style: Record<string, any>, size: number): Item => ({
    size: Math.max(style.flexBasis ?? size, style.minHeight ?? 0),
    grow: style.flexGrow ?? 0,
    shrink: style.flexShrink ?? 0,
    min: style.minHeight ?? 0,
  });

  /** The heights Yoga gives a column's children in `room`, minimums held. */
  function column(items: Item[], room: number): number[] {
    const sizes = items.map(({ size }) => size);
    const free = new Set(items.keys());
    for (;;) {
      const left = room - sizes.reduce((sum, size) => sum + size, 0);
      const weight = (i: number) =>
        left > 0 ? items[i]!.grow : items[i]!.shrink * sizes[i]!;
      const total = [...free].reduce((sum, i) => sum + weight(i), 0);
      if (total === 0 || Math.abs(left) < 0.01) return sizes;
      for (const i of [...free]) {
        const size = sizes[i]! + (left * weight(i)) / total;
        sizes[i] = Math.max(size, items[i]!.min);
        if (size < items[i]!.min) free.delete(i);
      }
    }
  }

  /** Where a state's text and buttons land under a name that ends at `top`. */
  function layOut(top: number, textHeight: number, buttonsHeight: number) {
    const modules = shared;
    const file = `${DIR}centered-state.tsx`;
    const text = loadScreen({ file, component: "CenteredText", modules });
    const state = loadScreen({ file, component: "CenteredState", modules });
    const gap = 20;
    const page = state.render({
      top,
      gap,
      children: [text.render({ children: ["text"] }), { type: "buttons" }],
    }) as Node;
    const [above, content, below] = page.children as Node[];
    const [scroll] = content!.children.flat() as Node[];
    const { paddingTop } = flat(page.props.style);
    const [aboveHeight, contentHeight] = column(
      [
        item(flat(above!.props.style), 0),
        item(
          flat(content!.props.style),
          textHeight + flat(content!.props.style).gap + buttonsHeight,
        ),
        item(flat(below!.props.style), 0),
      ],
      SCREEN - paddingTop,
    );
    const [textShown] = column(
      [
        item(flat(scroll!.props.style), textHeight),
        { size: gap + buttonsHeight, grow: 0, shrink: 0, min: 0 },
      ],
      contentHeight!,
    );
    expect(scroll!.type).toBe("ScrollView");
    const textTop = paddingTop + aboveHeight!;
    return {
      textTop: Math.round(textTop),
      textShown: Math.round(textShown!),
      buttonsEnd: Math.round(textTop + textShown! + gap + buttonsHeight),
    };
  }

  it("is centered on the whole screen while that clears the name", () => {
    // The permission page at the default size: (844 - 300) / 2.
    expect(layOut(160, 180, 100)).toEqual({
      textTop: 272,
      textShown: 180,
      buttonsEnd: 572,
    });
    // The name's height does not move it.
    expect(layOut(240, 180, 100).textTop).toBe(272);
  });

  it("starts below a name that centering would reach", () => {
    expect(layOut(340, 180, 200)).toEqual({
      textTop: 340,
      textShown: 180,
      buttonsEnd: 740,
    });
  });

  it("scrolls its text, and keeps its buttons on screen, without the room", () => {
    const { textTop, textShown, buttonsEnd } = layOut(340, 300, 240);
    expect(textTop).toBe(340);
    expect(buttonsEnd).toBe(SCREEN - INSETS.bottom - 16);
    expect(textShown).toBe(buttonsEnd - 340 - 20 - 240);
  });
});

describe("every state of Scan Receipt that is all text", () => {
  const STATE = "CenteredState";
  const TEXT = "CenteredText";
  const views = {
    ...shared,
    "./centered-state": { CenteredState: STATE, CenteredText: TEXT },
  };
  const preview = (status: string) => {
    const view = loadScreen({
      file: `${DIR}preview-view.tsx`,
      component: "PreviewView",
      modules: views,
    });
    view.render({
      status,
      contentTop: 331,
      shot: { uri: "file:///r.jpg" },
      errorMessage: "failed",
      reveal: { payee: "Cafe", amount: "$1,234.50", date: "Dec 20" },
      onRetry: () => undefined,
      onSeePlans: () => undefined,
    });
    return view;
  };
  const denied = () => {
    const view = loadScreen({
      file: `${DIR}camera-view.tsx`,
      component: "CameraView",
      modules: {
        ...views,
        "expo-camera": {
          useCameraPermissions: () => [{ granted: false, canAskAgain: false }],
        },
      },
      real: ["./chrome", "./receipt-utils"],
    });
    view.render({ contentTop: 331 });
    return view;
  };
  const reveal = () => {
    const view = loadScreen({
      file: `${DIR}reveal-view.tsx`,
      component: "RevealView",
      modules: views,
    });
    view.render({ ...preview("revealed").find(isReveal).props });
    return view;
  };
  const isReveal = (node: Node) => "payee" in node.props;

  for (const [name, open, buttons] of [
    ["the permission page", denied, 3],
    ["uploading", () => preview("uploading"), 1],
    ["parsing", () => preview("parsing"), 1],
    ["an error", () => preview("error"), 4],
    ["the result", reveal, 0],
  ] as const) {
    it(`${name} is laid out below the ledger's name`, () => {
      const view = open();
      const state = view.find(ofType(STATE));
      expect(state.props.top).toBe(331);
      const text = view.find(ofType(TEXT), state);
      const pressed = view.findAll(ofType("Pressable"));
      expect(pressed.length).toBe(buttons);
      // The buttons stand outside the part that scrolls, all else is in it.
      expect(view.findAll(ofType("Pressable"), text)).toEqual([]);
      expect(view.findAll(ofType("Pressable"), state).length).toBe(buttons);
      // Nor does the spinner: iOS draws it past its box, where it was cut off.
      expect(view.findAll(ofType("ActivityIndicator"), text)).toEqual([]);
      const texts = view.findAll(ofType("Text")).length;
      expect(view.findAll(ofType("Text"), text).length).toBe(texts - buttons);
      expect(texts > buttons).toBe(true);
    });
  }
});

describe("the ledger's name on Scan Receipt", () => {
  it("keeps its place, lets taps through and says where it ends", () => {
    const workflow = { phase: { kind: "idle" } as Record<string, unknown> };
    const screen = loadScreen({
      file: `${DIR}receipt-capture-screen.tsx`,
      component: "ReceiptCaptureScreenImpl",
      modules: {
        ...shared,
        "@/components/form-ledger-name": { FormLedgerName: "FormLedgerName" },
        "@/common/hooks/use-ledger-read-context": {
          useLedgerReadContext: () => ({ primaryCurrency: "USD" }),
        },
        "@/common/hooks/use-route-params": { useRouteParams: () => ({}) },
        "./camera-view": { CameraView: "CameraView" },
        "./preview-view": { PreviewView: "PreviewView" },
        "./use-receipt-workflow": { useReceiptWorkflow: () => workflow },
      },
      real: ["./chrome", "./receipt-utils"],
    });
    const name = () =>
      screen.find((node) =>
        node.children.some(
          (child) => (child as Node)?.type === "FormLedgerName",
        ),
      );
    screen.render();
    // Below the status bar and the camera's row of controls.
    expect(flat(name().props.style).top).toBe(47 + 12 + 48 + 12);
    name().props.onLayout({ nativeEvent: { layout: { height: 212 } } });
    screen.render();
    const camera = screen.find(ofType("CameraView"));
    expect(camera.props.contentTop).toBe(119 + 212);

    camera.props.onCapture({ uri: "file:///r.jpg", mimeType: "image/jpeg" });
    for (const phase of [
      { kind: "idle" },
      { kind: "uploading", percent: 40 },
      { kind: "parsing" },
      { kind: "error", message: "parse_failed" },
      { kind: "parsed", payee: "Cafe", amount: 1234.5, date: "2026-12-20" },
    ]) {
      workflow.phase = phase;
      screen.render();
      expect(screen.find(ofType("PreviewView")).props.contentTop).toBe(331);
      expect(flat(name().props.style).top).toBe(119);
      expect(name().props.pointerEvents).toBe("none");
      expect(screen.findAll(ofType("FormLedgerName")).length).toBe(1);
    }
  });
});
