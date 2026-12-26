import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../../common/theme/dynamic-type";
import { space } from "../../../../common/theme/spacing";
import { fontSizes } from "../../../../common/theme/typography";
import { HERO_AMOUNT_FIT } from "../../../../components/amount-text/hero-amount-fit";
import {
  brokenLabels,
  withAccountText,
} from "../../../../common/__tests__/fixtures/account-text";

// Executes the real AccountEntryRow and inspects its resolved layout. At
// accessibility text sizes a one-line title beside the trailing values cut
// account-journal names to "Hoo…"; the row now stacks like the Transactions
// EntryRow.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

// What keeps an amount whole in a line that wraps (`keepAmountWhole`,
// w23-routine/404, 405): a no-break space before a trailing code or symbol,
// a word joiner between a sign and a leading symbol.
const NBSP = String.fromCharCode(0xa0);
const WJ = String.fromCharCode(0x2060);

let fontScale = 1;
// One mounted row: state persists across renders, as a re-render after
// `onLayout` does on the device.
let slots: unknown[] = [];
let cursor = 0;
// The title is the Text `AccountText` draws, rendered in place.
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
  createElement: accountText.createElement,
};

// `real` swaps stubbed modules for the real ones, for figures as the app
// formats them.
function load(
  real: Record<string, unknown> = {},
): (props: Record<string, unknown>) => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "account-entry-row.tsx"),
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
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      TouchableOpacity: "TouchableOpacity",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/theme": {
      fontSizes,
      fontWeights: {},
      gutter: 16,
      space,
      useTheme: () => ({
        colorTheme: { success: "success", error: "error", black80: "neutral" },
      }),
    },
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/components/amount-text/hero-amount-fit": { HERO_AMOUNT_FIT },
    "@/components/account-type-icon": {
      AccountTypeIcon: "AccountTypeIcon",
      ROW_ICON_SPACE: 52,
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, values?: { amount?: string }) =>
          values?.amount ? `${values.amount} at cost` : key,
      }),
    },
    "@/common/number-utils": {
      formatSignedMoneyWithCurrency: (value: number) => `$${value}`,
      formatUnits: (value: number, currency: string) => `${value} ${currency}`,
      formatExactUnits: (text: string, currency: string) =>
        `${text} ${currency} (exact)`,
      keepAmountWhole: require("../../../../common/number-utils")
        .keepAmountWhole,
    },
    "@/screens/account-detail-screen/utils/format-account-journal-balance": {
      formatAccountJournalBalance: (value: number) => `$${value}`,
      formatAccountJournalChange: (value: number) => `$${value}`,
      formatUnitsChange: (
        value: number,
        currency: string,
        _scale: number,
        exact?: string,
      ) =>
        exact !== undefined
          ? `${exact} ${currency} (exact)`
          : `${value} ${currency}`,
    },
    "@/screens/account-detail-screen/selectors/select-account-journal": {
      directiveTypeLabelKey: (type: string) =>
        type === "Transaction" ? null : "directiveBalance",
    },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/components/account-text": accountText.module,
    "@/common/bidi": { isolateLtr: (text: string) => text },
    "@/common/theme/dynamic-type": dynamicType,
    // Import-free: the real one.
    "@/screens/account-detail-screen/selectors/select-change-tone": require("../../selectors/select-change-tone"),
    "@/screens/transactions-screen/entry-row/entry-row-flag": require("../../../transactions-screen/entry-row/entry-row-flag"),
    "@/screens/transactions-screen/entry-row/entry-row-date": require("../../../transactions-screen/entry-row/entry-row-date"),
    "@/common/number-locale": require("../../../../common/number-locale"),
    ...real,
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.AccountEntryRow;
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

const AccountEntryRow = load();
const transfer = {
  title: "Transfering accumulated savings to other account",
  flag: "!",
  directiveType: "Transaction",
  change: -4500,
  balance: 207.46,
  moneyScale: 2,
  units: null,
  postings: [],
  payee: null,
};
const broker = {
  ...transfer,
  title: "Broker",
  flag: "*",
  change: -100,
  balance: 380,
  units: { currency: "NWRB", scale: 0, cost: -1045 },
};
const balanceDirective = {
  ...transfer,
  title: "Assets:Brokerage:NWRB",
  flag: "*",
  directiveType: "Balance",
  change: 0,
};

describe("AccountEntryRow at enlarged text", () => {
  afterEach(() => {
    fontScale = 1;
    slots = [];
  });

  it("keeps the one-line row at ordinary sizes", () => {
    for (const scale of [1, 1.235]) {
      fontScale = scale;
      const row = AccountEntryRow({
        row: transfer,
        currency: "USD",
        onPress() {},
      });
      expect(flat(row.props.style).flexDirection).toBe("row");
      const title = findAll(row, (node) => node.type === "Text")[0];
      expect(title.props.numberOfLines).toBe(1);
    }
  });

  it("stacks values under a whole, wrapping name at accessibility sizes", () => {
    fontScale = 3.12;
    let pressed = 0;
    const row = AccountEntryRow({
      row: transfer,
      currency: "USD",
      onPress: () => (pressed += 1),
    });
    // The row's content is a fragment: [icon+name block, trailing values].
    const [main, trailing] = (row.children[0] as Node).children as Node[];
    const title = findAll(main, (node) => node.type === "Text")[0];

    expect(flat(row.props.style).flexDirection).toBe("column");
    expect(title.props.numberOfLines).toBe(undefined);
    expect(textOf(title)).toBe(transfer.title);
    expect(findAll(main, (node) => textOf(node) === "!").length > 0).toBe(true);
    expect(flat(trailing.props.style).alignItems).toBe("flex-start");
    expect(
      findAll(trailing, (node) => node.type === "AmountText").map(textOf),
    ).toEqual(["$-4500", "balance: $207.46"]);
    row.props.onPress();
    expect(pressed).toBe(1);
  });

  it("keeps commodity cost and directive badges when stacked", () => {
    fontScale = 3.12;
    const commodity = AccountEntryRow({ row: broker, currency: "USD" });
    expect(
      findAll(commodity, (node) => node.type === "AmountText").map(textOf),
    ).toEqual(["-100 NWRB", "$-1045 at cost", `balance: 380${NBSP}NWRB`]);
    expect(commodity.type).toBe("View");

    const directive = AccountEntryRow({
      row: balanceDirective,
      currency: "USD",
    });
    expect(
      findAll(directive, (node) => textOf(node) === "directiveBalance").length >
        0,
    ).toBe(true);
    expect(flat(directive.props.style).flexDirection).toBe("column");
  });
});

describe("AccountEntryRow accessibility", () => {
  it("names an actionable row as one button from its visible text", () => {
    const row = AccountEntryRow({
      row: transfer,
      currency: "USD",
      onPress() {},
    });
    expect(row.props.accessibilityRole).toBe("button");
    expect(row.props.accessibilityLabel).toBe(
      "Transfering accumulated savings to other account, $-4500, balance: $207.46, pending",
    );
  });

  it("includes a commodity row's cost and omits pending when cleared", () => {
    const row = AccountEntryRow({ row: broker, currency: "USD", onPress() {} });
    expect(row.props.accessibilityLabel).toBe(
      `Broker, -100 NWRB, $-1045 at cost, balance: 380${NBSP}NWRB`,
    );
  });

  // w21/559: Open, Pad and Close rows read alike without their chip.
  it("says the type chip a directive row draws", () => {
    const row = AccountEntryRow({ row: balanceDirective, currency: "USD" });
    const label = String(row.props.accessibilityLabel).split(", ");
    expect(label[0]).toBe(balanceDirective.title);
    expect(label[1]).toBe("directiveBalance");
  });

  it("names no chip for a transaction", () => {
    const row = AccountEntryRow({
      row: transfer,
      currency: "USD",
      onPress() {},
    });
    expect(String(row.props.accessibilityLabel).includes("directive")).toBe(
      false,
    );
  });

  it("leaves non-interactive directive rows without a button role", () => {
    const row = AccountEntryRow({ row: balanceDirective, currency: "USD" });
    expect(row.type).toBe("View");
    expect(row.props.accessibilityRole).toBe(undefined);
  });
});

describe("AccountEntryRow change color", () => {
  // Colored by raw sign, salary read in the error color and spending in the
  // success color on Income and Expenses pages (w0/033). The amount keeps its
  // ledger sign; only the color follows the effect on net worth.
  const colorOf = (change: number, netWorthSign?: 1 | -1) => {
    const tree = AccountEntryRow({
      row: { ...transfer, flag: "*", change },
      currency: "USD",
      netWorthSign,
    });
    const [amount] = findAll(
      tree,
      (node) => node.type === "AmountText" && textOf(node) === `$${change}`,
    );
    return flat(amount.props.style).color;
  };

  it("reads an asset's inflow favorable and outflow unfavorable", () => {
    expect(colorOf(250)).toBe("success");
    expect(colorOf(-250)).toBe("error");
    expect(colorOf(250, 1)).toBe("success");
  });

  it("reads spending unfavorable and a refund favorable on an Expenses page", () => {
    expect(colorOf(33.71, -1)).toBe("error");
    expect(colorOf(-12, -1)).toBe("success");
  });

  it("reads salary favorable on an Income page, keeping its negative sign", () => {
    expect(colorOf(-4639.7, -1)).toBe("success");
  });

  it("leaves a zero change neutral either way", () => {
    expect(colorOf(0)).toBe("neutral");
    expect(colorOf(0, -1)).toBe("neutral");
  });

  // w21/713: a 10-for-1 split's +90 shares read as a green gain.
  it("leaves units that moved at no cost neutral, and a buy favorable", () => {
    const unitsColor = (change: number, cost: number) => {
      const tree = AccountEntryRow({
        row: {
          ...transfer,
          flag: "*",
          change,
          units: { currency: "QANVDA", scale: 0, cost },
        },
        currency: "USD",
      });
      const [amount] = findAll(
        tree,
        (node) =>
          node.type === "AmountText" && textOf(node) === `${change} QANVDA`,
      );
      return flat(amount.props.style).color;
    };
    expect(unitsColor(90, 0)).toBe("neutral");
    expect(unitsColor(10, 1000)).toBe("success");
  });
});

// w21/781: only "!" was marked, so a planned grocery run at the top of the
// journal read as money already spent.
describe("AccountEntryRow for a planned entry", () => {
  const forecast = {
    ...transfer,
    title: "Qa20261020 Groceries",
    flag: "#",
    date: "2026-10-30",
    change: -60,
    balance: 440,
  };
  const texts = (tree: Node) =>
    findAll(tree, (node) => node.type === "Text").map(textOf);

  it("shows Forecast and Upcoming, and says both", () => {
    const row = AccountEntryRow({
      row: forecast,
      currency: "USD",
      onPress() {},
      today: "2026-10-23",
    });
    expect(texts(row).includes("entryForecast")).toBe(true);
    expect(texts(row).includes("entryUpcoming")).toBe(true);
    expect(row.props.accessibilityLabel).toBe(
      "Qa20261020 Groceries, entryUpcoming, $-60, balance: $440, entryForecast",
    );
  });

  it("leaves a booked past row as it was", () => {
    const booked = { ...forecast, flag: "*", date: "2026-10-06" };
    const row = AccountEntryRow({
      row: booked,
      currency: "USD",
      onPress() {},
      today: "2026-10-23",
    });
    expect(texts(row)).toEqual(["Qa20261020 Groceries"]);
    expect(row.props.accessibilityLabel).toBe(
      "Qa20261020 Groceries, $-60, balance: $440",
    );
  });

  it("keeps a balance row's own detail after Upcoming", () => {
    const row = AccountEntryRow({
      row: {
        ...balanceDirective,
        date: "2026-11-01",
        detail: { kind: "note", text: "Statement" },
      },
      currency: "USD",
      today: "2026-10-23",
    });
    expect(texts(row).includes("entryUpcoming · Statement")).toBe(true);
  });
});

// "Not booked, not counted" beside the name cut "Broker" to "Br…"
// (w23-routine/543).
describe("AccountEntryRow for a transaction that is not booked", () => {
  const sale = {
    ...transfer,
    title: "Broker",
    flag: "*",
    change: 0,
    balance: -80,
    detail: { kind: "narration", text: "sell more than held" },
  };
  const draw = (row: object) => {
    slots = [];
    return AccountEntryRow({ row, currency: "USD", onPress() {}, today: "" });
  };
  /** What the row draws, inside its touchable. */
  const drawn = (row: Node) =>
    row.children.flatMap((child) =>
      // `react` here has no Fragment, so a fragment has no type.
      (child as Node).type === undefined ? (child as Node).children : [child],
    ) as Node[];

  afterEach(() => {
    fontScale = 1;
    slots = [];
  });

  it("is the booked row with the words on a line of their own below it", () => {
    for (const scale of [1, 1.353, 1.786]) {
      fontScale = scale;
      const booked = draw(sale);
      const row = draw({ ...sale, notBooked: true });
      const [line, words, ...rest] = drawn(row);

      expect(rest.length).toBe(0);
      expect(flat(row.props.style).flexDirection).toBe("column");
      expect(textOf(words)).toBe("entryNotBooked");
      expect(flat(words.props.style).marginStart).toBe(scale < 1.5 ? 52 : 0);
      expect(JSON.stringify(drawn(line))).toBe(JSON.stringify(drawn(booked)));
      expect(flat(line.props.style).flexDirection).toBe(
        scale < 1.5 ? "row" : undefined,
      );
      expect(row.props.accessibilityLabel).toBe(
        `${booked.props.accessibilityLabel}, entryNotBooked`,
      );
    }
  });

  it("leaves the short marks beside the name", () => {
    for (const [flag, label] of [
      ["!", "!"],
      ["#", "entryForecast"],
      ["P", "pad"],
      ["R", "R"],
    ]) {
      const row = draw({ ...sale, flag });
      expect(flat(row.props.style).flexDirection).toBe("row");
      expect(
        findAll(
          row,
          (node) => node.type === "View" && textOf(node) === `Broker${label}`,
        ).length,
      ).toBe(1);
    }
  });
});

// w21/782: the row's change and balance went through a float.
describe("AccountEntryRow for an 18-decimal holding", () => {
  it("prints the ledger's digits for the change and the balance", () => {
    const eth = "1.234567890123456789";
    const tree = AccountEntryRow({
      row: {
        ...broker,
        change: Number(eth),
        balance: Number(eth),
        changeExact: eth,
        balanceExact: eth,
        units: { currency: "QAETH", scale: 18, cost: null },
      },
      currency: "USD",
    });
    expect(
      findAll(tree, (node) => node.type === "AmountText").map(textOf),
    ).toEqual([`${eth} QAETH (exact)`, `balance: ${eth} QAETH (exact)`]);
  });
});

// w23-routine/329: a commodity account's Open row read "+0 QACUTOFF" under
// its own "0 QACUTOFF" day, as did every Balance row asserting an unchanged
// count.
describe("AccountEntryRow units change with the real formatters", () => {
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
    "@/screens/account-detail-screen/utils/format-account-journal-balance": require("../../utils/format-account-journal-balance"),
  });
  const render = (change: number, scale: number, changeExact?: string) =>
    RealRow({
      row: {
        ...balanceDirective,
        title: "Assets:QaCutoff",
        directiveType: "Open",
        change,
        balance: 0,
        ...(changeExact === undefined ? {} : { changeExact }),
        units: { currency: "QACUTOFF", scale, cost: null },
      },
      currency: "USD",
    });
  const changeText = (change: number, scale: number, changeExact?: string) =>
    textOf(
      findAll(
        render(change, scale, changeExact),
        (node) => node.type === "AmountText",
      )[0],
    );

  it("leaves the sign off a change that shows as zero", () => {
    expect(changeText(0, 0)).toBe("0 QACUTOFF");
    expect(changeText(0, 18)).toBe("0.000000000000000000 QACUTOFF");
    expect(changeText(0.0004, 3)).toBe("0.000 QACUTOFF");
    expect(changeText(-0.0004, 3)).toBe("0.000 QACUTOFF");
  });

  it("keeps the sign of a change that shows", () => {
    expect(changeText(1, 0)).toBe("+1 QACUTOFF");
    expect(changeText(-100, 0)).toBe("-100 QACUTOFF");
    expect(changeText(0.0006, 3)).toBe("+0.001 QACUTOFF");
  });

  it("signs the ledger's own digits past a double's precision", () => {
    const eth = "1.234567890123456789";
    expect(changeText(Number(eth), 18, eth)).toBe(`+${eth} QACUTOFF`);
    expect(changeText(-Number(eth), 18, `-${eth}`)).toBe(`-${eth} QACUTOFF`);
  });

  it("says the unsigned zero to VoiceOver", () => {
    expect(String(render(0, 0).props.accessibilityLabel).split(", ")).toEqual([
      "Assets:QaCutoff",
      "directiveBalance",
      "0 QACUTOFF",
      `balance: 0${NBSP}QACUTOFF`,
    ]);
  });
});

// w23-routine/404: the "… at cost" caption under a commodity row wraps, and
// could leave "+" or German "1.045,00" at the end of a line with "$1,045.00"
// or "$" at the start of the next (w22/014). Its amount is now kept whole.
describe("AccountEntryRow's at-cost caption where it wraps", () => {
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
  });
  const { setNumberLocale } = require("../../../../common/number-locale");
  const costLine = () =>
    textOf(
      findAll(
        RealRow({
          row: { ...broker, units: { ...broker.units, cost: 1045 } },
          currency: "USD",
        }),
        (node) => node.type === "AmountText",
      ).filter((node) => textOf(node).endsWith(" at cost"))[0],
    );

  afterEach(() => {
    setNumberLocale("en");
    slots = [];
  });

  it("holds the sign to the symbol in English", () => {
    expect(costLine()).toBe(`+${String.fromCharCode(0x2060)}$1,045.00 at cost`);
  });

  it("holds the symbol to the number in German", () => {
    setNumberLocale("de");
    expect(costLine()).toBe(`+1.045,00${String.fromCharCode(0xa0)}$ at cost`);
  });
});

// w23-routine/405: the row's other lines wrap as well: "Balance: …" under the
// change, the other-currency change with its "Not in total" tag, and a
// foreign-only account's list of balances. Each amount on them stays whole.
describe("AccountEntryRow's balance and other-currency lines where they wrap", () => {
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
    "@/common/balance-display": require("../../../../common/balance-display"),
    "@/screens/account-detail-screen/utils/format-account-journal-balance": require("../../utils/format-account-journal-balance"),
    "@/screens/account-detail-screen/selectors/select-account-journal": require("../../selectors/select-account-journal"),
  });
  const { setNumberLocale } = require("../../../../common/number-locale");
  const fx = {
    ...transfer,
    flag: "*",
    change: -110,
    balance: -8000,
    otherChanges: [
      { currency: "EUR", number: 5570, scale: 2 },
      { currency: "BTC", number: -2, scale: 2 },
    ],
  };
  const foreignOnly = {
    ...transfer,
    flag: "*",
    change: 0,
    balance: 0,
    otherBalances: [
      { currency: "EUR", number: 5570, scale: 2 },
      { currency: "BTC", number: 2, scale: 2 },
    ],
  };
  const lines = (row: unknown) => {
    slots = [];
    cursor = 0;
    const tree = RealRow({ row, currency: "USD" });
    return findAll(
      tree,
      (node) => node.type === "AmountText" || node.type === "Text",
    )
      .map(textOf)
      .filter((text) => /\d/.test(text));
  };

  afterEach(() => {
    setNumberLocale("en");
    slots = [];
  });

  it("keeps each amount whole in English", () => {
    expect(lines(fx)).toEqual([
      "-$110.00",
      `+5,570.00${NBSP}EUR, -2.00${NBSP}BTC · valuationNotInTotalTag`,
      `balance: -${WJ}$8,000.00`,
    ]);
    expect(lines(foreignOnly)).toEqual([
      "$0.00",
      `balance: 5,570.00${NBSP}EUR, 2.00${NBSP}BTC`,
    ]);
  });

  it("keeps each amount whole in German, the symbol after the number", () => {
    setNumberLocale("de");
    const german = [...lines(fx), ...lines(foreignOnly)];
    expect(german).toEqual([
      "-110,00 $",
      `+5.570,00${NBSP}EUR, -2,00${NBSP}BTC · valuationNotInTotalTag`,
      `balance: -8.000,00${NBSP}$`,
      "0,00 $",
      `balance: 5.570,00${NBSP}EUR, 2,00${NBSP}BTC`,
    ]);
    // A change is one line that shrinks (`HERO_AMOUNT_FIT`) and keeps its
    // plain space; every line that wraps has none between a digit and a code
    // or symbol.
    for (const line of [german[1], german[2], german[4]]) {
      expect(/\d [A-Z$]/.test(line)).toBe(false);
    }
  });
});

// w23-routine/396: a EUR account on a USD ledger reads in units, and its Open
// row read "0 EUR", "Balance: 0 EUR" under a "0 EUR" day, below "+250.00 EUR";
// written in whole euros, its deposit read "+500 EUR" where Transactions reads
// "500.00 EUR". Money in another currency now reads at least its minor unit,
// as Transactions and the dashboard write it; a commodity and a fiat-coded
// ticker held at cost (NOK) keep their recorded digits.
describe("AccountEntryRow for an account read in units, from the journal to the row", () => {
  const journal = require("../../selectors/select-account-journal");
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
    "@/screens/account-detail-screen/utils/format-account-journal-balance": require("../../utils/format-account-journal-balance"),
    "@/screens/account-detail-screen/selectors/select-account-journal": journal,
  });
  const {
    isUnitsHeldAtCost,
    selectBalanceDisplay,
  } = require("../../../../common/balance-display");
  const account = "Assets:Bank:Qa";
  const open = {
    entry: {
      entry_hash: "open",
      date: "2026-10-01",
      directive_type: "Open",
      account,
    },
    change: {},
    balance: {},
  };
  const deposit = (number: string, currency: string) => ({
    entry: {
      entry_hash: "deposit",
      date: "2026-10-02",
      directive_type: "Transaction",
      payee: "Deposit",
      postings: [
        { account, units: { number, currency } },
        { account: "Equity:Qa", units: { number: `-${number}`, currency } },
      ],
    },
    change: { [currency]: number },
    balance: { [currency]: number },
  });

  /**
   * The deposit's and the Open row's change and balance as drawn, and each
   * day's total, newest first. `valued` is the balance at market value, which
   * decides, as account detail decides it, whether the units are held at cost.
   */
  function journalOf(currency: string, number: string, valued = {}) {
    const display = selectBalanceDisplay(valued, { [currency]: number }, "USD");
    const rows = journal.selectAccountJournalRows(
      "USD",
      [deposit(number, currency), open],
      { account, currency, heldAtCost: isUnitsHeldAtCost(display) },
    );
    return {
      rows: rows.map((row: Record<string, unknown>) => {
        const node = RealRow({ row, currency: "USD" });
        const change = textOf(
          findAll(node, (child) => child.type === "AmountText")[0],
        );
        const balance = String(node.props.accessibilityLabel)
          .split(", ")
          .find((part) => part.startsWith("balance: "));
        return `${change} | ${balance}`;
      }),
      days: journal
        .groupAccountJournalRowsToSections(rows, "USD")
        .map((day: { totalChange: string }) => day.totalChange),
    };
  }

  it("pads a foreign-currency account's Open row and its day to the cents", () => {
    expect(journalOf("EUR", "250.00")).toEqual({
      rows: [
        `+250.00 EUR | balance: 250.00${NBSP}EUR`,
        `0.00 EUR | balance: 0.00${NBSP}EUR`,
      ],
      days: ["+250.00 EUR", "0.00 EUR"],
    });
  });

  it("pads whole euros as Transactions writes them", () => {
    expect(journalOf("EUR", "500")).toEqual({
      rows: [
        `+500.00 EUR | balance: 500.00${NBSP}EUR`,
        `0.00 EUR | balance: 0.00${NBSP}EUR`,
      ],
      days: ["+500.00 EUR", "0.00 EUR"],
    });
  });

  it("follows each currency's minor unit: none for the yen, three for the dinar", () => {
    expect(journalOf("JPY", "1500")).toEqual({
      rows: [
        `+1,500 JPY | balance: 1,500${NBSP}JPY`,
        `0 JPY | balance: 0${NBSP}JPY`,
      ],
      days: ["+1,500 JPY", "0 JPY"],
    });
    expect(journalOf("KWD", "12.5")).toEqual({
      rows: [
        `+12.500 KWD | balance: 12.500${NBSP}KWD`,
        `0.000 KWD | balance: 0.000${NBSP}KWD`,
      ],
      days: ["+12.500 KWD", "0.000 KWD"],
    });
  });

  it("keeps a commodity and a fiat-coded lot held at cost at their recorded digits", () => {
    expect(journalOf("VTI", "10", { USD: "2500.00" })).toEqual({
      rows: [`+10 VTI | balance: 10${NBSP}VTI`, `0 VTI | balance: 0${NBSP}VTI`],
      days: ["+10 VTI", "0 VTI"],
    });
    expect(journalOf("NOK", "10", { USD: "300.00" })).toEqual({
      rows: [`+10 NOK | balance: 10${NBSP}NOK`, `0 NOK | balance: 0${NBSP}NOK`],
      days: ["+10 NOK", "0 NOK"],
    });
  });
});

// w23-routine/451: a money row printed a double's digits once an amount passed
// 15 significant digits: "Balance: $246,914,702.5765432" for a journal balance
// of 246914702.57654322 USD, beside the header's "$246,914,702.58".
describe("AccountEntryRow for money of more digits than a double holds", () => {
  const journal = require("../../selectors/select-account-journal");
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
    "@/screens/account-detail-screen/utils/format-account-journal-balance": require("../../utils/format-account-journal-balance"),
    "@/screens/account-detail-screen/selectors/select-account-journal": journal,
  });
  const vault = (date: string, change: string, balance: string) => ({
    entry: {
      entry_hash: date,
      date,
      directive_type: "Transaction",
      payee: "Vault",
      postings: [
        { account: "Assets:Vault", units: { number: change, currency: "USD" } },
      ],
    },
    change: { USD: change },
    balance: { USD: balance },
  });
  const drawn = (items: unknown[]) =>
    journal
      .selectAccountJournalRows("USD", items)
      .map((row: Record<string, unknown>) => {
        slots = [];
        cursor = 0;
        const node = RealRow({ row, currency: "USD" });
        return String(node.props.accessibilityLabel).split(", ").slice(1);
      });

  it("prints the ledger's digits for the change and the balance", () => {
    expect(
      drawn([
        vault("2026-12-19", "12345678901234.56", "12345925815937.13654322"),
        vault("2026-12-18", "-0.12345678", "246914702.57654322"),
        vault("2026-12-16", "-987654321.123456789", "246914702.70"),
      ]),
    ).toEqual([
      ["+$12,345,678,901,234.56", "balance: $12,345,925,815,937.13654322"],
      ["-$0.12345678", "balance: $246,914,702.57654322"],
      ["-$987,654,321.123456789", "balance: $246,914,702.70"],
    ]);
  });

  it("still rounds the ledger's computed 10/3 USD to the cents written", () => {
    const third = "3.333333333333333333333333333";
    expect(
      drawn([
        vault("2026-09-06", `-${third}`, "35.41666666666666666666666667"),
        vault("2026-09-05", "-1.00", "38.75"),
      ]),
    ).toEqual([
      ["-$3.33", "balance: $35.42"],
      ["-$1.00", "balance: $38.75"],
    ]);
  });
});

// w23-routine/336: at the default text size an 18-decimal ETH change kept its
// full width beside a one-line title, so the payee read "qa-2026…" on the
// account's own page and "qa-202612…" on the Income page. A row whose change
// or a caption under it takes more than half of it now stacks, as
// Transactions rows do (w23-routine/328).
describe("AccountEntryRow with a trailing line wider than half the row", () => {
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
    "@/screens/account-detail-screen/utils/format-account-journal-balance": require("../../utils/format-account-journal-balance"),
    "@/screens/account-detail-screen/selectors/select-account-journal": require("../../selectors/select-account-journal"),
  });
  // Account detail lists its rows at the full width of the 390 pt iPhone.
  const ROW_WIDTH = 390;

  /** The row as laid out at `scale` after its first layout pass. */
  function layOut(
    row: Record<string, unknown>,
    scale: number,
    onPress?: () => void,
  ) {
    fontScale = scale;
    slots = [];
    cursor = 0;
    const props = { row, currency: "USD", onPress, netWorthSign: -1 };
    RealRow(props).props.onLayout?.({
      nativeEvent: { layout: { width: ROW_WIDTH } },
    });
    cursor = 0;
    const tree = RealRow(props);
    const trailing = (tree.children[0] as Node).children[1] as Node;
    return {
      tree,
      stacked: flat(tree.props.style).flexDirection === "column",
      title: findAll(tree, (node) => node.type === "Text")[0],
      detail: findAll(
        tree,
        (node) => node.props.testID === "account-entry-detail",
      )[0],
      trailing,
      change: findAll(trailing, (node) => node.type === "AmountText")[0],
      lines: findAll(
        trailing,
        (node) => node.type === "AmountText" || node.type === "Text",
      ).map(textOf),
    };
  }

  afterEach(() => {
    fontScale = 1;
    slots = [];
  });

  const eth = "0.002345678901234567";
  const reward = {
    key: "reward",
    title: "qa-20261210-eth",
    date: "2026-09-11",
    flag: "*",
    directiveType: "Transaction",
    detail: { kind: "narration", text: "Staking reward" },
    postings: [],
    payee: "qa-20261210-eth",
  };
  // The fixture's staking reward on its own account's page, read in ETH.
  const onEthAccount = {
    ...reward,
    change: Number(eth),
    balance: Number(eth),
    changeExact: eth,
    balanceExact: eth,
    units: { currency: "ETH", scale: 18, cost: null },
  };
  // The same entry on the Income page, read in dollars: the ETH it moved is
  // outside the total.
  const onIncome = {
    ...reward,
    change: 0,
    balance: -8000,
    moneyScale: 2,
    units: null,
    otherChanges: [
      { currency: "ETH", number: -Number(eth), scale: 18, exact: `-${eth}` },
    ],
  };
  const acme = {
    ...reward,
    key: "acme",
    title: "ACME CORP",
    payee: "ACME CORP",
    detail: { kind: "narration", text: "Salary" },
    change: -4000,
    balance: -8000,
    moneyScale: 2,
    units: null,
  };
  const open = {
    ...acme,
    key: "open",
    title: "Income:QA20261210:Staking",
    directiveType: "Open",
    detail: undefined,
    change: 0,
    balance: 0,
  };

  it("stacks a 25-character units change at the default size", () => {
    const row = layOut(onEthAccount, 1);
    expect(row.lines).toEqual([`+${eth} ETH`, `balance: ${eth}${NBSP}ETH`]);
    expect(row.stacked).toBe(true);
    // The figures take their own line at the leading edge.
    expect(flat(row.trailing.props.style).alignItems).toBe("flex-start");
  });

  it("stacks the Income page's ETH change outside the total", () => {
    const row = layOut(onIncome, 1);
    expect(row.lines).toEqual([
      `-${eth}${NBSP}ETH`,
      "valuationNotInTotalTag",
      `balance: -${WJ}$8,000.00`,
    ]);
    expect(row.stacked).toBe(true);
  });

  it("stacks a short change when a caption under it is wider than half the row", () => {
    const row = layOut(
      {
        ...acme,
        otherChanges: [
          { currency: "ETH", number: Number(eth), scale: 18, exact: eth },
        ],
      },
      1,
    );
    expect(row.lines).toEqual([
      "-$4,000.00",
      `+${eth}${NBSP}ETH · valuationNotInTotalTag`,
      `balance: -${WJ}$8,000.00`,
    ]);
    expect(row.stacked).toBe(true);
  });

  // w23-routine/391: Persian's zero `۰` is a dot at mid height, so the middle
  // dot after the other change's digits read as one more zero.
  it("joins the other change and its tag with the Persian comma in Persian", () => {
    const {
      formatOtherChanges,
    } = require("../../selectors/select-account-journal");
    const { setNumberLocale } = require("../../../../common/number-locale");
    const otherChanges = [{ currency: "EUR", number: 12, scale: 2 }];
    try {
      setNumberLocale("fa");
      const caption = layOut({ ...acme, otherChanges }, 1).lines[1];
      expect(caption).toBe(
        `${formatOtherChanges(otherChanges)}، valuationNotInTotalTag`,
      );
      expect(/\p{Nd}/u.test(caption)).toBe(true);
      expect(caption.includes("·")).toBe(false);
    } finally {
      setNumberLocale("en");
    }
  });

  it("keeps the payee and its detail on their usual lines when it stacks", () => {
    const row = layOut(onEthAccount, 1);
    expect(textOf(row.title)).toBe("qa-20261210-eth");
    expect(row.title.props.numberOfLines).toBe(1);
    expect(textOf(row.detail)).toBe("Staking reward");
    expect(row.detail.props.numberOfLines).toBe(2);
  });

  it("keeps -$4,000.00 and an Open row's $0.00 beside the name at ordinary sizes", () => {
    for (const scale of [0.823, 1, 1.118, 1.235]) {
      const salary = layOut(acme, scale);
      expect(salary.lines).toEqual(["-$4,000.00", `balance: -${WJ}$8,000.00`]);
      expect(salary.stacked).toBe(false);
      expect(salary.title.props.numberOfLines).toBe(1);

      const opened = layOut(open, scale);
      expect(opened.lines).toEqual(["$0.00", "balance: $0.00"]);
      expect(opened.stacked).toBe(false);
    }
  });

  it("sets the change on one line that shrinks rather than wraps or ellipsizes", () => {
    for (const row of [onEthAccount, onIncome, acme]) {
      const { change } = layOut(row, 1);
      expect(change.props.numberOfLines).toBe(1);
      expect(change.props.adjustsFontSizeToFit).toBe(true);
      expect(change.props.ellipsizeMode).toBe(undefined);
    }
  });

  it("keeps the tap target, the pending badge and the VoiceOver label when it stacks", () => {
    let presses = 0;
    const pending = { ...onEthAccount, flag: "!" };
    const row = layOut(pending, 1, () => (presses += 1));
    expect(row.stacked).toBe(true);
    expect(row.tree.type).toBe("TouchableOpacity");
    expect(row.tree.props.accessibilityLabel).toBe(
      `qa-20261210-eth, Staking reward, +${eth} ETH, balance: ${eth}${NBSP}ETH, pending`,
    );
    expect(
      findAll(row.tree, (node) => node.type === "Text")
        .map(textOf)
        .includes("!"),
    ).toBe(true);
    row.tree.props.onPress();
    expect(presses).toBe(1);
  });

  it("still stacks every row at the accessibility sizes, with a wrapping name", () => {
    for (const scale of [1.786, 2.143]) {
      const row = layOut(acme, scale);
      expect(row.stacked).toBe(true);
      expect(row.title.props.numberOfLines).toBe(undefined);
    }
  });

  it("keeps the side-by-side row until the row is measured", () => {
    slots = [];
    cursor = 0;
    const row = RealRow({ row: onEthAccount, currency: "USD" });
    expect(flat(row.props.style).flexDirection).toBe("row");
  });

  // w23-routine/460: the figures began where the name column ends, so a cut
  // name, a chip or the "!" badge touched "Balance: $83,250.03".
  it("leaves Transactions' gap between the name and the figures beside it", () => {
    const long = { ...acme, title: "Investing 60% of cash in RGAGX" };
    for (const row of [long, { ...long, flag: "!" }, open]) {
      const beside = layOut(row, 1);
      expect(beside.stacked).toBe(false);
      expect(flat(beside.trailing.props.style).marginStart).toBe(8);
      // Under the name there is nothing to clear: the figures line up with
      // the icon.
      const under = layOut(row, 1.786);
      expect(under.stacked).toBe(true);
      expect(flat(under.trailing.props.style).marginStart).toBe(0);
    }
  });

  it("counts that gap in the figures' half of the row", () => {
    const coins = (change: number) =>
      layOut(
        {
          ...reward,
          change,
          balance: 0,
          units: { currency: "FIXC", scale: 0, cost: null },
        },
        1,
      );
    // Half of the row is 179 pt: 168 pt of figures leave room for the gap,
    // 176.4 pt do not.
    const fits = coins(-34567890123);
    expect(fits.lines[0]).toBe("-34,567,890,123 FIXC");
    expect(fits.stacked).toBe(false);
    const over = coins(-234567890123);
    expect(over.lines[0]).toBe("-234,567,890,123 FIXC");
    expect(over.stacked).toBe(true);
  });
});

// w23-routine/344: at the default text size a note was cut at its second line
// ("…the float…"), and a Note row does not open, so the rest could not be read
// anywhere in the app. A row that does not open now shows its whole text; a
// transaction's narration keeps two lines, since its row opens the rest.
describe("AccountEntryRow for a note longer than two lines", () => {
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
    "@/screens/account-detail-screen/utils/format-account-journal-balance": require("../../utils/format-account-journal-balance"),
    "@/screens/account-detail-screen/selectors/select-account-journal": require("../../selectors/select-account-journal"),
  });
  const ROW_WIDTH = 390;

  /** The row at `scale` after its first layout pass, and its detail line. */
  function layOut(
    row: Record<string, unknown>,
    scale = 1,
    onPress?: () => void,
  ) {
    fontScale = scale;
    slots = [];
    cursor = 0;
    const props = { row, currency: "USD", onPress, today: "2026-12-10" };
    RealRow(props).props.onLayout?.({
      nativeEvent: { layout: { width: ROW_WIDTH } },
    });
    cursor = 0;
    const tree = RealRow(props);
    const [detail] = findAll(
      tree,
      (node) => node.props.testID === "account-entry-detail",
    );
    return { tree, detail };
  }

  afterEach(() => {
    fontScale = 1;
    slots = [];
  });

  // The QA run's probe, as `selectAccountJournalRows` hands it over.
  const longComment =
    "qa-20261210-mqa1704 Counted the till after the market: the float was " +
    "short by three dollars, so I took them from the coin jar. The jar now " +
    "holds the August receipts and the parking stubs that still need sorting " +
    "before the monthly review with the bookkeeper on Friday.";
  const note = {
    key: "note-long",
    title: "Assets:Cash",
    date: "2026-08-30",
    directiveType: "Note",
    detail: { kind: "note", text: longComment },
    change: 0,
    balance: 49.75,
    moneyScale: 2,
    units: null,
    postings: [],
  };
  const shortNote = {
    ...note,
    key: "note-short",
    date: "2026-08-31",
    detail: { kind: "note", text: "qa-20261210-mqa1704 short note" },
  };

  it("shows the whole note on its row at every standard text size", () => {
    for (const scale of [0.823, 1, 1.118, 1.235]) {
      const { tree, detail } = layOut(note, scale);
      expect(textOf(detail)).toBe(longComment);
      expect(detail.props.numberOfLines).toBe(undefined);
      // It still does not open: the text is all on the row.
      expect(tree.type).toBe("View");
    }
  });

  it("lets VoiceOver read the whole note after its chip", () => {
    const { tree } = layOut(note);
    expect(tree.props.accessibilityLabel).toBe(
      `Assets:Cash, note, ${longComment}, $0.00, balance: $49.75`,
    );
  });

  it("leaves a short note as it was", () => {
    const { detail } = layOut(shortNote);
    expect(textOf(detail)).toBe("qa-20261210-mqa1704 short note");
    expect(detail.props.numberOfLines).toBe(undefined);
  });

  it("shows a document's whole path", () => {
    const path =
      "documents/Assets/Cash/2026/08/qa-20261210-mqa1704-till-count-" +
      "after-the-market-with-the-coin-jar-receipts-and-parking-stubs.pdf";
    const { detail } = layOut({
      ...note,
      directiveType: "Document",
      detail: { kind: "document", text: path },
    });
    expect(textOf(detail)).toBe(path);
    expect(detail.props.numberOfLines).toBe(undefined);
  });

  it("keeps an upcoming note whole after Upcoming", () => {
    const { detail } = layOut({ ...note, date: "2026-12-31" });
    expect(textOf(detail)).toBe(`entryUpcoming · ${longComment}`);
    expect(detail.props.numberOfLines).toBe(undefined);
  });

  it("still clamps a transaction's narration to two lines, which its row opens", () => {
    let presses = 0;
    const { tree, detail } = layOut(
      {
        ...note,
        key: "till",
        title: "Market",
        payee: "Market",
        flag: "*",
        directiveType: "Transaction",
        detail: { kind: "narration", text: longComment },
        change: -3,
      },
      1,
      () => (presses += 1),
    );
    expect(textOf(detail)).toBe(longComment);
    expect(detail.props.numberOfLines).toBe(2);
    expect(tree.type).toBe("TouchableOpacity");
    tree.props.onPress();
    expect(presses).toBe(1);
  });

  it("wraps every detail in full at the accessibility sizes, as before", () => {
    for (const kind of ["note", "narration"]) {
      const { detail } = layOut(
        { ...note, detail: { kind, text: longComment } },
        1.786,
      );
      expect(detail.props.numberOfLines).toBe(undefined);
    }
  });
});

// w23-routine/348: an Open, Balance or Note row is titled with its account, and
// the title was cut at its end, so on Japan's page the Open rows for Hotels,
// Trains and Temples all read "Expenses:Qa202612…". An account name is now cut
// in the middle, as on the Accounts tab, so its leaf stays; a payee or
// narration keeps its tail cut.
describe("AccountEntryRow title cut", () => {
  const journal = require("../../selectors/select-account-journal");
  const RealRow = load({
    "@/screens/account-detail-screen/selectors/select-account-journal": journal,
  });
  const japan = "Expenses:Qa20261210M1755:Travel:Japan";
  // As `selectAccountJournalRows` hands them over on Japan's page.
  const rows: Record<string, unknown>[] = journal.selectAccountJournalRows(
    "USD",
    [
      ...["Tokyo:Hotels", "Tokyo:Trains", "Kyoto:Temples"].map((leaf) => ({
        entry: {
          entry_hash: leaf,
          date: "2026-09-01",
          directive_type: "Open",
          account: `${japan}:${leaf}`,
        },
        change: {},
        balance: { USD: 0 },
      })),
      {
        entry: {
          entry_hash: "note",
          date: "2026-09-02",
          directive_type: "Note",
          account: `${japan}:Tokyo:Hotels`,
          comment: "qa-20261210 booked",
        },
        change: {},
        balance: { USD: 0 },
      },
      {
        entry: {
          entry_hash: "ryokan",
          date: "2026-09-03",
          directive_type: "Transaction",
          flag: "*",
          payee: "Ryokan Sawanoya, Yanaka, Taito-ku, Tokyo",
          narration: "Two nights",
        },
        change: { USD: -240 },
        balance: { USD: -240 },
      },
    ],
  );
  const titleOf = (row: Record<string, unknown>) => {
    const tree = RealRow({ row, currency: "USD" });
    return { tree, title: findAll(tree, (node) => node.type === "Text")[0] };
  };

  afterEach(() => {
    fontScale = 1;
    slots = [];
  });

  it("cuts a directive's account name in the middle, keeping its leaf", () => {
    for (const row of rows.slice(0, 4)) {
      const { title } = titleOf(row);
      expect(title.props.numberOfLines).toBe(1);
      expect(title.props.ellipsizeMode).toBe("middle");
    }
    expect(rows.slice(0, 4).map((row) => textOf(titleOf(row).title))).toEqual([
      `${japan}:Tokyo:Hotels`,
      `${japan}:Tokyo:Trains`,
      `${japan}:Kyoto:Temples`,
      `${japan}:Tokyo:Hotels`,
    ]);
  });

  it("keeps a payee's tail cut", () => {
    const { title } = titleOf(rows[4]);
    expect(textOf(title)).toBe("Ryokan Sawanoya, Yanaka, Taito-ku, Tokyo");
    expect(title.props.numberOfLines).toBe(1);
    expect(title.props.ellipsizeMode).toBe("tail");
  });

  it("still gives VoiceOver the whole account name", () => {
    expect(titleOf(rows[1]).tree.props.accessibilityLabel).toBe(
      `${japan}:Tokyo:Trains, open, $0, balance: $0`,
    );
  });

  it("still wraps a whole title at the accessibility sizes", () => {
    fontScale = 1.786;
    for (const row of rows) {
      const { title } = titleOf(row);
      expect(title.props.numberOfLines).toBe(undefined);
    }
  });
});

// w23-routine/413: at AX2 the Open row for the stock
// `Expenses:Entertainment:Streaming` wrapped inside its words, "Expenses:Ente" /
// "rtainment:Stre" / "aming": UAX #14 does not break at a colon between
// letters, so iOS broke the unbroken name by character. Where the title wraps,
// an account now breaks only after a colon, as the header above it does
// (w21/1013), and still in full. The default size keeps 348's one middle-cut
// line on the plain name.
describe("AccountEntryRow account title where it wraps", () => {
  const ZWSP = String.fromCharCode(0x200b);
  const STREAMING = "Expenses:Entertainment:Streaming";
  const journal = require("../../selectors/select-account-journal");
  const RealRow = load({
    "@/screens/account-detail-screen/selectors/select-account-journal": journal,
  });
  // As `selectAccountJournalRows` hands them over on Streaming's page.
  const rows: Record<string, unknown>[] = journal.selectAccountJournalRows(
    "USD",
    [
      {
        entry: {
          entry_hash: "open",
          date: "2026-01-01",
          directive_type: "Open",
          account: STREAMING,
        },
        change: {},
        balance: { USD: 0 },
      },
      {
        entry: {
          entry_hash: "netflix",
          date: "2026-02-10",
          directive_type: "Transaction",
          flag: "*",
          payee: "NETFLIX",
          narration: "Streaming subscription",
        },
        change: { USD: 15.49 },
        balance: { USD: 15.49 },
      },
    ],
  );
  const open = rows.find((row) => row.titleIsAccount)!;
  const netflix = rows.find((row) => row.title === "NETFLIX")!;
  const titleOf = (row: Record<string, unknown>) => {
    const tree = RealRow({ row, currency: "USD" });
    return { tree, title: findAll(tree, (node) => node.type === "Text")[0] };
  };

  afterEach(() => {
    fontScale = 1;
    slots = [];
  });

  it("breaks an Open row's account only after a colon at AX2, in full", () => {
    expect(open.titleIsAccount).toBe(true);
    for (const scale of [1.786, 2.143, 3.12]) {
      fontScale = scale;
      const { title } = titleOf(open);
      expect(textOf(title).split(ZWSP)).toEqual([
        "Expenses:",
        "Entertainment:",
        "Streaming",
      ]);
      expect(title.props.numberOfLines).toBe(undefined);
    }
  });

  it("keeps the plain name on one middle-cut line at the default size", () => {
    for (const scale of [1, 1.235]) {
      fontScale = scale;
      const { title } = titleOf(open);
      expect(title.children).toEqual([STREAMING]);
      expect(title.props.numberOfLines).toBe(1);
      expect(title.props.ellipsizeMode).toBe("middle");
    }
  });

  it("gives VoiceOver the account without the breaks", () => {
    fontScale = 2.143;
    const { tree, title } = titleOf(open);
    expect(tree.props.accessibilityLabel).toBe(
      `${STREAMING}, open, $0, balance: $0`,
    );
    // The title Text too (w23-routine/414).
    expect(title.props.accessibilityLabel).toBe(STREAMING);
    expect(brokenLabels(tree)).toEqual([]);
  });

  it("leaves a payee as it is, a colon in it too", () => {
    fontScale = 2.143;
    expect(titleOf(netflix).title.children).toEqual(["NETFLIX"]);
    const titled = { ...netflix, title: "Re: Invoice:42" };
    expect(titleOf(titled).title.children).toEqual(["Re: Invoice:42"]);
  });
});

// w23-routine/387: in German a balance assertion's row read "Saldo 1.250 KWD"
// over its own "Saldo: 1,250 KWD", and German takes the first for 1250. The
// row writes the asserted and "Off by" amounts in the app language when it
// renders, as it writes the running balance.
describe("AccountEntryRow balance assertion in the app language", () => {
  const journal = require("../../selectors/select-account-journal");
  const { setNumberLocale } = require("../../../../common/number-locale");
  const RealRow = load({
    "@/common/number-utils": require("../../../../common/number-utils"),
    "@/screens/account-detail-screen/utils/format-account-journal-balance": require("../../utils/format-account-journal-balance"),
    "@/screens/account-detail-screen/selectors/select-account-journal": journal,
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, values?: { amount?: string }) =>
          values?.amount ? `${key} ${values.amount}` : key,
      }),
    },
  });
  // As `selectAccountJournalRows` hands them over: an assertion that held and
  // one that was 0.250 off.
  const [held, failed] = journal.selectAccountJournalRows("KWD", [
    {
      entry: {
        entry_hash: "held",
        date: "2026-12-05",
        directive_type: "Balance",
        account: "Assets:Qa-Kwd",
        amount: { number: "1.250", currency: "KWD" },
        diff_amount: null,
      },
      change: {},
      balance: { KWD: "1.250" },
    },
    {
      entry: {
        entry_hash: "failed",
        date: "2026-12-06",
        directive_type: "Balance",
        account: "Assets:Qa-Kwd",
        amount: { number: "1500.000", currency: "KWD" },
        tolerance: "0.005",
        diff_amount: { number: "-0.250", currency: "KWD" },
      },
      change: {},
      balance: { KWD: "1.250" },
    },
  ]);

  afterEach(() => {
    setNumberLocale("en");
    slots = [];
  });

  const lines = (row: unknown) => {
    slots = [];
    cursor = 0;
    const tree = RealRow({ row, currency: "KWD" });
    const byTestID = (testID: string) =>
      findAll(tree, (node) => node.props.testID === testID).map(textOf);
    return {
      detail: byTestID("account-entry-detail"),
      offBy: byTestID("account-entry-off-by"),
      balance: findAll(tree, (node) => node.type === "AmountText")
        .map(textOf)
        .filter((text) => text.startsWith("balance:")),
    };
  };

  // Each kept whole where its line wraps: a no-break space before the code
  // (w23-routine/405).
  const written: Record<string, [held: string, failed: string, off: string]> = {
    en: [`1.250${NBSP}KWD`, `1,500.000 ~ 0.005${NBSP}KWD`, `-0.250${NBSP}KWD`],
    de: [`1,250${NBSP}KWD`, `1.500,000 ~ 0,005${NBSP}KWD`, `-0,250${NBSP}KWD`],
    fa: [`۱٫۲۵۰${NBSP}KWD`, `۱٬۵۰۰٫۰۰۰ ~ ۰٫۰۰۵${NBSP}KWD`, `-۰٫۲۵۰${NBSP}KWD`],
  };
  for (const [locale, [heldAmount, failedAmount, off]] of Object.entries(
    written,
  )) {
    it(`writes the asserted amount as its running balance in ${locale}`, () => {
      setNumberLocale(locale);
      expect(lines(held)).toEqual({
        detail: [`balance ${heldAmount}`],
        offBy: [],
        balance: [`balance: ${heldAmount}`],
      });
    });

    it(`writes a failed assertion and how far it was off in ${locale}`, () => {
      setNumberLocale(locale);
      expect(lines(failed)).toEqual({
        detail: [`balance ${failedAmount}`],
        offBy: [`balanceOffBy ${off}`],
        balance: [`balance: ${heldAmount}`],
      });
    });
  }
});
