import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";

// Executes the real StaleDataBanner and verifies its RTL leading alignment,
// relaxed line height at enlarged text sizes, live font-scale remeasurement
// key on the Text only, and accessible container semantics (w23-routine/304).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
const react = {
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
  useMemo: <T>(factory: () => T): T => factory(),
};

function load(): () => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/hooks": {
      useThemeStyle: (fn: any) =>
        fn({ black10: "#eee", black80: "#222", warning: "#f90" }),
    },
    "@/common/theme": {
      gutter: 16,
      relaxLineHeights: dynamicType.relaxLineHeights,
      useTheme: () => ({
        colorTheme: { black10: "#eee", black80: "#222", warning: "#f90" },
      }),
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
    },
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.StaleDataBanner;
}

const StaleDataBanner = load();

describe("StaleDataBanner", () => {
  afterEach(() => {
    fontScale = 1;
  });

  it("aligns the banner copy to the layout leading edge and keeps fixed lineHeight at default scale", () => {
    fontScale = 1;
    const banner = StaleDataBanner();
    expect(banner.props.accessible).toBe(true);
    expect(banner.props.accessibilityRole).toBe("text");
    expect(banner.props.accessibilityLabel).toBe("staleDataNotice");
    expect(banner.props.key).toBe(undefined);

    const text = banner.children.find(
      (child): child is Node =>
        typeof child === "object" &&
        child !== null &&
        (child as Node).type === "Text",
    )!;
    expect(Boolean(text)).toBe(true);
    expect(text.props.style.textAlign).toBe("left");
    expect(text.props.style.lineHeight).toBe(18);
  });

  it("relaxes lineHeight and remounts Text on live fontScale changes without remounting the banner View", () => {
    fontScale = 1;
    const atLarge = StaleDataBanner();
    fontScale = 1.353;
    const atXxxl = StaleDataBanner();
    fontScale = 1.786;
    const atAx1 = StaleDataBanner();
    fontScale = 2.143;
    const atAx2 = StaleDataBanner();
    fontScale = 1;
    const restored = StaleDataBanner();

    const textOf = (tree: Node) =>
      tree.children.find(
        (child): child is Node =>
          typeof child === "object" &&
          child !== null &&
          (child as Node).type === "Text",
      )!;

    const nLarge = textOf(atLarge);
    const nXxxl = textOf(atXxxl);
    const nAx1 = textOf(atAx1);
    const nAx2 = textOf(atAx2);
    const nRestored = textOf(restored);

    expect(nLarge.props.key).not.toBe(undefined);
    expect(nXxxl.props.key).not.toEqual(nLarge.props.key);
    expect(nAx1.props.key).not.toEqual(nXxxl.props.key);
    expect(nAx2.props.key).not.toEqual(nAx1.props.key);
    expect(nRestored.props.key).toEqual(nLarge.props.key);

    // Enlarged text drops the fixed lineHeight so glyphs are not clipped at AX2.
    expect("lineHeight" in nAx2.props.style).toBe(false);
    expect(nAx2.props.style.textAlign).toBe("left");

    // Outer banner stays unkeyed across live scale changes.
    for (const tree of [atLarge, atXxxl, atAx1, atAx2, restored]) {
      expect(tree.props.key).toBe(undefined);
    }
  });
});
