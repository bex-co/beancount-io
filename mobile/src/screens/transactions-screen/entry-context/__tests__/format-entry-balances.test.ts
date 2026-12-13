import fs from "fs";
import path from "path";
import { setNumberLocale } from "../../../../common/number-locale";
import {
  formatEntryBalances,
  stacksBalanceRow,
} from "../format-entry-balances";

// w21/092: balances arrive as one string per currency or lot. `[]` rendered
// blank and two currencies ran together as "100.00 USD,50.00 EUR".
describe("formatEntryBalances", () => {
  it("shows an account with no balance yet as zero", () => {
    expect(formatEntryBalances({ "Expenses:Fresh": [] })).toEqual([
      { account: "Expenses:Fresh", amounts: ["0"] },
    ]);
  });

  it("gives each currency its own line", () => {
    expect(
      formatEntryBalances({
        "Assets:Wallet": ["100.00 USD", "50.00 EUR"],
        "Assets:Cash": ["60.00 USD"],
      }),
    ).toEqual([
      { account: "Assets:Wallet", amounts: ["100.00 USD", "50.00 EUR"] },
      { account: "Assets:Cash", amounts: ["60.00 USD"] },
    ]);
  });

  it("keeps a lot string whole", () => {
    expect(
      formatEntryBalances({
        "Assets:Broker": ["10 HOOL {100.00 USD, 2026-01-01}"],
      })[0].amounts,
    ).toEqual(["10 HOOL {100.00 USD, 2026-01-01}"]);
  });

  it("still reads the {number, currency} form", () => {
    expect(
      formatEntryBalances({
        "Assets:Cash": { number: "60.00", currency: "USD" },
      }),
    ).toEqual([{ account: "Assets:Cash", amounts: ["60.00 USD"] }]);
    expect(formatEntryBalances(null)).toEqual([]);
  });

  // w23-routine/387: in German, Money flow read "+1,250 KWD" while the
  // balances after the entry read "1.250 KWD", which German takes for 1250.
  // Each number is written in the app language with every source digit, as
  // the dashboard's Entry Context writes it (w2/119). A lot's date and label
  // stay as written: German would group 2026 as "2.026".
  describe("in the app language", () => {
    afterEach(() => setNumberLocale("en"));

    const cases: [
      name: string,
      value: unknown,
      written: Record<"en" | "de" | "fa", string[]>,
    ][] = [
      [
        "a three-decimal dinar",
        ["1.250 KWD"],
        { en: ["1.250 KWD"], de: ["1,250 KWD"], fa: ["۱٫۲۵۰ KWD"] },
      ],
      [
        "a negative balance",
        ["-1.250 KWD"],
        { en: ["-1.250 KWD"], de: ["-1,250 KWD"], fa: ["-۱٫۲۵۰ KWD"] },
      ],
      [
        "a balance past a thousand, beside another currency",
        ["10500.00 USD", "50.00 EUR"],
        {
          en: ["10,500.00 USD", "50.00 EUR"],
          de: ["10.500,00 USD", "50,00 EUR"],
          fa: ["۱۰٬۵۰۰٫۰۰ USD", "۵۰٫۰۰ EUR"],
        },
      ],
      [
        "a lot with its cost date",
        ["10 HOOL {100.00 USD, 2026-01-01}"],
        {
          en: ["10 HOOL {100.00 USD, 2026-01-01}"],
          de: ["10 HOOL {100,00 USD, 2026-01-01}"],
          fa: ["۱۰ HOOL {۱۰۰٫۰۰ USD, 2026-01-01}"],
        },
      ],
      [
        "a lot past a thousand with a label",
        ['1500.5 HOOL {1250.00 USD, 2026-01-01, "q1"}'],
        {
          en: ['1,500.5 HOOL {1,250.00 USD, 2026-01-01, "q1"}'],
          de: ['1.500,5 HOOL {1.250,00 USD, 2026-01-01, "q1"}'],
          fa: ['۱٬۵۰۰٫۵ HOOL {۱٬۲۵۰٫۰۰ USD, 2026-01-01, "q1"}'],
        },
      ],
      [
        "an account with no balance yet",
        [],
        { en: ["0"], de: ["0"], fa: ["۰"] },
      ],
      [
        "the {number, currency} form",
        { number: "1.250", currency: "KWD" },
        { en: ["1.250 KWD"], de: ["1,250 KWD"], fa: ["۱٫۲۵۰ KWD"] },
      ],
      [
        "text that is not a position",
        ["(unbooked)"],
        { en: ["(unbooked)"], de: ["(unbooked)"], fa: ["(unbooked)"] },
      ],
    ];
    for (const [name, value, written] of cases) {
      for (const locale of ["en", "de", "fa"] as const) {
        it(`writes ${name} in ${locale}`, () => {
          setNumberLocale(locale);
          expect(
            formatEntryBalances({ "Assets:Probe": value })[0].amounts,
          ).toEqual(written[locale]);
        });
      }
    }

    it("still stacks a lot's row once its numbers are rewritten", () => {
      setNumberLocale("de");
      const [{ amounts }] = formatEntryBalances({
        "Assets:Broker": ["10 HOOL {100.00 USD, 2026-01-01}"],
      });
      expect(stacksBalanceRow(amounts, false)).toBe(true);
    });
  });

  it("renders the amounts one per line", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "balance-section.tsx"),
      "utf8",
    );
    expect(source.includes("{balance.amounts.map((amount, line) => (")).toBe(
      true,
    );
  });
});
