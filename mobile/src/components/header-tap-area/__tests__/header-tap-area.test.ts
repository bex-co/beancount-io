/**
 * w23-routine/503: iOS scrolls a page to its top for a tap in the navigation
 * bar unless a `UIControl` takes the touch. Our header buttons are Pressables,
 * which are plain views: ⋯ on the entry page scrolled it to its top behind the
 * menu.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import {
  SRC,
  load,
  stub,
} from "../../code-editor/__tests__/fixtures/editor-harness";

const tapArea = (os: string) =>
  load(
    path.join(__dirname, "..", "index.tsx"),
    {
      "react-native": {
        Platform: { OS: os },
        StyleSheet: { absoluteFill: { position: "absolute" } },
      },
      "react-native-gesture-handler": { PureNativeButton: "UIControl" },
    },
    () => stub,
  ).HeaderTapArea;

describe("a header button's tap area", () => {
  it("is a UIControl over the button and its hit slop on iOS", () => {
    const { type, props } = tapArea("ios")({ hitSlop: 8 });
    expect(type).toBe("UIControl");
    expect(props.style).toEqual([{ position: "absolute" }, { margin: -8 }]);
  });

  it("is not there on Android, whose pages do not scroll for it", () => {
    expect(tapArea("android")({})).toBe(null);
  });

  it("covers the Back button of every pushed page", () => {
    const HeaderTapArea = () => null;
    const { StackBackButton } = load(
      path.join(SRC, "components/stack-back-button/index.tsx"),
      { "@/components/header-tap-area": { HeaderTapArea } },
      () => stub,
    );
    const back = StackBackButton({ label: "Back" });
    const [area] = back.children.filter((el: any) => el.type === HeaderTapArea);
    expect(area.props.hitSlop).toBe(back.props.hitSlop);
  });
});

/** Screens whose header buttons need no tap area, and why. */
const NO_TAP_AREA: Record<string, string> = {
  "components/text-input-screen/index.tsx": "Save leaves the page",
  "screens/edit-transaction-screen/edit-transaction-screen.tsx":
    "the page is a web view that does not scroll",
  "screens/ledger-file-editor-screen/index.tsx":
    "its error list turns scroll-to-top off (w23-routine/409)",
  "screens/transaction-filters-screen/transaction-filters-screen.tsx":
    "Cancel leaves the page, and Reset starts it over",
};

/** What a file draws in its header: its `headerLeft` and `headerRight`. */
function headerOf(source: string): string {
  if (!/header(Left|Right)/u.test(source)) return "";
  const drawn: string[] = [];
  const walk = (node: ts.Node) => {
    if (
      (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) &&
      ["headerLeft", "headerRight"].includes(node.name.getText())
    ) {
      drawn.push(node.getText());
    } else {
      ts.forEachChild(node, walk);
    }
  };
  walk(
    ts.createSourceFile(
      "screen.tsx",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    ),
  );
  return drawn.join("\n");
}

describe("screens with buttons in the navigation bar", () => {
  const screens = (fs.readdirSync(SRC, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".tsx") && !file.includes("__tests__"))
    .map((file) => ({
      file,
      source: fs.readFileSync(path.join(SRC, file), "utf8"),
    }))
    .map(({ file, source }) => ({
      file,
      isForm: source.includes("{...fieldInView}"),
      header: headerOf(source),
    }))
    .filter(({ header }) => /<(Pressable|TouchableOpacity)\b/u.test(header));

  it("finds them", () => {
    const files = screens.map(({ file }) => file);
    for (const file of [
      ...Object.keys(NO_TAP_AREA),
      "screens/transaction-detail-screen/transaction-detail-screen.tsx",
      "screens/budget-screen/budget-screen.tsx",
      "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
    ]) {
      expect(files.includes(file)).toBe(true);
    }
  });

  for (const { file, isForm, header } of screens) {
    if (isForm || file in NO_TAP_AREA) continue;
    it(`${file} stays where it is when one is tapped`, () => {
      const buttons = header.match(/<(Pressable|TouchableOpacity)\b/gu)!;
      const areas = header.match(/<HeaderTapArea\b/gu) ?? [];
      expect(areas.length).toBe(buttons.length);
    });
  }
});
