import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";
import * as connectionTone from "../connection-tone";
import { createConnectionTestGate } from "../connection-test-gate";

// Executes the real ServerSettingsScreen body, as welcome-actions-layout does
// for Welcome. Only native hosts, the shared Button and the server-URL
// plumbing are substituted; assertions read the rendered props of the actual
// Test connection / Save row.
type Node = {
  type: string;
  props: Record<string, any>;
  children: (Node | string)[];
};
let fontScale = 1;
// State a render starts from, by the order of the screen's useState calls.
let stateCalls = 0;
let forcedState: Record<number, unknown> = {};
// What saving and restoring do, and how often the screen went back.
let changeServer: () => Promise<void> = async () => {};
let backCalls = 0;
const react = {
  createElement(type: any, props: any, ...children: any[]) {
    return typeof type === "function"
      ? type({ ...props, children })
      : { type, props: props ?? {}, children: children.flat().filter(Boolean) };
  },
};
function loadServerSettings(): any {
  const exports = {};
  const file = path.join(__dirname, "..", "server-settings-screen.tsx");
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  vm.runInNewContext(source, {
    exports,
    React: react,
    require(id: string) {
      if (id === "react")
        return {
          useCallback: (fn: unknown) => fn,
          useState: (initial: unknown) => {
            const index = stateCalls++;
            return [
              index in forcedState
                ? forcedState[index]
                : typeof initial === "function"
                  ? initial()
                  : initial,
              // Kept for the next render.
              (value: unknown) => {
                forcedState[index] = value;
              },
            ];
          },
        };
      if (id === "react-native")
        return {
          KeyboardAvoidingView: "KeyboardAvoidingView",
          Platform: { OS: "ios" },
          ScrollView: "ScrollView",
          StyleSheet: { create: (styles: unknown) => styles },
          Text: "Text",
          TextInput: "TextInput",
          View: "View",
          useWindowDimensions: () => ({ fontScale }),
        };
      if (id === "expo-router")
        return {
          Stack: { Screen: "StackScreen" },
          router: { back: () => (backCalls += 1) },
        };
      if (id === "react-native-safe-area-context")
        return { SafeAreaView: "SafeAreaView" };
      if (id === "@apollo/client")
        return { useReactiveVar: (read: () => unknown) => read() };
      if (id === "@/common/theme")
        return {
          prefersStackedLayout: dynamicType.prefersStackedLayout,
          useTheme: () => ({ colorTheme: {} }),
        };
      if (id === "@/common/content-column") return { contentColumn: {} };
      if (id === "@/common/hooks/use-translations")
        return { useTranslations: () => ({ t: (key: string) => key }) };
      if (id === "@/common/server-url")
        return {
          defaultRuntimeServerUrl: () => "https://beancount.io/",
          testServerConnection: async () => ({ kind: "connected" }),
          validateServerUrl: (url: string) => ({ ok: true, url }),
        };
      if (id === "@/common/server-url-actions")
        return {
          restoreDefaultServerUrl: () => changeServer(),
          selectServerUrl: () => changeServer(),
        };
      if (id === "@/common/vars/server-url")
        return { serverUrlOverrideVar: () => null };
      if (id === "@/components/button") return { Button: "Button" };
      if (id === "@/components/pressable-scale")
        return { PressableScale: "PressableScale" };
      if (id === "./connection-test-gate") return { createConnectionTestGate };
      if (id === "./connection-tone") return connectionTone;
      if (id === "@/common/hooks/use-focused-field-in-view")
        return { useFocusedFieldInView: () => ({}) };
      if (id === "@/common/hooks/use-stack-keyboard-offset")
        return { useStackKeyboardOffset: () => 0 };
      if (id === "@/components/inline-error")
        return { InlineError: "InlineError" };
      throw new Error(`Unexpected dependency: ${id}`);
    },
  });
  return exports;
}
const { ServerSettingsScreen } = loadServerSettings();
const flattenStyle = (style: any): any =>
  Object.assign({}, ...[style].flat().filter(Boolean));
const find = (node: Node, match: (n: Node) => boolean): Node[] => [
  ...(match(node) ? [node] : []),
  ...node.children.flatMap((child) =>
    typeof child === "object" ? find(child, match) : [],
  ),
];
function render(scale: number) {
  fontScale = scale;
  stateCalls = 0;
  const tree: Node = ServerSettingsScreen();
  const row = find(tree, (n) =>
    n.children.some(
      (c) =>
        typeof c === "object" && c.props.testID === "test-server-connection",
    ),
  )[0];
  const buttons = row.children as Node[];
  return { tree, row, buttons };
}

// Reported as iOS Dynamic Type: large, xxLarge, xxxLarge (the largest ordinary
// size), then AX1, AX2 and AX5.
const ORDINARY = [1, 1.235, 1.353];
const ACCESSIBILITY = [1.786, 2.143, 3.571];

describe("Server settings actions at every text size", () => {
  afterEach(() => {
    fontScale = 1;
  });

  it("renders Test connection and Save, in that order, with their full labels", () => {
    for (const scale of [...ORDINARY, ...ACCESSIBILITY]) {
      const { buttons } = render(scale);
      expect(buttons.map((b) => b.props.testID)).toEqual([
        "test-server-connection",
        "save-server-url",
      ]);
      expect(buttons.map((b) => b.props.type)).toEqual(["outline", "primary"]);
      expect(buttons.map((b) => b.children)).toEqual([
        ["testConnection"],
        ["save"],
      ]);
    }
  });

  it("keeps the side-by-side row at ordinary text sizes", () => {
    for (const scale of ORDINARY) {
      const { row, buttons } = render(scale);
      expect(flattenStyle(row.props.style).flexDirection).toBe("row");
      for (const button of buttons)
        expect(flattenStyle(button.props.style).flex).toBe(1);
    }
  });

  // w23-routine/423: at AX2 in Russian each half was 169 pt wide on a 390 pt
  // phone, too narrow for "подключение" at 34 pt, so iOS broke "Проверить
  // подключение" inside both words.
  it("stacks full-width actions at accessibility text sizes", () => {
    for (const scale of ACCESSIBILITY) {
      const { row, buttons } = render(scale);
      expect(flattenStyle(row.props.style).flexDirection).toBe("column");
      // `flex: 1` in a column would split its height instead of letting each
      // button size to its label.
      for (const button of buttons)
        expect(flattenStyle(button.props.style).flex).toBe(undefined);
    }
  });

  it("gives the row a new node when it stacks or unstacks, and only then", () => {
    const [large, xxxl, ax1, ax2, restored] = [1, 1.353, 1.786, 2.143, 1].map(
      (scale) => render(scale).row.props.key,
    );
    expect(typeof large).toBe("string");
    expect(xxxl).toBe(large);
    expect(ax1).not.toEqual(xxxl);
    expect(ax2).toBe(ax1);
    expect(restored).toBe(large);
  });

  it("keeps the URL field outside the row, so a band change keeps its text", () => {
    const { tree, row } = render(2.143);
    const input = find(tree, (n) => n.props.testID === "server-url-input");
    expect(input.length).toBe(1);
    expect(find(row, (n) => n.type === "TextInput").length).toBe(0);
  });
});

// w23-routine/424: after a live text-size change the screen's own texts kept
// the measurement of the old size: they clipped at the right edge after a rise
// to AX2 and left tall gaps after a drop to large. iOS reuses a kept Text's
// measurement, so each one remounts on the text size (422 did the same for the
// tab header's title).
describe("Server settings texts across a live text-size change", () => {
  // The third useState is the last connection result. A server that names
  // another address draws the two conditional texts as well: "Use this
  // address" and the advisory under a failed test.
  const MISMATCH = {
    kind: "incompatible",
    detail: { reason: "mismatch", canonicalUrl: "https://ledger.example.com/" },
  };
  const textsAt = (scale: number): Node[] => {
    forcedState = { 2: MISMATCH };
    return find(render(scale).tree, (n) => n.type === "Text");
  };
  const keysAt = (scale: number) => textsAt(scale).map((n) => n.props.key);
  const titleAt = (scale: number) =>
    textsAt(scale).filter((n) => n.children[0] === "serverSettings");

  afterEach(() => {
    forcedState = {};
  });

  it("draws every text of the screen, the conditional ones included", () => {
    expect(textsAt(1).map((n) => n.children)).toEqual([
      ["serverSettings"],
      ["serverSettingsDescription"],
      ["serverUrl"],
      ["serverUrlHelper"],
      ["serverUseCanonical"],
      ["serverConnectionAdvisory"],
      ["restoreDefaultServer"],
    ]);
  });

  it("remounts each text at a new size and restores it on the way back", () => {
    const [large, xxxl, ax1, ax2, restored] = [1, 1.353, 1.786, 2.143, 1].map(
      keysAt,
    );
    for (const key of large) expect(typeof key).toBe("string");
    expect(new Set(large).size).toBe(large.length);
    for (const next of [xxxl, ax1, ax2]) {
      large.forEach((key, i) => expect(next[i]).not.toEqual(key));
    }
    ax1.forEach((key, i) => expect(ax2[i]).not.toEqual(key));
    expect(restored).toEqual(large);
  });

  it("keeps each text mounted while the size stays", () => {
    expect(keysAt(2.143)).toEqual(keysAt(2.143));
  });

  // At AX2 (51 pt) "Servereinstellungen" (de) and "Serverinstellingen" (nl)
  // are wider than the 350 pt column of a 390 pt phone, so iOS broke them
  // inside the word. On one line the title shrinks to fit instead: German
  // needs about 74%.
  it("keeps the title on one line, shrinking it to fit", () => {
    for (const scale of [1, 1.353, 1.786, 2.143]) {
      const titles = titleAt(scale);
      expect(titles.length).toBe(1);
      const { props } = titles[0];
      expect(props.numberOfLines).toBe(1);
      expect(props.adjustsFontSizeToFit).toBe(true);
      // Low enough for German, not so low that a title turns small.
      const floor = props.minimumFontScale;
      expect(floor > 0.5 && floor < 0.74).toBe(true);
    }
  });
});

describe("Server settings while the server changes", () => {
  const byId = (testID: string): Node =>
    find(render(1).tree, (n) => n.props.testID === testID)[0];
  const errors = () =>
    find(render(1).tree, (n) => n.type === "InlineError").map(
      (n) => n.props.message,
    );
  // The handlers start their work with `void`, so an error they do not catch
  // is an unhandled rejection; collect those while a press settles.
  let unhandled: unknown[] = [];
  const press = async (testID: string) => {
    const saved = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", (reason) => unhandled.push(reason));
    try {
      byId(testID).props.onPress();
      const loadingAtOnce = byId("save-server-url").props.loading;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return loadingAtOnce;
    } finally {
      process.removeAllListeners("unhandledRejection");
      for (const listener of saved) process.on("unhandledRejection", listener);
    }
  };
  const fail = async () => {
    throw new Error("storage unavailable");
  };

  beforeEach(() => {
    forcedState = {};
    backCalls = 0;
    unhandled = [];
  });

  afterEach(() => {
    forcedState = {};
    changeServer = async () => {};
  });

  it("says a save failed, offers Save again and stays on the screen", async () => {
    changeServer = fail;
    expect(await press("save-server-url")).toBe(true);
    expect(byId("save-server-url").props.loading).toBe(false);
    expect(byId("test-server-connection").props.disabled).toBe(false);
    expect(errors()).toEqual(["saveFailed"]);
    expect(unhandled).toEqual([]);
    expect(backCalls).toBe(0);
  });

  it("says restoring the default failed and offers both actions again", async () => {
    changeServer = fail;
    expect(await press("restore-default-server")).toBe(true);
    expect(byId("save-server-url").props.loading).toBe(false);
    expect(byId("restore-default-server").props.disabled).toBe(false);
    expect(errors()).toEqual(["saveFailed"]);
    expect(unhandled).toEqual([]);
    expect(backCalls).toBe(0);
  });

  it("drops the failure once the address is edited or a retry works", async () => {
    changeServer = fail;
    await press("save-server-url");
    byId("server-url-input").props.onChangeText("https://ledger.example.com/");
    expect(errors()).toEqual([]);

    await press("restore-default-server");
    expect(errors()).toEqual(["saveFailed"]);
    changeServer = async () => {};
    await press("restore-default-server");
    expect(errors()).toEqual([]);
  });

  it("goes back once after a save succeeds", async () => {
    expect(await press("save-server-url")).toBe(true);
    expect(byId("save-server-url").props.loading).toBe(false);
    expect(backCalls).toBe(1);
  });
});
