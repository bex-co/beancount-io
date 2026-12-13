import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  brokenLabels,
  withAccountText,
} from "../../../../common/__tests__/fixtures/account-text";
import * as dynamicType from "../../../../common/theme/dynamic-type";
import { HERO_AMOUNT_FIT } from "../../../../components/amount-text/hero-amount-fit";

// Executes the real PostingRow, measures its line as the native layout would,
// and inspects the resolved layout. An amount wider than its 60% column
// wrapped after its sign ("-" over "$1,234,567,890.12" at xxxLarge) or between
// digits (a 28-digit quotient at the default size); such a row now stacks as
// rows do at accessibility sizes (w23-routine/327).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
// One mounted row: state persists across renders, as a re-render after
// `onLayout` does on the device.
let slots: unknown[] = [];
let cursor = 0;
// The account is the Text `AccountText` draws, rendered in place.
const accountText = withAccountText(
  (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
);
const react = {
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (next: unknown) => (slots[index] = next)];
  },
  useCallback: (fn: unknown) => fn,
  Fragment: "Fragment",
  createElement: accountText.createElement,
};

function load(): (props: Record<string, unknown>) => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "posting-row.tsx"), "utf8"),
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
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      View: "View",
      TouchableOpacity: "TouchableOpacity",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@/components/account-text": accountText.module,
    "@/common/bidi": { isolateAccountPath: (account: string) => account },
    "@/common/theme": {
      fonts: { mono: "mono" },
      fontSizes: { xs: 12, sm: 13, md: 14 },
      fontWeights: { medium: "500" },
      amountOverflows: dynamicType.amountOverflows,
      prefersStackedLayout: dynamicType.prefersStackedLayout,
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT },
    "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn({}) },
    "../selectors/select-transaction-detail": { postingBasisText: () => null },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/rtl": {
      directionalIcon: (name: string) => name,
      LEADING_TEXT_ALIGN: "left",
      letterSpacing: (value: number) => value,
    },
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.PostingRow;
}

const flat = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : style && typeof style === "object"
      ? (style as Record<string, unknown>)
      : {};
function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const element = node as Node;
  return (match(element) ? [element] : []).concat(
    ...element.children.map((child) => findAll(child, match)),
  );
}

const PostingRow = load();

// Money flow on a 390 pt iPhone: 16 pt gutters, the card's 1 pt border and
// the row's 16 pt padding leave the line 324 pt.
const LINE_WIDTH = 324;

/** The row as laid out at `scale`, after the line reports its width. */
function layOut(amount: string, scale: number) {
  fontScale = scale;
  slots = [];
  const props = {
    posting: { account: "Assets:Bank:Checking", amount },
    directionLabel: "From",
    showDivider: false,
    onPress: () => {},
  };
  cursor = 0;
  const first = PostingRow(props);
  const line = findAll(first, (node) => node.type === "View")[0];
  line.props.onLayout?.({ nativeEvent: { layout: { width: LINE_WIDTH } } });
  cursor = 0;
  const row = PostingRow(props);
  const [lineView] = findAll(row, (node) => node.type === "View");
  const [text] = findAll(row, (node) => node.type === "AmountText");
  const column = findAll(row, (node) =>
    node.children.some((child) => child === text),
  )[0];
  return {
    stacked: flat(lineView.props.style).flexDirection === "column",
    columnMaxWidth: flat(column.props.style).maxWidth,
    text,
  };
}

const BILLION = "-$1,234,567,890.12";
const QUOTIENT = "+$3.333333333333333333333333333";
const SHORT = "-$23.50";

afterEach(() => {
  fontScale = 1;
  slots = [];
});

describe("PostingRow with an amount wider than its column", () => {
  it("stacks a 28-digit quotient at the default size", () => {
    const row = layOut(QUOTIENT, 1);
    expect(row.stacked).toBe(true);
    // On its own line the amount is no longer held to 60% of the row.
    expect(row.columnMaxWidth).toBe("100%");
  });

  it("stacks an 18-character amount at xxxLarge and keeps it beside the account up to xxLarge", () => {
    expect(layOut(BILLION, 1.353).stacked).toBe(true);
    expect(layOut(BILLION, 1.235).stacked).toBe(false);
    expect(layOut(BILLION, 1).stacked).toBe(false);
  });

  it("keeps a short amount beside the account at every ordinary size", () => {
    for (const scale of [0.823, 1, 1.118, 1.235, 1.353]) {
      const row = layOut(SHORT, scale);
      expect(row.stacked).toBe(false);
      expect(row.columnMaxWidth).toBe("60%");
    }
  });

  it("still stacks every row at the accessibility sizes", () => {
    expect(layOut(SHORT, 1.786).stacked).toBe(true);
    expect(layOut(SHORT, 2.143).stacked).toBe(true);
  });

  it("sets every amount on one line that shrinks rather than wraps", () => {
    for (const amount of [SHORT, BILLION, QUOTIENT]) {
      const { text } = layOut(amount, 1);
      expect(text.props.numberOfLines).toBe(1);
      expect(text.props.adjustsFontSizeToFit).toBe(true);
      expect(text.props.ellipsizeMode).toBe(undefined);
    }
  });

  it("keeps the side-by-side row until the line is measured", () => {
    fontScale = 1;
    slots = [];
    cursor = 0;
    const row = PostingRow({
      posting: { account: "Assets:Cash", amount: QUOTIENT },
      showDivider: false,
      onPress: () => {},
    });
    const [line] = findAll(row, (node) => node.type === "View");
    expect(flat(line.props.style).flexDirection).toBe("row");
  });
});

// w23-routine/380: at the default size the account was one middle-ellipsized
// line of about 216 pt, so `Expenses:Entertainment:Streaming` read
// "Expenses:Ente…ment:Streaming" and two legs differing in a middle segment
// read the same. Beside the amount and on its own line alike, it now wraps at
// its colons onto up to three lines and loses its head, never its leaf.
describe("PostingRow account", () => {
  const account = (name: string, scale: number) => {
    fontScale = scale;
    slots = [];
    cursor = 0;
    const row = PostingRow({
      posting: { account: name, amount: SHORT },
      directionLabel: "To",
      showDivider: false,
      onPress: () => {},
    });
    const [text] = findAll(
      row,
      (node) =>
        node.type === "Text" && String(node.props.key).startsWith("account-"),
    );
    return { row, text, label: row.props.accessibilityLabel as string };
  };

  it("wraps at its colons onto up to three lines, losing only its head", () => {
    for (const scale of [1, 2.143]) {
      const { text, label } = account(
        "Expenses:Entertainment:Streaming",
        scale,
      );
      expect(text.props.numberOfLines).toBe(3);
      expect(text.props.ellipsizeMode).toBe("head");
      // A zero-width space after each colon is where a line may break.
      expect(text.children).toEqual([
        ["Expenses:", "Entertainment:", "Streaming"].join(
          String.fromCharCode(0x200b),
        ),
      ]);
      // VoiceOver still reads the account as written.
      expect(label.startsWith("To: Expenses:Entertainment:Streaming, ")).toBe(
        true,
      );
    }
  });

  // The control w23-routine/414 compared against: nothing under the row gets
  // the breaks, the account's own Text included.
  it("gives assistive tech no zero-width break", () => {
    const { row, text } = account("Expenses:Entertainment:Streaming", 2.143);
    expect(text.props.accessibilityLabel).toBe(
      "Expenses:Entertainment:Streaming",
    );
    expect(brokenLabels(row)).toEqual([]);
  });
});
