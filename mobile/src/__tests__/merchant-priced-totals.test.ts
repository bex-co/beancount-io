import fs from "fs";
import path from "path";
import {
  asPaidTotals,
  buildMerchantDailyMoneyBql,
  buildMerchantWeightTotalsBql,
  mapMerchantCurrencyTotals,
  mapMerchantDailyTotals,
  pricedTotals,
} from "../screens/merchant-detail-screen/selectors/merchant-stats";
import {
  formatMerchantRowsTotals,
  formatMerchantTotals,
  totalInSentence,
} from "../screens/merchant-detail-screen/selectors/format-merchant-total";
import { isolateLtr } from "../common/bidi";
import { setNumberLocale } from "../common/number-locale";
import { en } from "../translations/en";

/**
 * w21/725: a merchant paid in euros by a dollar card read "€150.00" over rows
 * of −$110.00 and −$55.00. The header keeps the Expenses net (w2/041), signed
 * as the rows are (w23-routine/318), and says what the rows add up to, at the
 * rates the entries recorded.
 */
const table = (rows: [string, string][]) => ({
  types: [
    { name: "currency", dtype: "str" },
    { name: "total", dtype: "Decimal" },
  ],
  rows,
});

describe("a merchant whose legs were priced into another currency", () => {
  it("asks for the legs' totals by weight, by currency", () => {
    const bql = buildMerchantWeightTotalsBql("Paris Cafe");
    expect(
      bql.startsWith(
        "SELECT currency(weight) as currency, sum(number(weight)) as total ",
      ),
    ).toBe(true);
    expect(bql.includes("GROUP BY currency(weight)")).toBe(true);
    expect(bql.includes("account ~ '^Expenses'")).toBe(true);
  });

  it("shows the rows' total beside the euro one", () => {
    // The engine's rows for the note's fixture.
    const units = mapMerchantCurrencyTotals(table([["EUR", "150.00"]]));
    const weights = mapMerchantCurrencyTotals(table([["USD", "165.0000"]]));
    expect(formatMerchantTotals(pricedTotals(units, weights), "USD")).toEqual([
      "-$165.00",
    ]);
  });

  it("adds nothing when no leg was priced into another currency", () => {
    const same = mapMerchantCurrencyTotals(
      table([
        ["EUR", "40.00"],
        ["USD", "12.50"],
      ]),
    );
    expect(pricedTotals(same, [...same].reverse())).toEqual([]);
    expect(pricedTotals([], [])).toEqual([]);
  });

  it("is a line under the header's totals", () => {
    const screen = fs
      .readFileSync(
        path.join(
          __dirname,
          "../screens/merchant-detail-screen/merchant-detail-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(screen.includes("query:weightsBql")).toBe(true);
    expect(
      screen.includes(
        't("merchantTotalAtRates",{amount:totalInSentence(line)})',
      ),
    ).toBe(true);
  });
});

// w23-routine/450: a dinner of 45.67 USD paid from a yen wallet
// (`-7000 JPY @ 0.006524 USD`) read "-$45.67" over its only row, "-7,000 JPY",
// with nothing on screen tying the two together. The price was on the money
// leg, so the legs' weights equal their totals and no at-rates line showed.
describe("a merchant paid in a currency none of its header's lines shows", () => {
  const days = (rows: [string, string, string][]) =>
    mapMerchantDailyTotals({
      types: [
        { name: "date", dtype: "date" },
        { name: "currency", dtype: "str" },
        { name: "total", dtype: "Decimal" },
      ],
      rows,
    });
  const TODAY = "2026-12-21";
  /** The header's lines as the screen builds them, priced and as paid. */
  const header = (
    totals: [string, string][],
    weights: [string, string][],
    money: [string, string, string][],
  ) => {
    const units = mapMerchantCurrencyTotals(table(totals));
    const priced = pricedTotals(
      units,
      mapMerchantCurrencyTotals(table(weights)),
    );
    const asPaid = asPaidTotals(units, priced, days(money), TODAY);
    const shown = [...units, ...priced, ...asPaid].map((row) => row.currency);
    return {
      totals: formatMerchantTotals(units, "USD", shown),
      priced: formatMerchantTotals(priced, "USD", shown),
      asPaid: formatMerchantRowsTotals(asPaid, "USD"),
    };
  };

  it("asks for the money legs by day, leaving out what a trade held at cost", () => {
    const bql = buildMerchantDailyMoneyBql("Sushi Ginza");
    expect(bql).toBe(
      "SELECT date, currency, sum(number) as total " +
        'WHERE payee = "Sushi Ginza" ' +
        "AND (account ~ '^Assets' OR account ~ '^Liabilities') " +
        "AND cost_number IS NULL " +
        "GROUP BY date, currency ORDER BY date, currency",
    );
    // A ledger that renamed its roots (w21/073).
    const renamed = buildMerchantDailyMoneyBql("Sushi Ginza", {
      assets: "Activos",
      liabilities: "Pasivos",
    });
    expect(
      renamed.includes("(account ~ '^Activos' OR account ~ '^Pasivos')"),
    ).toBe(true);
  });

  it("says what the rows add up to in yen under the dollar total", () => {
    // The engine's rows for the note's fixture: the Travelex exchange has
    // another payee, so only the dinner's yen leg is this merchant's.
    expect(
      header(
        [["USD", "45.67"]],
        [["USD", "45.67"]],
        [["2026-12-19", "JPY", "-7000"]],
      ),
    ).toEqual({ totals: ["-$45.67"], priced: [], asPaid: ["-7,000 JPY"] });
  });

  it("adds nothing for a leg priced on the expense side (w21/725)", () => {
    expect(
      header(
        [["EUR", "3.10"]],
        [["USD", "3.330002"]],
        [["2026-12-18", "USD", "-3.33"]],
      ),
    ).toEqual({ totals: ["-€3.10"], priced: ["-$3.33"], asPaid: [] });
  });

  it("adds nothing for a merchant paid in the currency it spent", () => {
    expect(
      header(
        [["USD", "95.25"]],
        [["USD", "95.25"]],
        [
          ["2026-07-10", "USD", "-120.40"],
          ["2026-07-12", "USD", "20.40"],
          ["2026-08-06", "USD", "4.75"],
        ],
      ),
    ).toEqual({ totals: ["-$95.25"], priced: [], asPaid: [] });
  });

  it("shows every money currency when the rows mix yen and dollars", () => {
    expect(
      header(
        [["USD", "75.67"]],
        [["USD", "75.67"]],
        [
          ["2026-12-15", "USD", "-30.00"],
          ["2026-12-19", "JPY", "-7000"],
        ],
      ),
    ).toEqual({
      totals: ["-$75.67"],
      priced: [],
      asPaid: ["-7,000 JPY", "-$30.00"],
    });
  });

  it("signs a refund into the yen wallet as money in", () => {
    expect(
      header(
        [["USD", "-10.00"]],
        [["USD", "-10.00"]],
        [["2026-12-20", "JPY", "1500"]],
      ).asPaid,
    ).toEqual(["+1,500 JPY"]);
  });

  it("leaves out an exchange at the merchant: its row shows only the fee", () => {
    // 2026-12-19: 20000 JPY @@ 134.00 USD from checking, with a 2.00 USD fee.
    // Its row reads "-$2.00", the header's total; the yen never shows.
    expect(
      header(
        [["USD", "2.00"]],
        [["USD", "2.00"]],
        [
          ["2026-12-19", "JPY", "20000"],
          ["2026-12-19", "USD", "-136.00"],
        ],
      ),
    ).toEqual({ totals: ["-$2.00"], priced: [], asPaid: [] });
  });

  it("counts only what was paid by today, as the totals do", () => {
    expect(
      header(
        [["USD", "45.67"]],
        [["USD", "45.67"]],
        [["2026-12-24", "JPY", "-7000"]],
      ).asPaid,
    ).toEqual([]);
  });

  it("adds nothing under a header with no total to reconcile", () => {
    expect(
      asPaidTotals([], [], days([["2026-12-19", "JPY", "-7000"]]), TODAY),
    ).toEqual([]);
  });

  it("is a line under the header's totals, read from the money legs", () => {
    const screen = fs
      .readFileSync(
        path.join(
          __dirname,
          "../screens/merchant-detail-screen/merchant-detail-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(screen.includes("query:moneyBql")).toBe(true);
    expect(
      screen.includes(
        't("merchantTotalAsPaid",{amount:totalInSentence(line)})',
      ),
    ).toBe(true);
    expect(screen.includes("...priced,...asPaid,]")).toBe(true);
  });
});

// w23-routine/405: "… scheduled" and "… at the recorded rates" wrap under the
// header's totals, and the space before a code or a symbol written after the
// number was a break: "-165.00" could end a line and "CAD" begin the next.
describe("a header total set inside a sentence", () => {
  const NBSP = String.fromCharCode(0xa0);
  const WJ = String.fromCharCode(0x2060);
  const sentence = (lines: string[]) =>
    lines.map((line) => en.merchantTotalAtRates.replace("{{amount}}", line));
  afterEach(() => setNumberLocale("en"));

  it("keeps each amount whole, its code or symbol on its line", () => {
    const totals = [
      { currency: "USD", total: 165 },
      { currency: "CAD", total: 42.5 },
    ];
    expect(formatMerchantTotals(totals, "USD").map(totalInSentence)).toEqual([
      isolateLtr(`-${WJ}$165.00`),
      isolateLtr(`-42.50${NBSP}CAD`),
    ]);
    setNumberLocale("de");
    const german = formatMerchantTotals(totals, "USD").map(totalInSentence);
    expect(german).toEqual([
      isolateLtr(`-165,00${NBSP}$`),
      isolateLtr(`-42,50${NBSP}CAD`),
    ]);
    // No plain space is left between a digit and what follows it.
    for (const line of sentence(german)) {
      expect(/\d [A-Z$]/.test(line)).toBe(false);
    }
  });
});
