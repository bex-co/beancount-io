import fs from "fs";
import path from "path";
import ts from "typescript";
import { partSeparator, percentSign, setNumberLocale } from "../number-locale";
import { labelRowAmount } from "../currency-util";
import { formatChangePercent } from "../d3/change-percent";
import {
  formatPercentWhole,
  formatExactUnits,
  formatMoneyWithCurrency,
  formatShortMoneyWithCurrency,
  formatSignedMoneyWithCode,
  formatSignedMoneyWithCurrency,
  formatUnits,
  groupThousands,
  wholeProgressPercent,
} from "../number-utils";

// w21/882: a chart's ticks followed the app language while the amounts beside
// them were always English, so a German reader met "1,5 Tsd. €" over "€1,500.50".
describe("full amounts in the app language", () => {
  afterEach(() => setNumberLocale("en"));

  it("keeps English and Chinese as they were", () => {
    for (const locale of ["en", "zh"]) {
      setNumberLocale(locale);
      expect(formatMoneyWithCurrency(1500.5, "EUR")).toBe("€1,500.50");
      expect(formatSignedMoneyWithCurrency(-1500.5, "USD")).toBe("-$1,500.50");
    }
  });

  it("writes German with a decimal comma and the euro after", () => {
    setNumberLocale("de");
    expect(formatMoneyWithCurrency(1500.5, "EUR")).toBe("1.500,50 €");
    expect(formatSignedMoneyWithCurrency(-1234567.5, "EUR")).toBe(
      "-1.234.567,50 €",
    );
    expect(groupThousands(1234.5)).toBe("1.234,50");
  });

  it("agrees with the axis beside it on separators and symbol position", () => {
    setNumberLocale("de");
    const tick = formatShortMoneyWithCurrency(1500, "EUR", "de");
    const amount = formatMoneyWithCurrency(1500, "EUR");
    expect(tick).toBe("1,5 Tsd. €");
    expect(amount.endsWith(" €")).toBe(true);
    expect(amount.includes(",")).toBe(true);
  });

  it("keeps the currency before the number where the language does", () => {
    setNumberLocale("nl");
    expect(formatMoneyWithCurrency(1500.5, "EUR")).toBe("€1.500,50");
    setNumberLocale("pt");
    expect(formatSignedMoneyWithCurrency(-2500, "USD")).toBe("-$2.500,00");
  });

  it("uses a narrow no-break space in French and no-break spaces in Russian", () => {
    setNumberLocale("fr");
    expect(formatMoneyWithCurrency(1234567.89, "EUR")).toBe("1 234 567,89 €");
    setNumberLocale("ru");
    expect(formatMoneyWithCurrency(1234567.89, "EUR")).toBe("1 234 567,89 €");
  });

  it("leaves a four-digit whole ungrouped where the language does", () => {
    setNumberLocale("es");
    expect(formatMoneyWithCurrency(1500.5, "EUR")).toBe("1500,50 €");
    expect(formatMoneyWithCurrency(15000.5, "EUR")).toBe("15.000,50 €");
  });

  it("writes Persian digits and separators, keeping a zero a zero", () => {
    setNumberLocale("fa");
    expect(formatMoneyWithCurrency(1500.5, "USD")).toBe("$۱٬۵۰۰٫۵۰");
    expect(formatSignedMoneyWithCurrency(-0.001, "USD")).toBe("$۰٫۰۰");
  });

  it("localizes the code-labelled forms: units, exact units, row labels", () => {
    setNumberLocale("de");
    expect(formatUnits(1234.5, "RGAGX", 3)).toBe("1.234,500 RGAGX");
    expect(formatExactUnits("-1234.50", "BTC")).toBe("-1.234,50 BTC");
    expect(formatSignedMoneyWithCode(-1234.5, "CAD")).toBe("-1.234,50 CAD");
    expect(labelRowAmount("1,234.50", "USD")).toBe("1.234,50 $");
    expect(labelRowAmount("1,234.50", "CAD")).toBe("1.234,50 CAD");
  });
});

// w22/042: Reports' category shares printed a Latin "100%" under Persian-digit
// amounts, and the chart change row ended in a Latin "%" after Persian digits;
// the translated sentences already wrote "٪" (w21/991).
describe("percentages in the app language", () => {
  afterEach(() => setNumberLocale("en"));

  it("keeps the percent sign everywhere but Persian, spaced in de, fr and sk", () => {
    for (const locale of [
      ...["en", "zh", "bg", "ca", "es", "nl", "pt", "ru", "uk"],
      ...["en-US", "xx"],
    ]) {
      setNumberLocale(locale);
      expect([locale, percentSign()]).toEqual([locale, "%"]);
    }
    for (const locale of ["de", "fr", "sk", "de-AT"]) {
      setNumberLocale(locale);
      expect([locale, percentSign()]).toEqual([locale, "\u00a0%"]);
    }
    setNumberLocale("fa");
    expect(percentSign()).toBe("\u066a");
  });

  it("writes a whole share in the language's digits and sign", () => {
    expect(formatPercentWhole(100)).toBe("100%");
    setNumberLocale("de");
    expect(formatPercentWhole(38)).toBe("38\u00a0%");
    setNumberLocale("fa");
    expect(formatPercentWhole(100)).toBe("۱۰۰٪");
    expect(formatPercentWhole(0)).toBe("۰٪");
    expect(formatPercentWhole("<1")).toBe("<۱٪");
  });

  // w23-routine/370: the Budget card printed "100%" beside "Above target" for
  // $10.00 of $9.96 and "0%" beside $10.00 of $2,500.
  it("prints a budget's progress without crossing 100 or reaching 0", () => {
    const label = (percent: number) =>
      formatPercentWhole(wholeProgressPercent(percent));
    expect(label(100.4)).toBe("101%");
    expect(label((10 / 9.96) * 100)).toBe("101%");
    expect(label(99.52)).toBe("99%");
    expect(label(100)).toBe("100%");
    expect(label(0.4)).toBe("<1%");
    expect(label((10 / 2500) * 100)).toBe("<1%");
    expect(label(0)).toBe("0%");
    setNumberLocale("fa");
    expect(label(0.4)).toBe("<۱٪");
    expect(label(100.4)).toBe("۱۰۱٪");
  });

  it("writes the chart change row's percentage the same way", () => {
    expect(formatChangePercent(0.63).text).toBe("+0.63%");
    setNumberLocale("de");
    expect(formatChangePercent(-12.5).text).toBe("-12,50\u00a0%");
    setNumberLocale("fa");
    expect(formatChangePercent(0.63).text).toBe("+۰٫۶۳٪");
    expect(formatChangePercent(-1234.5).text).toBe("-۱٬۲۳۴٫۵۰٪");
    expect(formatChangePercent(-75.125).text).toBe("-۷۵٫۱۳٪");
  });

  it("is what the Reports breakdown row prints, not a literal percent sign", () => {
    const source = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "screens",
        "reports-screen",
        "components",
        "category-breakdown.tsx",
      ),
      "utf8",
    );
    expect(source.includes("formatPercentWhole(printed)")).toBe(true);
    expect(source.includes("`${printed}%`")).toBe(false);
  });
});

// w23-routine/389: in German the Budget card drew "83%" and Reports "68%",
// while the sentences beside them say "83 % genutzt" and "68 % der Ausgaben"
// with a no-break space (w21/991). French and Slovak write it the same way.
describe("drawn percentages, as each language's sentences write them", () => {
  afterEach(() => setNumberLocale("en"));

  const progress = (percent: number) =>
    formatPercentWhole(wholeProgressPercent(percent));
  // The item's probe: 1,250.75 spent of a 1,500.50 budget on the Budget card,
  // a 68% share in Reports, and the Net Worth change line, each before the
  // language's sign.
  const cases: [
    locale: string,
    sign: string,
    budget: string,
    share: string,
    under1: string,
    over: string,
    change: string,
    flat: string,
  ][] = [
    ["en", "%", "83", "68", "<1", "101", "+103.67", "0.00"],
    ["de", "\u00a0%", "83", "68", "<1", "101", "+103,67", "0,00"],
    ["fr", "\u00a0%", "83", "68", "<1", "101", "+103,67", "0,00"],
    ["sk", "\u00a0%", "83", "68", "<1", "101", "+103,67", "0,00"],
    ["fa", "٪", "۸۳", "۶۸", "<۱", "۱۰۱", "+۱۰۳٫۶۷", "۰٫۰۰"],
  ];

  for (const [locale, sign, ...numbers] of cases) {
    const [budget, share, under1, over, change, flat] = numbers.map(
      (number) => number + sign,
    );
    it(`writes ${budget}, ${under1}, ${over} and ${change} in ${locale}`, () => {
      setNumberLocale(locale);
      expect(progress((1250.75 / 1500.5) * 100)).toBe(budget);
      expect(formatPercentWhole(68)).toBe(share);
      expect(progress(0.4)).toBe(under1);
      expect(progress(100.4)).toBe(over);
      expect(formatChangePercent(103.67)).toEqual({
        text: change,
        flat: false,
      });
      // Nothing reads the text back: a flat change still comes from the number.
      expect(formatChangePercent(0.004)).toEqual({ text: flat, flat: true });
    });
  }
});

// w23-routine/388: a middle dot beside a Persian digit reads as its zero `۰`.
describe("the separator between the parts of a line", () => {
  afterEach(() => setNumberLocale("en"));

  it("is the Persian comma in Persian, and the middle dot elsewhere", () => {
    expect(partSeparator("fa")).toBe("، ");
    for (const locale of [
      ...["en", "bg", "ca", "de", "es", "fr", "nl", "pt", "ru", "sk", "uk"],
      ...["zh", "en-US", "xx"],
    ]) {
      expect(partSeparator(locale)).toBe(" · ");
    }
  });

  it("follows the app language when no locale is given", () => {
    expect(partSeparator()).toBe(" · ");
    setNumberLocale("fa");
    expect(partSeparator()).toBe("، ");
  });

  it("joins account detail's header line, not a literal middle dot", () => {
    const source = fs
      .readFileSync(
        path.join(
          __dirname,
          "..",
          "..",
          "screens",
          "account-detail-screen",
          "account-detail-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      source.includes(
        '[t("balance"),...balanceNotes(display,currency,t,locale),].join(partSeparator(locale))',
      ),
    ).toBe(true);
  });

  // w23-routine/390, 391: the lines 388 did not reach, which set a Persian
  // date or amount beside the dot. Comments may still quote the English line.
  it("joins Spending, Latest Updates, entry dates, the valuation sheet, the chart's scrub label, posting bases, other changes, commit authors, Budget statuses and the Sankey's small nodes with it", () => {
    const files = [
      ["screens", "home-screen", "selectors", "select-spending-compare.ts"],
      ["screens", "home-screen", "components", "feed-card.tsx"],
      ["screens", "transactions-screen", "entry-row", "entry-row-date.ts"],
      ["components", "valuation-sheet", "index.tsx"],
      ["common", "d3", "interactive-line-chart.tsx"],
      ["scripts", "build-screenshots.ts"],
      [
        "screens",
        "transaction-detail-screen",
        "selectors",
        "select-transaction-detail.ts",
      ],
      [
        "screens",
        "account-detail-screen",
        "selectors",
        "select-account-journal.ts",
      ],
      [
        "screens",
        "account-detail-screen",
        "components",
        "account-entry-row.tsx",
      ],
      ["screens", "notifications-screen", "formatting.ts"],
      ["screens", "home-screen", "selectors", "select-budget-panel.ts"],
      ["screens", "reports-screen", "components", "cash-flow-sankey.tsx"],
    ];
    for (const file of files) {
      const name = path.join(__dirname, "..", "..", ...file);
      const source = ts.createSourceFile(
        name,
        fs.readFileSync(name, "utf8"),
        ts.ScriptTarget.Latest,
        true,
        name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );
      const dotted: string[] = [];
      const visit = (node: ts.Node) => {
        if (
          (ts.isStringLiteral(node) ||
            ts.isNoSubstitutionTemplateLiteral(node) ||
            ts.isTemplateHead(node) ||
            ts.isTemplateMiddle(node) ||
            ts.isTemplateTail(node) ||
            ts.isJsxText(node)) &&
          node.text.includes("·")
        ) {
          dotted.push(node.text);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect([file.at(-1), dotted]).toEqual([file.at(-1), []]);
      expect([file.at(-1), source.text.includes("partSeparator(")]).toEqual([
        file.at(-1),
        true,
      ]);
    }
  });
});
