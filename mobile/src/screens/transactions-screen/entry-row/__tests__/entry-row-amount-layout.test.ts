import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../../common/theme/dynamic-type";
import { contrastRatio, withAlpha } from "../../../../common/theme/color-utils";
import { themes, type ThemeName } from "../../../../common/theme/palette";
import { HERO_AMOUNT_FIT } from "../../../../components/amount-text/hero-amount-fit";
import type { ColorTheme } from "../../../../types/theme-props";
import * as types from "../../types";
import * as formatEntryRowAmount from "../format-entry-row-amount";
import * as entryRowSecondary from "../entry-row-secondary";
import * as entryRowDate from "../entry-row-date";
import * as entryRowFlag from "../entry-row-flag";
import * as entryRowAccessibilityLabel from "../entry-row-accessibility-label";

// Executes the real EntryRow, measures its row as the native layout would, and
// inspects the resolved layout. At the default text size a long amount kept
// its full width beside a one-line name, so a `10/3 USD` entry read "q." over
// "S." and an 18-decimal ETH reward "qa-2…" over "Sep 11,…"; a row whose
// amount takes more than half of it now stacks as rows do at accessibility
// sizes (w23-routine/328). Its flag chip is resolved against the real palettes
// and the surfaces rows sit on (w23-routine/342).
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
let palette: ColorTheme = themes.light.colorTheme;
// One mounted row: state persists across renders, as a re-render after
// `onLayout` does on the device.
let slots: unknown[] = [];
let cursor = 0;
const react = {
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (next: unknown) => (slots[index] = next)];
  },
  useCallback: (fn: unknown) => fn,
  Fragment: "Fragment",
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
};

function load(): (props: Record<string, unknown>) => Node {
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
    react: { __esModule: true, default: react, ...react },
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      TouchableOpacity: "TouchableOpacity",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn(palette) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        locale: "en",
        t: (key: string) => (key === "pending" ? "Pending" : key),
      }),
    },
    "@/common/hooks/use-ledger-root-names": {
      useLedgerRootNames: () => ({
        assets: "Assets",
        liabilities: "Liabilities",
        equity: "Equity",
        income: "Income",
        expenses: "Expenses",
      }),
    },
    "@/common/hooks/use-operating-currency": {
      useOperatingCurrency: () => "USD",
    },
    "@/common/theme": {
      amountOverflows: dynamicType.amountOverflows,
      fontSizes: { xs: 12, sm: 13, md: 14, lg: 16 },
      fontWeights: { medium: "500" },
      gutter: 16,
      prefersStackedLayout: dynamicType.prefersStackedLayout,
      ROW_AMOUNT_SHARE: dynamicType.ROW_AMOUNT_SHARE,
      rowMinHeight: 56,
      rowPaddingVertical: 12,
      space: { sm: 8 },
      useTheme: () => ({ colorTheme: palette }),
      withAlpha,
    },
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT },
    "@/components/account-type-icon": {
      AccountTypeIcon: "AccountTypeIcon",
      ROW_ICON_SPACE: 52,
    },
    "../types": types,
    "../utils/entry-utils": { getEntryPostings: () => [] },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "./format-entry-row-amount": formatEntryRowAmount,
    "./entry-row-secondary": entryRowSecondary,
    "./entry-row-date": entryRowDate,
    "./entry-row-flag": entryRowFlag,
    "./entry-row-accessibility-label": entryRowAccessibilityLabel,
  };
  vm.runInNewContext(source, {
    exports,
    require: (id: string) => {
      if (!(id in modules)) throw new Error(`unmocked module ${id}`);
      return modules[id];
    },
  });
  return exports.EntryRow;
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
const textOf = (node: Node): string =>
  node.children
    .map((child) => (typeof child === "string" ? child : textOf(child as Node)))
    .join("");

const EntryRow = load();

// Row widths on a 390 pt iPhone: Home's Recent Transactions card sits inside
// 16 pt screen gutters with a hairline border, the Transactions list is the
// full screen width. Each row then insets its content by 16 pt a side.
const HOME_ROW = 357;
const LIST_ROW = 390;

type Leg = [account: string, number: string, currency: string];
const transaction = (
  payee: string,
  narration: string,
  legs: Leg[],
  flag = "*",
): types.JournalTransaction => ({
  entry_hash: payee,
  date: "2026-09-11",
  directive_type: types.DirectiveType.TRANSACTION,
  flag,
  payee,
  narration,
  postings: legs.map(([account, number, currency]) => ({
    account,
    units: { number, currency },
  })),
  tags: [],
  links: [],
});

// The two entries the finding reproduced with, and the controls beside them.
const STAKING = transaction("qa-20261210-eth", "Staking reward", [
  ["Assets:Crypto:QA20261210:ETH", "0.002345678901234567", "ETH"],
  ["Income:QA20261210:Staking", "-0.002345678901234567", "ETH"],
]);
const QUOTIENT = transaction("qa-20261210-mq", "Expression amounts", [
  ["Assets:Cash", "3.333333333333333333333333333", "USD"],
  ["Assets:Cash", "-3.333333333333333333333333333", "USD"],
]);
const BILLION = transaction("qa-20261210-mq", "Billion round trip", [
  ["Assets:Bank:Checking", "1234567890.12", "USD"],
  ["Assets:Bank:Checking", "-1234567890.12", "USD"],
]);
const FARMERS = transaction("FARMERS MARKET", "Produce", [
  ["Expenses:Food:Groceries", "23.50", "USD"],
  ["Assets:Cash", "-23.50", "USD"],
]);

/** The row as laid out at `scale` in a row `width` points wide. */
function layOut(
  entry: types.JournalDirectiveType,
  scale: number,
  width: number,
  onPress?: () => void,
) {
  fontScale = scale;
  slots = [];
  const props = { entry, dateToday: "2026-12-10", onPress };
  cursor = 0;
  const first = EntryRow(props);
  first.props.onLayout?.({ nativeEvent: { layout: { width } } });
  cursor = 0;
  const row = EntryRow(props);
  const [amount] = findAll(row, (node) => node.type === "AmountText");
  const texts = findAll(row, (node) => node.type === "Text");
  return {
    row,
    stacked: flat(row.props.style).flexDirection === "column",
    amount,
    amountText: textOf(amount),
    name: texts[0],
    secondary: texts[1],
  };
}

afterEach(() => {
  fontScale = 1;
  slots = [];
  palette = themes.light.colorTheme;
});

describe("EntryRow with an amount wider than half the row", () => {
  it("stacks a 25-character ETH quantity and a 30-character quotient at the default size", () => {
    for (const width of [HOME_ROW, LIST_ROW]) {
      const staking = layOut(STAKING, 1, width);
      expect(staking.amountText).toBe("+0.002345678901234567 ETH");
      expect(staking.stacked).toBe(true);

      const quotient = layOut(QUOTIENT, 1, width);
      expect(quotient.amountText).toBe("$3.333333333333333333333333333");
      expect(quotient.stacked).toBe(true);
    }
  });

  it("gives the payee and date the full width on their usual single lines", () => {
    const row = layOut(STAKING, 1, HOME_ROW);
    expect(textOf(row.name)).toBe("qa-20261210-eth");
    expect(textOf(row.secondary)).toBe("Sep 11, 2026 · Staking reward");
    expect(row.name.props.numberOfLines).toBe(1);
    expect(row.secondary.props.numberOfLines).toBe(1);
    // The amount takes its own line at the leading edge.
    const amountStyle = flat(row.amount.props.style);
    expect(amountStyle.marginStart).toBe(0);
    expect(amountStyle.alignSelf).toBe("flex-start");
  });

  it("keeps a 7-character amount and the 17-character billion beside the name at the default size", () => {
    for (const width of [HOME_ROW, LIST_ROW]) {
      const farmers = layOut(FARMERS, 1, width);
      expect(farmers.amountText).toBe("-$23.50");
      expect(farmers.stacked).toBe(false);

      const billion = layOut(BILLION, 1, width);
      expect(billion.amountText).toBe("$1,234,567,890.12");
      expect(billion.stacked).toBe(false);
    }
  });

  it("keeps a short amount beside the name at every ordinary size", () => {
    for (const scale of [0.823, 1, 1.118, 1.235, 1.353]) {
      expect(layOut(FARMERS, scale, HOME_ROW).stacked).toBe(false);
    }
  });

  it("stacks the billion once xxxLarge grows it past half of Home's row", () => {
    expect(layOut(BILLION, 1.353, HOME_ROW).stacked).toBe(true);
  });

  it("still stacks every row at the accessibility sizes, with a wrapping name", () => {
    for (const scale of [1.786, 2.143]) {
      const row = layOut(FARMERS, scale, HOME_ROW);
      expect(row.stacked).toBe(true);
      expect(row.name.props.numberOfLines).toBe(undefined);
    }
  });

  it("keeps the pending badge, the tap target and the row height when it stacks", () => {
    let presses = 0;
    const pending = {
      ...STAKING,
      flag: "!",
    } as types.JournalTransaction;
    const row = layOut(pending, 1, LIST_ROW, () => (presses += 1));
    expect(row.stacked).toBe(true);
    expect(row.row.type).toBe("TouchableOpacity");
    expect(flat(row.row.props.style).minHeight).toBe(56);
    expect(
      row.row.props.accessibilityLabel.includes("+0.002345678901234567 ETH"),
    ).toBe(true);
    expect(
      findAll(row.row, (node) => node.type === "Text")
        .map(textOf)
        .includes("!"),
    ).toBe(true);
    row.row.props.onPress();
    expect(presses).toBe(1);
  });

  it("sets the amount on one line that shrinks rather than wraps or ellipsizes", () => {
    for (const entry of [FARMERS, BILLION, STAKING, QUOTIENT]) {
      const { amount } = layOut(entry, 1.353, HOME_ROW);
      expect(amount.props.numberOfLines).toBe(1);
      expect(amount.props.adjustsFontSizeToFit).toBe(true);
      expect(amount.props.ellipsizeMode).toBe(undefined);
    }
  });

  it("keeps the side-by-side row until the row is measured", () => {
    fontScale = 1;
    slots = [];
    cursor = 0;
    const row = EntryRow({ entry: QUOTIENT, dateToday: "2026-12-10" });
    expect(flat(row.props.style).flexDirection).toBe("row");
  });
});

// "Not booked, not counted" beside "Multiple postings" filled the row, and a
// refused sale showed neither its payee nor its narration (w23-routine/543).
describe("EntryRow for a transaction that is not booked", () => {
  const SALE = transaction("Broker", "sell more than held", [
    ["Assets:Stock", "-5", "ACME"],
    ["Assets:Cash", "250.00", "USD"],
    // The leg the ledger could not work out.
    ["Income:Gains", "", ""],
  ]);
  const refused = (entry: types.JournalTransaction) => ({
    ...entry,
    not_booked: true,
  });
  /** What the row draws, inside its touchable. */
  const drawn = (row: Node) =>
    row.children.flatMap((child) =>
      (child as Node).type === "Fragment" ? (child as Node).children : [child],
    ) as Node[];
  const SIZES = [0.823, 1, 1.118, 1.235, 1.353, 1.786];

  it("is the booked row with the words on a line of their own below it", () => {
    const bare = { ...SALE, payee: "", narration: "" };
    const entries = [
      SALE,
      STAKING,
      { ...SALE, payee: "" },
      { ...SALE, narration: "" },
      bare,
    ];
    for (const entry of entries) {
      for (const scale of SIZES) {
        for (const width of [HOME_ROW, LIST_ROW]) {
          const booked = layOut(entry, scale, width);
          const row = layOut(refused(entry), scale, width).row;
          const [line, words, ...rest] = drawn(row);

          expect(rest.length).toBe(0);
          expect(flat(row.props.style).flexDirection).toBe("column");
          expect(textOf(words)).toBe("entryNotBooked");
          expect(JSON.stringify(drawn(line))).toBe(
            JSON.stringify(drawn(booked.row)),
          );
          expect(flat(line.props.style).flexDirection === "row").toBe(
            !booked.stacked,
          );
        }
      }
    }
  });

  it("starts the words under the name, or under an amount on its own line", () => {
    const words = (entry: types.JournalTransaction, scale: number) =>
      flat(drawn(layOut(refused(entry), scale, LIST_ROW).row)[1].props.style);
    expect(words(SALE, 1).alignSelf).toBe("flex-start");
    expect(words(SALE, 1).marginStart).toBe(52);
    expect(words(STAKING, 1).marginStart).toBe(0);
    expect(words(SALE, 1.786).marginStart).toBe(0);
  });

  it("leaves the short marks beside the name", () => {
    for (const [flag, label] of [
      ["!", "!"],
      ["#", "entryForecast"],
      ["P", "pad"],
      ["R", "R"],
    ]) {
      const { row } = layOut({ ...SALE, flag }, 1, LIST_ROW);
      expect(flat(row.props.style).flexDirection).toBe("row");
      const [middle] = findAll(
        row,
        (node) =>
          node.type === "View" &&
          node.children.some(
            (child) =>
              typeof child === "object" && textOf(child as Node) === label,
          ),
      );
      expect(textOf(middle)).toBe(
        `BrokerSep 11, 2026 · sell more than held${label}`,
      );
      const chip = flat((middle.children[1] as Node).props.style);
      expect("marginStart" in chip || "alignSelf" in chip).toBe(false);
    }
  });

  it("keeps the VoiceOver label", () => {
    const { row } = layOut(refused(SALE), 1, LIST_ROW, () => {});
    expect(row.props.accessibilityLabel).toBe(
      "Broker, Sep 11, 2026 · sell more than held, multiplePostings, entryNotBooked",
    );
  });
});

/** A `#rrggbb` or `#rrggbbaa` fill laid over an opaque `#rrggbb` surface. */
function over(fill: string, surface: string): string {
  const alpha = fill.length === 9 ? parseInt(fill.slice(7), 16) / 255 : 1;
  const channel = (hex: string, i: number) =>
    parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(channel(fill, i) * alpha + channel(surface, i) * (1 - alpha))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

describe("EntryRow's neutral flag chip", () => {
  // The chip had always stood 1.10:1 off the white Transactions page, where
  // the QA run read it as a chip; on Home's and Reports' DashboardCard it was
  // 1.00:1 and read as bare text beside the amount (w23-routine/342).
  const OFF_SURFACE = 1.1;
  const TEXT_BAR = 4.5;
  const PAD = transaction(
    "",
    "(Padding inserted for Balance of 120.00 EUR for difference 20.00 EUR)",
    [
      ["Assets:QA20261210:Wallet", "20.00", "EUR"],
      ["Equity:QA20261210:Opening", "-20.00", "EUR"],
    ],
    "P",
  );
  // `t` answers with the key, so each chip reads as its translation key.
  const CHIPS: [types.JournalTransaction, string][] = [
    [PAD, "pad"],
    [{ ...FARMERS, flag: "#" }, "entryForecast"],
    [{ ...FARMERS, not_booked: true }, "entryNotBooked"],
    [{ ...FARMERS, flag: "C" }, "C"],
  ];
  const THEMES: ThemeName[] = ["light", "dark"];

  function chip(entry: types.JournalTransaction, label: string) {
    const [view] = findAll(
      layOut(entry, 1, HOME_ROW).row,
      (node) =>
        node.type === "View" &&
        node.children.length === 1 &&
        (node.children[0] as Node).type === "Text" &&
        textOf(node) === label,
    );
    return {
      fill: flat(view.props.style).backgroundColor as string,
      ink: flat((view.children[0] as Node).props.style).color as string,
    };
  }

  for (const name of THEMES) {
    it(`stands off the Transactions page and the Home and Reports card in ${name}`, () => {
      palette = themes[name].colorTheme;
      for (const surface of [palette.white, palette.controlFill]) {
        for (const [entry, label] of CHIPS) {
          const { fill } = chip(entry, label);
          expect(
            contrastRatio(over(fill, surface), surface) >= OFF_SURFACE,
          ).toBe(true);
        }
      }
    });

    it(`keeps its label at 4.5:1 on the chip on either surface in ${name}`, () => {
      palette = themes[name].colorTheme;
      for (const surface of [palette.white, palette.controlFill]) {
        for (const [entry, label] of CHIPS) {
          const { fill, ink } = chip(entry, label);
          expect(contrastRatio(ink, over(fill, surface)) >= TEXT_BAR).toBe(
            true,
          );
        }
      }
    });
  }
});
