import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/369: Payee and Narration kept the typed text in local state, and
// only Save or a suggestion handed it to New Transaction, so Back and
// swipe-back dropped it without the "Discard your changes?" every other edit
// screen asks. The real screen runs here with its hooks replaced; the alert
// itself is covered by use-unsaved-changes-guard.test.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const compiled = ts.transpileModule(
  fs.readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8"),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  },
).outputText;

function openScreen(multiline: boolean, initialValue?: string) {
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let stateAt = 0;
  let refAt = 0;
  type Guard = { dirty: boolean; leavingSaved?: { current: boolean } };
  let guard = null as Guard | null;
  const events: string[] = [];
  let tree: Node | undefined;

  const react = {
    createElement: (type: unknown, props: any, ...children: unknown[]) => ({
      type,
      props: props ?? {},
      children: children
        .flat()
        .filter((child) => child != null && child !== false && child !== ""),
    }),
    useMemo: (fn: () => unknown) => fn(),
    useState: (initial: unknown) => {
      const at = stateAt++;
      if (!(at in states)) states[at] = initial;
      return [
        states[at],
        (next: unknown) => {
          states[at] = next;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const at = refAt++;
      refs[at] ??= { current: initial };
      return refs[at];
    },
  };
  const modules: Record<string, unknown> = {
    react: { __esModule: true, default: react, ...react },
    "react-native": {
      View: "View",
      StyleSheet: {
        create: (styles: unknown) => styles,
        flatten: (styles: unknown) => styles,
        hairlineWidth: 1,
      },
      TextInput: "TextInput",
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Text: "Text",
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: "ios" },
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/common/theme": {
      fontSizes: {},
      fontWeights: {},
      headerActionMaxFontSizeMultiplier: 1,
      headerActionStyle: () => ({}),
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/translations": { i18n: { t: (key: string) => key } },
    "expo-router": {
      // What the guard would see at the moment the screen navigates away.
      router: {
        back: () => events.push(`back saved=${guard?.leavingSaved?.current}`),
      },
      Stack: { Screen: "StackScreen" },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      leadingInputTextAlign: () => "left",
      letterSpacing: (n: number) => n,
    },
    "@/common/hooks/use-stack-keyboard-offset": {
      useStackKeyboardOffset: () => 0,
    },
    "@/common/hooks/use-top-on-new-search": {
      useTopOnNewSearch: () => undefined,
    },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: (
        dirty: boolean,
        leavingSaved?: { current: boolean },
      ) => {
        guard = { dirty, leavingSaved };
      },
    },
    "./match-suggestions": require("../match-suggestions"),
    "@/common/clean-free-text": require("../../../common/clean-free-text"),
    "@/common/draft-dirty": require("../../../common/draft-dirty"),
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(compiled, {
    exports,
    React: react,
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
      return modules[id];
    },
  });

  const props = {
    headerTitle: multiline ? "Narration" : "Payee",
    multiline,
    initialValue,
    suggestions: ["Corner Bakery Downtown"],
    onSave: (value: string) => events.push(`save ${value}`),
  };
  // Whether Back would ask; null when the screen set up no guard at all.
  const render = (): boolean | null => {
    stateAt = 0;
    refAt = 0;
    guard = null;
    tree = exports.TextInputScreen(props);
    // Set by the screen through the hook stand-in, which TS cannot see.
    const set = guard as Guard | null;
    return set === null ? null : set.dirty;
  };
  const find = (match: (node: Node) => boolean): Node => {
    const walk = (node: unknown): Node | undefined => {
      if (!node || typeof node !== "object") return undefined;
      const el = node as Node;
      if (match(el)) return el;
      for (const child of el.children ?? []) {
        const found = walk(child);
        if (found) return found;
      }
      return undefined;
    };
    const found = walk(tree);
    if (!found) throw new Error("element not rendered");
    return found;
  };
  render();

  const field = () => find((el) => el.type === "TextInput").props;

  return {
    events,
    asks: render,
    field,
    type: (text: string) => {
      field().onChangeText(text);
      return render();
    },
    // What React Native passes to onSubmitEditing when Return is pressed.
    pressReturn: (text: string) => {
      field().onSubmitEditing({ nativeEvent: { text } });
    },
    save: () => {
      find((el) => el.type === "StackScreen")
        .props.options.headerRight()
        .props.onPress();
    },
    pick: (suggestion: string) => {
      find(
        (el) =>
          el.type === "Pressable" && el.props.accessibilityLabel === suggestion,
      ).props.onPress();
    },
  };
}

for (const [screen, multiline] of [
  ["Payee", false],
  ["Narration", true],
] as const) {
  describe(`Back from ${screen}`, () => {
    it("asks once text is typed", () => {
      const field = openScreen(multiline);
      expect(field.asks()).toBe(false);
      expect(field.type("Corner Bakery")).toBe(true);
      expect(openScreen(multiline, "Rent").type("Rent for May")).toBe(true);
      expect(openScreen(multiline, "Rent").type("")).toBe(true);
    });

    it("leaves untouched without asking", () => {
      expect(openScreen(multiline).asks()).toBe(false);
      expect(openScreen(multiline, "Rent").asks()).toBe(false);
    });

    it("leaves without asking when the text is as it started once trimmed", () => {
      const field = openScreen(multiline, "Rent");
      expect(field.type("Rent ")).toBe(false);
      expect(field.type("Ren")).toBe(true);
      expect(field.type("Rent")).toBe(false);
      expect(openScreen(multiline).type("  ")).toBe(false);
    });

    it("does not ask on the Back that Save or a suggestion makes", () => {
      const saved = openScreen(multiline);
      expect(saved.type("Lunch ")).toBe(true);
      saved.save();
      expect(saved.events).toEqual(["save Lunch", "back saved=true"]);

      const picked = openScreen(multiline);
      expect(picked.type("corner")).toBe(true);
      picked.pick("Corner Bakery Downtown");
      expect(picked.events).toEqual([
        "save Corner Bakery Downtown",
        "back saved=true",
      ]);
    });
  });
}

// w23-routine/502: the Pinyin keyboard shows U+2006 between the syllables of a
// word being typed, and Save before one was chosen wrote it into the ledger.
for (const [screen, multiline] of [
  ["Payee", false],
  ["Narration", true],
] as const) {
  describe(`A Pinyin word typed in ${screen}`, () => {
    // Any other value ends the word being typed (w23-routine/501).
    it("stays in the field exactly as the keyboard sends it", () => {
      const screen = openScreen(multiline);
      for (const text of ["k", "ka", "ka\u2006f", "ka\u2006fei", "咖啡"]) {
        expect(screen.type(text)).toBe(true);
        expect(screen.field().value).toBe(text);
      }
      screen.save();
      expect(screen.events).toEqual(["save 咖啡", "back saved=true"]);
    });

    it("is saved without the gaps, and finds suggestions before a word is chosen", () => {
      const saved = openScreen(multiline);
      saved.type("al\u2006di");
      saved.save();
      expect(saved.events).toEqual(["save aldi", "back saved=true"]);

      const picked = openScreen(multiline);
      picked.type("ba\u2006ker");
      picked.pick("Corner Bakery Downtown");
      expect(picked.events[0]).toBe("save Corner Bakery Downtown");
    });

    it("saved earlier with a gap opens as it is and leaves without asking", () => {
      const screen = openScreen(multiline, "al\u2006di");
      expect(screen.field().value).toBe("al\u2006di");
      expect(screen.asks()).toBe(false);
    });
  });
}

// w23-routine/394: Return on Payee only hid the keyboard, so the typed payee
// stayed on the screen until the header Save. It now saves like Save does, as
// New File's Return does (w21/990).
describe("Return", () => {
  it("on Payee saves the cleaned text and leaves without asking", () => {
    const payee = openScreen(false);
    expect(payee.field().returnKeyType).toBe("done");
    expect(payee.type("qa-return ")).toBe(true);
    payee.pressReturn("qa-return ");
    expect(payee.events).toEqual(["save qa-return", "back saved=true"]);
  });

  it("on Payee saves the field's text even before the last letter re-renders", () => {
    const payee = openScreen(false);
    payee.type("qa-retur");
    payee.pressReturn("qa-return");
    expect(payee.events).toEqual(["save qa-return", "back saved=true"]);
  });

  it("on Narration is left to type a line break", () => {
    const narration = openScreen(true);
    expect(narration.field().returnKeyType).toBe(undefined);
    expect(narration.field().onSubmitEditing).toBe(undefined);
    expect(narration.type("Lunch\nwith the team")).toBe(true);
    expect(narration.events).toEqual([]);
  });
});
