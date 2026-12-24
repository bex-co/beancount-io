import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  brokenLabels,
  drawnText,
  loadAccountText,
} from "../../common/__tests__/fixtures/account-text";
import * as spacing from "../../common/theme/spacing";
import * as typography from "../../common/theme/typography";

// Screen options are shallow-merged per route, so the unavailable state
// replacing a detail body inherits whatever header actions that body set.
// Executes the real component and merges its options over a body's, the way
// React Navigation does.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const element = (type: unknown, props: any, ...children: unknown[]): Node => ({
  type,
  props: props ?? {},
  children,
});
const accountText = loadAccountText({ createElement: element });
const react = {
  // `AccountText` renders in place, so the tree holds the Text it draws.
  createElement: (type: unknown, props: any, ...children: unknown[]): Node =>
    type === accountText.AccountText
      ? accountText.AccountText({ ...props })
      : element(type, props, ...children),
};

let wentBack = 0;

function loadComponent(): (props: {
  title: string;
  message: string | { account: string; format: (path: string) => string };
}) => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "route-ledger-unavailable.tsx"),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const modules: Record<string, unknown> = {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Pressable: "Pressable",
      Text: "Text",
      useWindowDimensions: () => ({ fontScale: 1 }),
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      useRouter: () => ({
        back: () => {
          wentBack += 1;
        },
      }),
    },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/theme": { ...spacing, ...typography },
    "@/components/account-text": accountText,
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.RouteLedgerUnavailable;
}

function find(node: Node, type: string): Node | undefined {
  if (node.type === type) return node;
  for (const child of node.children) {
    if (child && typeof child === "object") {
      const found = find(child as Node, type);
      if (found) return found;
    }
  }
  return undefined;
}

describe("RouteLedgerUnavailable header options", () => {
  const RouteLedgerUnavailable = loadComponent();
  const options = find(
    RouteLedgerUnavailable({ title: "Transaction", message: "Unavailable" }),
    "Stack.Screen",
  )!.props.options;

  it("removes the replaced body's header actions", () => {
    let shared = 0;
    const bodyOptions = {
      title: "Transaction",
      headerRight: () => {
        shared += 1;
        return "MenuButton";
      },
    };
    const merged = { ...bodyOptions, ...options };

    expect(merged.title).toBe("Transaction");
    expect(merged.headerRight()).toBe(null);
    expect(shared).toBe(0);
  });

  it("leaves the native Back control to the navigator", () => {
    expect("headerLeft" in options).toBe(false);
    expect("headerBackVisible" in options).toBe(false);
  });
});

// w23-routine/459: account detail names the account the ledger does not have.
describe("RouteLedgerUnavailable's message", () => {
  const RouteLedgerUnavailable = loadComponent();
  const messageOf = (node: Node) => find(node, "Text")!;

  it("draws a sentence as it is", () => {
    const text = messageOf(
      RouteLedgerUnavailable({ title: "Transaction", message: "Unavailable" }),
    );
    expect(drawnText(text)).toBe("Unavailable");
  });

  it("wraps an account in its sentence at the colons, and reads it plain", () => {
    const tree = RouteLedgerUnavailable({
      title: "Nope",
      message: {
        account: "Assets:Bank:Nope",
        format: (path) => `No account named ${path} in this ledger.`,
      },
    });
    const text = messageOf(tree);
    expect(drawnText(text)).toBe(
      "No account named Assets:\u200BBank:\u200BNope in this ledger.",
    );
    expect(text.props.accessibilityLabel).toBe(
      "No account named Assets:Bank:Nope in this ledger.",
    );
    expect(brokenLabels(tree)).toEqual([]);
  });
});

// w23-routine/472: Back was a bare Text, so it took taps on the word alone.
describe("RouteLedgerUnavailable's Back", () => {
  const RouteLedgerUnavailable = loadComponent();
  const link = find(
    RouteLedgerUnavailable({ title: "Transaction", message: "Unavailable" }),
    "Pressable",
  )!;

  it("takes taps in a box of at least 44 by 44 pt, however short the word", () => {
    const { paddingVertical, paddingHorizontal } = link.props.style;
    // A line of text is at least as tall as its type.
    const line = find(link, "Text")!.props.style.fontSize;
    expect(line + paddingVertical * 2 >= spacing.iconActionSize).toBe(true);
    expect(paddingHorizontal * 2 >= spacing.iconActionSize).toBe(true);
  });

  it("is a button named by its word, and goes back", () => {
    expect(link.props.accessibilityRole).toBe("button");
    expect(drawnText(find(link, "Text")!)).toBe("back");
    link.props.onPress();
    expect(wentBack).toBe(1);
  });
});
