import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";
import { space } from "../../../common/theme/spacing";

// Executes the real ReferralScreen and verifies that:
// - fixed lineHeight on styles.summary relaxes above 1x fontScale (AX2) while
//   keeping lineHeight: 26 at default 1x scale,
// - styles.title sets textAlign: "center" so wrapped localized titles stay centered,
// - styles.copyBtn applies vertical padding so enlarged Copy / Persian کپی labels
//   keep clear vertical breathing room inside shareLinkContainer (w23-routine/313).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;

const react = {
  Fragment: "Fragment",
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat(Infinity)
      .filter((child) => child != null && child !== false),
  }),
  useMemo: <T>(factory: () => T): T => factory(),
};

function load(): () => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "referral-screen.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const theme = {
    white: "#fff",
    primary: "#0a0",
    text01: "#111",
    black80: "#444",
    controlBorder: "#858777",
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      View: "View",
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      ScrollView: "ScrollView",
      Share: { share: async () => ({ action: "dismissedAction" }) },
      Platform: { OS: "ios" },
      StyleSheet: {
        create: (styles: unknown) => styles,
      },
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/components": { Button: "Button" },
    "expo-clipboard": { setStringAsync: async () => undefined },
    "@/common/content-column": { contentColumn: {} },
    "@/common/screen-util": { contentPadding: 16 },
    "@/common/common-margin": { CommonMargin: "CommonMargin" },
    "@/screens/referral-screen/components/referral-gift-icon": {
      ReferralGiftIcon: "ReferralGiftIcon",
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "@/common/hooks/use-session": {
      useSession: () => ({ userId: "user-1" }),
    },
    "@/common/hooks": {
      useThemeStyle: (fn: (t: typeof theme) => unknown) => fn(theme),
      useToast: () => ({ showToast: () => undefined }),
    },
    "@/common/referral-url": {
      buildReferralUrl: () => "https://beancount.io/auth/sign-up?ref=user-1",
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "leading-sentinel",
    },
    "@/common/theme": {
      relaxLineHeights: dynamicType.relaxLineHeights,
      space,
    },
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.ReferralScreen;
}

const ReferralScreen = load();

function findAll(root: unknown, predicate: (node: Node) => boolean): Node[] {
  const results: Node[] = [];
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const node = value as Node;
    if ("type" in node && "props" in node && Array.isArray(node.children)) {
      if (predicate(node)) results.push(node);
      for (const child of node.children) visit(child);
    }
  };
  visit(root);
  return results;
}

function textContent(node: Node): string {
  return node.children
    .map((child) =>
      typeof child === "string" || typeof child === "number"
        ? String(child)
        : typeof child === "object" && child !== null
          ? textContent(child as Node)
          : "",
    )
    .join("");
}

describe("ReferralScreen Dynamic Type line heights, centered title, and copy button padding", () => {
  afterEach(() => {
    fontScale = 1;
  });

  it("centers title so wrapped localized titles stay centered while shareLink stays leading-aligned", () => {
    fontScale = 1;
    const tree = ReferralScreen();

    const title = findAll(
      tree,
      (n) => n.type === "Text" && textContent(n) === "rewardSummary",
    )[0]!;
    const shareLink = findAll(
      tree,
      (n) =>
        n.type === "Text" &&
        textContent(n) === "https://beancount.io/auth/sign-up?ref=user-1",
    )[0]!;

    expect(Boolean(title)).toBe(true);
    expect(Boolean(shareLink)).toBe(true);
    expect(title.props.style.textAlign).toBe("center");
    expect(shareLink.props.style.textAlign).toBe("leading-sentinel");
  });

  it("pads copyBtn vertically so enlarged Copy / Persian کپی labels clear the container border", () => {
    fontScale = 2.12;
    const tree = ReferralScreen();

    const copyBtn = findAll(
      tree,
      (n) =>
        n.type === "TouchableOpacity" && n.props.accessibilityLabel === "copy",
    )[0]!;

    expect(Boolean(copyBtn)).toBe(true);
    expect(copyBtn.props.style.minHeight).toBe(48);
    expect(copyBtn.props.style.paddingVertical >= space.sm).toBe(true);
  });

  it("keeps default summary lineHeight at 1x and relaxes it at AX2", () => {
    fontScale = 1;
    const atDefault = ReferralScreen();
    const defaultSummary = findAll(
      atDefault,
      (n) => n.type === "Text" && textContent(n) === "rewardDetail",
    )[0]!;
    expect(Boolean(defaultSummary)).toBe(true);
    expect(defaultSummary.props.style.textAlign).toBe("center");
    expect(defaultSummary.props.style.lineHeight).toBe(26);

    fontScale = 2.12;
    const atAx2 = ReferralScreen();
    const ax2Summary = findAll(
      atAx2,
      (n) => n.type === "Text" && textContent(n) === "rewardDetail",
    )[0]!;
    expect(Boolean(ax2Summary)).toBe(true);
    expect(ax2Summary.props.style.textAlign).toBe("center");
    expect("lineHeight" in ax2Summary.props.style).toBe(false);
  });
});
