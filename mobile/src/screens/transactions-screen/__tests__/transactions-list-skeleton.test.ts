import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";

// Executes the real TransactionsListSkeleton and checks its row structure at
// ordinary and accessibility text sizes. Nesting `styles.row` inside
// `styles.row` when unstacked doubled horizontal/vertical padding (88pt vs
// 64pt) and pushed the 68pt amount tile off the trailing edge (w23-routine/298).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
const Fragment = Symbol("Fragment");

const flattenStyle = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flattenStyle))
    : style && typeof style === "object"
      ? (style as Record<string, unknown>)
      : {};

const expandChildren = (items: unknown[]): unknown[] =>
  items.flatMap((child) => {
    if (child == null || child === false || child === "") return [];
    if (Array.isArray(child)) return expandChildren(child);
    if (typeof child === "object" && (child as Node).type === Fragment) {
      return expandChildren((child as Node).children);
    }
    return [child];
  });

const react = {
  Fragment,
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: expandChildren(children),
  }),
};

function load(): () => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "transactions-list-skeleton.tsx"),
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
      StyleSheet: {
        create: (styles: unknown) => styles,
        flatten: flattenStyle,
      },
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/theme": dynamicType,
    "@/common/hooks": {
      useThemeStyle: (fn: (theme: Record<string, string>) => unknown) =>
        fn({ white: "#ffffff", black10: "#f0f0f0" }),
    },
    "@/components/crossfade": { FadeOutView: "FadeOutView" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
  };

  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.TransactionsListSkeleton;
}

function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const element = node as Node;
  return (match(element) ? [element] : []).concat(
    ...element.children.map((child) => findAll(child, match)),
  );
}

const TransactionsListSkeleton = load();

function skeletonRows(tree: Node): Node[] {
  // Each item wrapper under FadeOutView holds an optional section header View
  // followed by the row View.
  return (tree.children as Node[]).map((item) => {
    const views = (item.children as Node[]).filter(
      (child) => child.type === "View",
    );
    return views[views.length - 1];
  });
}

describe("TransactionsListSkeleton layout", () => {
  afterEach(() => {
    fontScale = 1;
  });

  it("places icon, nameWrap, and amountTile directly inside a single padded row when unstacked", () => {
    for (const scale of [1, 1.353]) {
      fontScale = scale;
      const tree = TransactionsListSkeleton();
      const rows = skeletonRows(tree);
      expect(rows.length > 0).toBe(true);

      for (const row of rows) {
        const rowStyle = flattenStyle(row.props.style);
        expect(rowStyle.flexDirection).toBe("row");
        expect(rowStyle.paddingHorizontal).toBe(16);
        expect(rowStyle.paddingVertical).toBe(12);

        // No nested padded wrapper inside the row.
        const nestedPaddedViews = findAll(
          row,
          (node) =>
            node !== row &&
            node.type === "View" &&
            (flattenStyle(node.props.style).paddingHorizontal !== undefined ||
              flattenStyle(node.props.style).paddingVertical !== undefined),
        );
        expect(nestedPaddedViews).toEqual([]);

        // Direct children match EntryRow: [iconTile, nameWrap, amountTile].
        const children = row.children as Node[];
        expect(children.length).toBe(3);

        const [icon, nameWrap, amount] = children;
        expect(icon.type).toBe("LoadingTile");
        expect(flattenStyle(icon.props.style).width).toBe(40);
        expect(flattenStyle(icon.props.style).height).toBe(40);

        expect(nameWrap.type).toBe("View");
        expect(flattenStyle(nameWrap.props.style).flex).toBe(1);

        expect(amount.type).toBe("LoadingTile");
        expect(flattenStyle(amount.props.style).width).toBe(68);
        expect(flattenStyle(amount.props.style).marginStart).toBe(8);
        expect(flattenStyle(amount.props.style).marginTop).toBe(undefined);
      }
    }
  });

  it("wraps icon and nameWrap in an unpadded stackedMain row above the amount when stacked", () => {
    for (const scale of [dynamicType.STACKED_LAYOUT_FONT_SCALE, 1.786, 2]) {
      fontScale = scale;
      const tree = TransactionsListSkeleton();
      const rows = skeletonRows(tree);
      expect(rows.length > 0).toBe(true);

      for (const row of rows) {
        const rowStyle = flattenStyle(row.props.style);
        expect(rowStyle.flexDirection).toBe("column");
        expect(rowStyle.alignItems).toBe("stretch");
        expect(rowStyle.paddingHorizontal).toBe(16);
        expect(rowStyle.paddingVertical).toBe(12);

        const children = row.children as Node[];
        expect(children.length).toBe(2);

        const [stackedMain, amount] = children;
        expect(stackedMain.type).toBe("View");
        const mainStyle = flattenStyle(stackedMain.props.style);
        expect(mainStyle.flexDirection).toBe("row");
        expect(mainStyle.alignItems).toBe("center");
        expect(mainStyle.paddingHorizontal).toBe(undefined);
        expect(mainStyle.paddingVertical).toBe(undefined);

        const mainChildren = stackedMain.children as Node[];
        expect(mainChildren.length).toBe(2);
        expect(mainChildren[0].type).toBe("LoadingTile");
        expect(flattenStyle(mainChildren[0].props.style).width).toBe(40);
        expect(mainChildren[1].type).toBe("View");
        expect(flattenStyle(mainChildren[1].props.style).flex).toBe(1);

        expect(amount.type).toBe("LoadingTile");
        expect(flattenStyle(amount.props.style).width).toBe(68);
        expect(flattenStyle(amount.props.style).marginStart).toBe(0);
        expect(flattenStyle(amount.props.style).marginTop).toBe(6);
      }
    }
  });
});
