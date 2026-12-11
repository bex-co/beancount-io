import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

// w23-routine/352: CardLoadFailure brings its own 16 pt gutter. Inside a
// non-bleed DashboardCard, which pads its content by the same gutter, "Failed to
// load" started 16 pt in from the card's title (Home's Budget card, Reports'
// failure card), while Recent Transactions' (a bleed card) lined up with it.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const GUTTER = 16;
const react = {
  Fragment: "Fragment",
  useState: (value: unknown) => [value, () => undefined],
  useRef: (value: unknown) => ({ current: value }),
  useEffect: () => undefined,
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

function loadCardLoadFailure(): (props: Record<string, unknown>) => Node {
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      AccessibilityInfo: { announceForAccessibility: () => undefined },
      ActivityIndicator: "ActivityIndicator",
      Pressable: "Pressable",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/common/theme": {
      fontSizes: { md: 15 },
      gutter: GUTTER,
      useTheme: () => ({ colorTheme: stub }),
    },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: (fn: any) => fn(stub),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string) =>
          ({ ledgerLoadError: "Failed to load", discoveryRetry: "Try again" })[
            key
          ] ?? key,
      }),
    },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
  };
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "../components/card-load-failure/index.tsx"),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => (id in modules ? modules[id] : stub),
  });
  return exports.CardLoadFailure;
}

const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flatten))
    : style && typeof style === "object"
      ? (style as Record<string, unknown>)
      : {};
function textsOf(node: unknown): string[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  if (el.type === "Text") {
    return [el.children.filter((c) => typeof c === "string").join("")];
  }
  return el.children.flatMap(textsOf);
}

describe("CardLoadFailure", () => {
  const CardLoadFailure = loadCardLoadFailure();
  const retry = () => undefined;

  it("keeps its gutter by default, for screens and bleed cards", () => {
    const tile = CardLoadFailure({ onRetry: retry });
    expect(flatten(tile.props.style).paddingHorizontal).toBe(GUTTER);
  });

  it("drops its horizontal inset when flush, keeping the vertical one", () => {
    const tile = CardLoadFailure({ onRetry: retry, flush: true });
    const style = flatten(tile.props.style);
    expect(style.paddingHorizontal).toBe(0);
    expect(style.paddingVertical).toBe(12);
  });

  it("prints one message: the given one in place of Failed to load", () => {
    expect(textsOf(CardLoadFailure({ onRetry: retry }))).toEqual([
      "Failed to load",
      "Try again",
    ]);
    expect(
      textsOf(
        CardLoadFailure({ onRetry: retry, message: "Failed to load budgets" }),
      ),
    ).toEqual(["Failed to load budgets", "Try again"]);
  });
});

// Every call site, read from source: a tile placed directly in a non-bleed
// DashboardCard must be flush.
const SRC = path.join(__dirname, "..");
function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" || entry.name === "generated-graphql"
        ? []
        : tsxFiles(full);
    }
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}
function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}
function jsxElements(source: ts.SourceFile): ts.JsxOpeningLikeElement[] {
  const found: ts.JsxOpeningLikeElement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}
const hasAttribute = (element: ts.JsxOpeningLikeElement, name: string) =>
  element.attributes.properties.some(
    (attr) => ts.isJsxAttribute(attr) && attr.name.getText() === name,
  );
function enclosingElement(node: ts.Node): ts.JsxOpeningLikeElement | undefined {
  // The tile's own JsxElement wrapper (a self-closing tile has none) is not
  // its container.
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isJsxElement(at) && at.openingElement !== node) {
      return at.openingElement;
    }
  }
  return undefined;
}

describe("CardLoadFailure in a padded DashboardCard", () => {
  const tiles = tsxFiles(SRC).flatMap((file) =>
    jsxElements(parse(file))
      .filter((element) => element.tagName.getText() === "CardLoadFailure")
      .map((element) => ({ file: path.relative(SRC, file), element })),
  );

  it("finds the call sites it guards", () => {
    expect(tiles.length >= 20).toBe(true);
  });

  it("is flush wherever the card pads its content", () => {
    const doubled = tiles
      .filter(({ element }) => {
        const container = enclosingElement(element);
        return (
          container?.tagName.getText() === "DashboardCard" &&
          !hasAttribute(container, "bleed") &&
          !hasAttribute(element, "flush")
        );
      })
      .map(({ file }) => file);
    expect(doubled).toEqual([]);
  });

  it("is flush in Home's Budget card, whose body renders into a padded card", () => {
    // renderBody() returns the tile, so it has no DashboardCard ancestor in
    // the source; the card it lands in is the file's one, and it pads.
    const file = path.join(
      SRC,
      "screens/home-screen/components/budget-card.tsx",
    );
    const elements = jsxElements(parse(file));
    const cards = elements.filter(
      (element) => element.tagName.getText() === "DashboardCard",
    );
    expect(cards.length).toBe(1);
    expect(hasAttribute(cards[0], "bleed")).toBe(false);
    const budgetTiles = elements.filter(
      (element) => element.tagName.getText() === "CardLoadFailure",
    );
    expect(budgetTiles.length).toBe(2);
    for (const tile of budgetTiles) {
      expect(hasAttribute(tile, "flush")).toBe(true);
    }
  });
});
