import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../../common/theme/dynamic-type";
import * as spacing from "../../../../common/theme/spacing";

// Executes the real account-journal empty state. The first load used to be a
// bare centered spinner under "Transactions" (w21/005); it is now skeleton
// rows shaped like the journal, restacked at accessibility sizes the way
// AccountEntryRow is.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
const react = {
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
};

function load(): Record<string, (props: Record<string, unknown>) => Node> {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "account-journal-empty.tsx"),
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
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/theme": {
      fontSizes: {},
      gutter: 16,
      sectionHeaderPaddingVertical: spacing.sectionHeaderPaddingVertical,
      prefersStackedLayout: dynamicType.prefersStackedLayout,
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn({}) },
    "@/components/card-load-failure": { CardLoadFailure: "CardLoadFailure" },
    "@/components/crossfade": { FadeOutView: "FadeOutView" },
    "@/components/loading-tile": { LoadingTile: "LoadingTile" },
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports;
}

function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const element = node as Node;
  return (match(element) ? [element] : []).concat(
    ...element.children.map((child) => findAll(child, match)),
  );
}
const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : style && typeof style === "object"
      ? (style as Record<string, unknown>)
      : {};

const { AccountJournalListEmpty } = load();
// The skeleton is the component the first-load branch renders.
const AccountJournalSkeleton = AccountJournalListEmpty({
  loading: true,
  message: "",
}).type as (props: Record<string, unknown>) => Node;

describe("AccountJournalListEmpty", () => {
  it("shows skeleton rows, not a spinner, on the first load", () => {
    const empty = AccountJournalListEmpty({ loading: true, message: "x" });
    expect((empty.type as { name: string }).name).toBe(
      "AccountJournalSkeleton",
    );
    const skeleton = AccountJournalSkeleton({});
    expect(
      findAll(skeleton, (node) => node.type === "ActivityIndicator").length,
    ).toBe(0);
    // Six rows of icon, title, change and balance, under two date headers.
    expect(
      findAll(skeleton, (node) => node.type === "LoadingTile").length,
    ).toBe(6 * 4 + 2 * 2);
  });

  it("shows the error or empty message once loading is over", () => {
    const empty = AccountJournalListEmpty({
      loading: false,
      message: "No entries",
    });
    expect(
      findAll(empty, (node) => node.type === "Text").map((n) => n.children),
    ).toEqual([["No entries"]]);
  });

  // w23-routine/354: "Failed to load journal" stood alone, with nothing to tap.
  it("puts a failed load's message over Try again, said once", () => {
    const retry = () => undefined;
    const failed = AccountJournalListEmpty({
      loading: false,
      message: "Failed to load journal",
      onRetry: retry,
    });
    expect(failed.type).toBe("CardLoadFailure");
    expect(failed.props.message).toBe("Failed to load journal");
    expect(failed.props.onRetry).toBe(retry);
    // The list has no inset: the tile keeps its gutter, in line with the
    // "Transactions" title above it.
    expect(failed.props.flush).toBe(undefined);
    expect(findAll(failed, (node) => node.type === "Text")).toEqual([]);
  });

  it("keeps the skeleton over a retry while the first load runs", () => {
    const empty = AccountJournalListEmpty({
      loading: true,
      message: "Failed to load journal",
      onRetry: () => undefined,
    });
    expect((empty.type as { name: string }).name).toBe(
      "AccountJournalSkeleton",
    );
  });

  const at = (scale: number): Node => {
    fontScale = scale;
    const skeleton = AccountJournalSkeleton({});
    fontScale = 1;
    return skeleton;
  };
  const views = (tree: Node, match: (style: Record<string, any>) => boolean) =>
    findAll(
      tree,
      (node) => node.type === "View" && match(flat(node.props.style)),
    );
  const rowsAt = (scale: number) =>
    views(at(scale), (style) => style.paddingVertical === 12);
  const headersAt = (scale: number) =>
    views(at(scale), (style) => style.justifyContent === "space-between");
  // iOS: default, xxxLarge, then AX1 and AX2 (`dynamic-type.ts`).
  const ORDINARY = [1, 1.353];
  const ACCESSIBILITY = [1.786, 2.143];

  it("restacks rows and date headers at accessibility text sizes, as the loaded list does", () => {
    for (const [scales, direction] of [
      [ORDINARY, "row"],
      [ACCESSIBILITY, "column"],
    ] as const) {
      for (const scale of scales) {
        const blocks = [...rowsAt(scale), ...headersAt(scale)];
        expect(blocks.length).toBe(6 + 2);
        for (const block of blocks) {
          expect(flat(block.props.style).flexDirection).toBe(direction);
        }
      }
    }
  });

  // w23-routine/530: the icon and title kept the row's `flex: 1` in the column.
  // On a page of fixed height (`LedgerOpening`) that is a height of 0, and the
  // icon lay over the bars for the change and the balance.
  it("gives no block of a stacked column a flex height", () => {
    for (const scale of ACCESSIBILITY) {
      const columns = views(at(scale), (s) => s.flexDirection === "column");
      expect(columns.length >= 6).toBe(true);
      for (const block of columns.flatMap((column) => column.children)) {
        const { flex, flexGrow, flexBasis } = flat((block as Node).props.style);
        expect([flex, flexGrow, flexBasis]).toEqual([
          undefined,
          undefined,
          undefined,
        ]);
      }
    }
    // Beside the figures it still takes the room they leave, and every tile
    // keeps its size.
    for (const scale of ORDINARY) {
      for (const row of rowsAt(scale)) {
        expect(flat((row.children[0] as Node).props.style).flex).toBe(1);
        expect(
          findAll(row, (node) => node.type === "LoadingTile").map(
            ({ props }) => props.height ?? flat(props.style).height,
          ),
        ).toEqual([40, 16, 15, 11]);
      }
    }
  });

  // The list must not jump when the rows arrive: heights in points measured on
  // the iPhone 17e for a one-line name.
  it("is about as tall as the rows and date headers that replace it", () => {
    const height = (node: Node): number => {
      const style = flat(node.props.style) as Record<string, number>;
      const inner = (node.children as Node[]).map(height);
      const content =
        (node.props.height as number | undefined) ??
        style.height ??
        (flat(node.props.style).flexDirection === "row"
          ? Math.max(...inner)
          : inner.reduce((sum, each) => sum + each, 0));
      return (
        content +
        2 * (style.paddingVertical ?? 0) +
        2 * (style.marginVertical ?? 0) +
        (style.marginTop ?? 0) +
        (style.marginBottom ?? 0)
      );
    };
    // [text size, a row, a date header] of the loaded list.
    for (const [scale, row, header] of [
      [1, 64, 32],
      [1.786, 116, 66],
      [2.143, 117, 71],
    ]) {
      for (const each of rowsAt(scale)) {
        expect(Math.abs(height(each) - row) <= 4).toBe(true);
      }
      for (const each of headersAt(scale)) {
        expect(Math.abs(height(each) - header) <= 4).toBe(true);
      }
    }
  });
});

describe("Account detail list", () => {
  it("renders the shared empty state with the first-load flag", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "..", "account-detail-screen.tsx"),
      "utf8",
    );
    expect(source.includes("<AccountJournalListEmpty")).toBe(true);
    expect(source.includes("loading={isInitialLoading}")).toBe(true);
  });
});
