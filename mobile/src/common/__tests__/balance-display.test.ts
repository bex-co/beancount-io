import {
  amountIn,
  formatHolding,
  holdingsInSentence,
  holdingsOf,
  isUnitsHeldAtCost,
  notInTotalNotes,
  notInTotalOf,
  selectBalanceDisplay,
  type BalanceMap,
} from "../balance-display";
import { setNumberLocale } from "../number-locale";

/** U+00A0, which keeps an amount whole in a sentence (w23-routine/404). */
const NBSP = String.fromCharCode(0xa0);
/** `text` with each no-break space as the plain space it is drawn as. */
const unbroken = (text: string): string => text.split(NBSP).join(" ");

describe("selectBalanceDisplay", () => {
  it("reads a commodity held at cost in its units, carrying its value", () => {
    // Assets:US:Vanguard:RGAGX in the Beancount example ledger, at market.
    expect(
      selectBalanceDisplay(
        { USD: "48471.38532" },
        { RGAGX: "597.748" },
        "USD",
        () => "market",
      ),
    ).toEqual({
      kind: "units",
      units: { currency: "RGAGX", number: 597.748, scale: 3 },
      value: { amount: 48471.38532, basis: "market" },
      notInTotal: [],
    });
  });

  it("asks for the basis of the one commodity the row holds", () => {
    const asked: string[] = [];
    const display = selectBalanceDisplay(
      { USD: "1000" },
      { STARTUP: "1000" },
      "USD",
      (commodity) => {
        asked.push(commodity);
        return "cost";
      },
    );
    expect(asked).toEqual(["STARTUP"]);
    expect(display).toEqual({
      kind: "units",
      units: { currency: "STARTUP", number: 1000, scale: 0 },
      value: { amount: 1000, basis: "cost" },
      notInTotal: [],
    });
  });

  it("leaves the basis unknown while the ledger's prices are", () => {
    expect(
      selectBalanceDisplay({ USD: "48471.38532" }, { RGAGX: "597.748" }, "USD"),
    ).toEqual({
      kind: "units",
      units: { currency: "RGAGX", number: 597.748, scale: 3 },
      value: { amount: 48471.38532, basis: null },
      notInTotal: [],
    });
  });

  it("reads a commodity with no cost in its units, never as a zero", () => {
    const vacation = { VACHR: "-13" };
    const expected = {
      kind: "units",
      units: { currency: "VACHR", number: -13, scale: 0 },
      value: null,
      notInTotal: [],
    };
    expect(selectBalanceDisplay(vacation, vacation, "USD")).toEqual(expected);
    // The valued read alone is enough: the units read may not have landed.
    expect(selectBalanceDisplay(vacation, undefined, "USD")).toEqual(expected);
  });

  it("keeps a commodity held at cost a money figure until the units read lands", () => {
    expect(
      selectBalanceDisplay({ USD: "49049.66613" }, undefined, "USD"),
    ).toEqual({ kind: "money", value: 49049.66613, notInTotal: [] });
  });

  it("leaves a genuinely empty account an empty money figure", () => {
    expect(selectBalanceDisplay({}, {}, "USD")).toEqual({
      kind: "money",
      value: 0,
      notInTotal: [],
    });
  });

  it("leaves a plain cash account exactly as it was", () => {
    expect(
      selectBalanceDisplay({ USD: "1234.5" }, { USD: "1234.5" }, "USD"),
    ).toEqual({ kind: "money", value: 1234.5, notInTotal: [] });
  });

  it("keeps a parent holding several commodities and cash a money total", () => {
    // Assets:US:Vanguard: two funds at cost plus a cent of cash.
    expect(
      selectBalanceDisplay(
        { USD: "81749.99944" },
        { USD: "-0.02", VBMPX: "193.442", RGAGX: "597.748" },
        "USD",
      ),
    ).toEqual({ kind: "money", value: 81749.99944, notInTotal: [] });
  });

  it("names the holdings a total cannot express, instead of dropping them", () => {
    // The Assets root: every fund converts, the vacation hours cannot.
    expect(
      selectBalanceDisplay(
        { USD: "109529.33944", VACHR: "-13" },
        { USD: "3609.87", RGAGX: "597.748", VACHR: "-13" },
        "USD",
      ),
    ).toEqual({
      kind: "money",
      value: 109529.33944,
      notInTotal: [{ currency: "VACHR", number: -13, scale: 0 }],
    });
  });

  it("keeps a total of several unconverted commodities a disclosed money figure", () => {
    expect(
      selectBalanceDisplay({ IRAUSD: "18000", VACHR: "5" }, undefined, "USD"),
    ).toEqual({
      kind: "money",
      value: 0,
      notInTotal: [
        { currency: "IRAUSD", number: 18000, scale: 0 },
        { currency: "VACHR", number: 5, scale: 0 },
      ],
    });
  });

  it("treats a cash account in a non-USD operating currency as money", () => {
    expect(
      selectBalanceDisplay({ MUSD: "357.997" }, { MUSD: "357.997" }, "MUSD"),
    ).toEqual({ kind: "money", value: 357.997, notInTotal: [] });
  });
});

describe("notInTotalOf", () => {
  it("discloses USD under a EUR total, which no longer reads it (w21/058)", () => {
    expect(notInTotalOf({ USD: "5", GLD: "2" }, "EUR")).toEqual([
      { currency: "USD", number: 5, scale: 0 },
      { currency: "GLD", number: 2, scale: 0 },
    ]);
    expect(notInTotalOf({ EUR: "200.00", USD: "5" }, "EUR")).toEqual([
      { currency: "USD", number: 5, scale: 0 },
    ]);
  });

  it("reads a lone USD balance under EUR in its own units", () => {
    expect(selectBalanceDisplay({ USD: "50.00" }, {}, "EUR")).toEqual({
      kind: "units",
      units: { currency: "USD", number: 50, scale: 2 },
      value: null,
      notInTotal: [],
    });
  });

  it("ignores zero entries", () => {
    expect(notInTotalOf({ USD: "5", VACHR: "0" }, "USD")).toEqual([]);
  });
});

describe("holdingsOf", () => {
  it("lists non-zero entries in the order the API returned them", () => {
    expect(holdingsOf({ USD: "906.58", VACHR: "-13", GLD: "0" })).toEqual([
      { currency: "USD", number: 906.58, scale: 2 },
      { currency: "VACHR", number: -13, scale: 0 },
    ]);
    expect(holdingsOf(undefined)).toEqual([]);
  });
});

describe("amountIn", () => {
  it("reads one currency strictly, with its recorded scale", () => {
    expect(amountIn({ RGAGX: "597.748", USD: "5" }, "RGAGX")).toEqual({
      number: 597.748,
      scale: 3,
    });
  });

  it("reads a missing currency as zero, without the USD fallback", () => {
    expect(amountIn({ USD: "5" }, "RGAGX")).toEqual({ number: 0, scale: 0 });
    expect(amountIn(undefined, "USD")).toEqual({ number: 0, scale: 0 });
  });
});

// w21/278: a commodity held with and without a cost basis lost its value.
describe("a commodity held with and without a cost", () => {
  const rewards = { USD: "5000", ETH: "0.05" };
  const held = { ETH: "2.05" };

  it("keeps the converted value and names the cost-less remainder", () => {
    expect(selectBalanceDisplay(rewards, held, "USD", () => "market")).toEqual({
      kind: "units",
      units: { currency: "ETH", number: 2.05, scale: 2 },
      value: { amount: 5000, basis: "market" },
      notInTotal: [{ currency: "ETH", number: 0.05, scale: 2 }],
    });
  });

  it("says nothing extra when nothing was converted", () => {
    const display = selectBalanceDisplay({ ETH: "2.05" }, held, "USD");
    expect(display).toEqual({
      kind: "units",
      units: { currency: "ETH", number: 2.05, scale: 2 },
      value: null,
      notInTotal: [],
    });
  });
});

// w21/555: 0.5 BTC {30000 USD} and 0.5 BTC {28000 EUR} read "1.0 BTC" with no
// value and no note, though the Assets total includes the USD part.
describe("selectBalanceDisplay for a commodity bought in two currencies", () => {
  const display = () =>
    selectBalanceDisplay(
      { USD: "30000.00", EUR: "14000.00" },
      { BTC: "1.0" },
      "USD",
      () => "market",
    );

  it("keeps the operating-currency value of the part it converted", () => {
    const shown = display();
    expect(shown.kind).toBe("units");
    if (shown.kind !== "units") return;
    expect(shown.units).toEqual({ currency: "BTC", number: 1, scale: 1 });
    expect(shown.value).toEqual({ amount: 30000, basis: "market" });
  });

  it("names the other currency's part as not in the total", () => {
    const shown = display();
    expect(shown.kind === "units" ? shown.notInTotal : []).toEqual([
      { currency: "EUR", number: 14000, scale: 2 },
    ]);
  });

  it("stays plain units when nothing converted", () => {
    const shown = selectBalanceDisplay(
      { EUR: "14000.00" },
      { BTC: "0.5" },
      "USD",
    );
    expect(shown.kind).toBe("units");
    if (shown.kind !== "units") return;
    expect(shown.value).toBe(null);
    expect(shown.notInTotal).toEqual([]);
  });
});

// w21/958: every account shown in units got a grey chart with no percent, a
// foreign-currency card as much as a split of lots held at cost.
describe("isUnitsHeldAtCost", () => {
  it("is false for a foreign-currency balance, which has no value in the ledger's currency", () => {
    const eur = selectBalanceDisplay(
      { EUR: "-300.00" },
      { EUR: "-300.00" },
      "USD",
    );
    expect(eur.kind).toBe("units");
    expect(isUnitsHeldAtCost(eur)).toBe(false);
  });

  it("is true for units that carry a value, and false for money", () => {
    expect(
      isUnitsHeldAtCost({
        kind: "units",
        units: { currency: "QANVDA", number: 40, scale: 0 },
        value: { amount: 8000, basis: null },
        notInTotal: [],
      }),
    ).toBe(true);
    expect(
      isUnitsHeldAtCost({ kind: "money", value: 12, notInTotal: [] }),
    ).toBe(false);
  });

  it("is what the account chart's neutral reads", () => {
    const source = require("fs")
      .readFileSync(
        require("path").join(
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
    expect(source.includes("neutral={isUnitsHeldAtCost(display)}")).toBe(true);
  });
});

// w21/982: `value === null` could not tell a foreign-currency card from a
// commodity with no cost or price, whose rise in units is no gain.
describe("isUnitsHeldAtCost for commodities without a value", () => {
  it("keeps an unpriced commodity neutral, and a foreign-currency card coloured", () => {
    const btc = selectBalanceDisplay({}, { BTC: "2" }, "USD");
    expect(btc.kind).toBe("units");
    expect(isUnitsHeldAtCost(btc)).toBe(true);
    const rsu = selectBalanceDisplay({}, { RSU: "40" }, "USD");
    expect(isUnitsHeldAtCost(rsu)).toBe(true);
    const jpy = selectBalanceDisplay(
      { JPY: "-30000" },
      { JPY: "-30000" },
      "USD",
    );
    expect(jpy.kind).toBe("units");
    expect(isUnitsHeldAtCost(jpy)).toBe(false);
    const eur = selectBalanceDisplay(
      { EUR: "-300.00" },
      { EUR: "-300.00" },
      "USD",
    );
    expect(isUnitsHeldAtCost(eur)).toBe(false);
  });
});

// w23-routine/396: a ledger written in whole euros read "500 EUR" on Accounts
// and "500.00 EUR" on Transactions. Money in another currency reads at least
// its minor unit, as Transactions and the dashboard write it; a commodity and a
// fiat-coded ticker held at cost (NOK) keep their recorded digits.
describe("formatHolding for money in another currency", () => {
  /** The Accounts row of a balance read in units, as `AccountTable` writes it. */
  const accountsRow = (valued: BalanceMap, units: BalanceMap): string => {
    const display = selectBalanceDisplay(valued, units, "USD");
    if (display.kind !== "units") throw new Error("not read in units");
    return formatHolding(display.units, false, isUnitsHeldAtCost(display));
  };

  it("pads a national currency to its minor unit on the Accounts row", () => {
    expect(accountsRow({ EUR: "500" }, { EUR: "500" })).toBe("500.00 EUR");
    expect(accountsRow({ JPY: "1500" }, { JPY: "1500" })).toBe("1,500 JPY");
    expect(accountsRow({ KWD: "12.5" }, { KWD: "12.5" })).toBe("12.500 KWD");
  });

  it("keeps the digits recorded past the minor unit", () => {
    expect(accountsRow({ EUR: "0.004" }, { EUR: "0.004" })).toBe("0.004 EUR");
  });

  it("keeps a commodity and a fiat-coded lot held at cost at their recorded scale", () => {
    expect(accountsRow({}, { VTI: "10" })).toBe("10 VTI");
    expect(accountsRow({ USD: "2500.00" }, { VTI: "10" })).toBe("10 VTI");
    expect(accountsRow({ USD: "300.00" }, { NOK: "10" })).toBe("10 NOK");
  });

  it("pads the ledger's own digits past a double's precision too", () => {
    const exact = { currency: "EUR", number: 1e15, scale: 0 };
    expect(formatHolding({ ...exact, exact: "1234567890123456" })).toBe(
      "1,234,567,890,123,456.00 EUR",
    );
    expect(
      formatHolding({ ...exact, exact: "1234567890123456" }, true, true),
    ).toBe("+1,234,567,890,123,456 EUR");
  });

  it("pads the holdings a total leaves out", () => {
    const t = (key: string, params?: Record<string, unknown>) =>
      `${key}: ${String(params?.amounts)}`;
    const [note] = notInTotalNotes(
      [
        { currency: "EUR", number: 50, scale: 0 },
        { currency: "VACHR", number: -13, scale: 0 },
      ],
      t,
    );
    expect(unbroken(note.replace(/[⁦-⁩]/g, ""))).toBe(
      "notInTotal: 50.00 EUR, -13 VACHR",
    );
  });
});

// w23-routine/404: Accounts' Equity › Opening read "Not in total: -5,570.00
// EUR, -2.00" with "BTC" alone on the next line, and German "Nicht in der
// Summe: -5.570,00" with "EUR, -2,00 BTC" below. The space before a code was a
// line break; the note now breaks only between its amounts.
describe("notInTotalNotes in a caption that wraps", () => {
  const t = (key: string, params?: Record<string, unknown>) =>
    `${key}: ${String(params?.amounts)}`;
  const holdings = [
    { currency: "EUR", number: -5570, scale: 2 },
    { currency: "BTC", number: -2, scale: 2 },
  ];
  /** Each amount in the note: the text of each left-to-right isolate. */
  const amountsOf = (note: string) =>
    [...note.matchAll(/⁦([^⁩]*)⁩/g)].map((match) => match[1]);

  afterEach(() => setNumberLocale("en"));

  it("leaves no breakable space inside any amount", () => {
    for (const [locale, written] of [
      ["en", ["-5,570.00 EUR", "-2.00 BTC"]],
      ["de", ["-5.570,00 EUR", "-2,00 BTC"]],
      // French groups its thousands with U+202F, itself no break.
      ["fr", [`-5${String.fromCharCode(0x202f)}570,00 EUR`, "-2,00 BTC"]],
    ] as const) {
      setNumberLocale(locale);
      const [note] = notInTotalNotes(holdings, t);
      const amounts = amountsOf(note);
      expect(amounts.map(unbroken)).toEqual([...written]);
      for (const amount of amounts) expect(amount.includes(" ")).toBe(false);
      // The only breaks left are between the amounts and in the sentence.
      expect(note.replace(/⁦[^⁩]*⁩/g, "#")).toBe("notInTotal: #, #");
    }
  });

  it("keeps the no-break space inside each amount's isolate", () => {
    setNumberLocale("fa");
    const [note] = notInTotalNotes(holdings, t);
    const amounts = amountsOf(note);
    expect(amounts.length).toBe(2);
    for (const amount of amounts) {
      expect(new RegExp(`[۰-۹]${NBSP}[A-Z]+$`, "u").test(amount)).toBe(true);
    }
  });

  it("lists last month's holdings the same way on Home's spending card", () => {
    expect(holdingsInSentence(holdings)).toBe(
      amountsOf(notInTotalNotes(holdings, t)[0])
        .map((amount) => `⁦${amount}⁩`)
        .join(", "),
    );
  });
});
