import { midCurrencyToleranceErrors } from "../balance-tolerance-syntax";

const run = (main: string, extra: Record<string, string> = {}) =>
  midCurrencyToleranceErrors(
    { "main.beancount": main, ...extra },
    "main.beancount",
  );

describe("midCurrencyToleranceErrors (w23-routine/197)", () => {
  it("flags the stock-invalid `USD ~` spelling at its line, once per line", () => {
    const errors = run(
      [
        "2026-01-01 open Assets:Cash",
        "2026-08-30 balance Assets:Cash 49.75 USD ~ 0.05 USD",
        "2026-08-31\tbalance  Assets:Cash  1,000.50 EUR~0.01 EUR",
        "",
      ].join("\n"),
    );
    expect(errors.map((e) => [e.line, e.severity, e.file])).toEqual([
      [2, "error", "main.beancount"],
      [3, "error", "main.beancount"],
    ]);
    expect(errors[0]?.message).toContain('"USD ~"');
  });

  it("reads included files too", () => {
    const errors = midCurrencyToleranceErrors(
      {
        "main.beancount": 'include "sub.beancount"\n',
        "sub.beancount": "2026-08-30 balance Assets:Cash 5 USD ~ 1 USD\n",
      },
      "main.beancount",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe("sub.beancount");
  });

  it.each([
    // The valid spelling: `~` straight after the number.
    "2026-08-30 balance Assets:Cash 49.75 ~ 0.05 USD",
    "2026-08-30 balance Assets:Cash 49.75 USD",
    "2026-08-30 balance Assets:Cash 49.75 + 1 USD",
    // Not a balance directive, or not at column 0 / not a date.
    '2026-08-30 * "balance Assets:Cash 49.75 USD ~ 0.05 USD"',
    "  ; 2026-08-30 balance Assets:Cash 49.75 USD ~ 0.05 USD",
    "  2026-08-30 balance Assets:Cash 49.75 USD ~ 0.05 USD",
    'option "title" "balance A 1 USD ~ 1 USD"',
    "2026-08-30 price USD 1.0 EUR ~ 2 EUR",
  ])("leaves %p alone", (line) => {
    expect(run(`${line}\n`)).toEqual([]);
  });

  it("ignores a balance-shaped line inside a multiline narration", () => {
    // Beancount strings span lines, so a narration can hold a line shaped
    // like a mid-currency tolerance without being one (verified against
    // beancount 3.2.3: zero parse errors for this source).
    const errors = run(
      [
        '2026-08-30 * "Landlord" "Monthly rent',
        "2026-08-29 balance Assets:Cash 49.75 USD ~ 0.05 USD",
        'end of memo"',
        "  Expenses:Food:Groceries  1.00 USD",
        "  Assets:Bank:Checking",
        "",
      ].join("\n"),
    );
    expect(errors).toEqual([]);
  });
});

// w31-routine/099: Beancount skips a whole line starting with any of `*#:!&?%`, and a
// `"` on it opens no string, so the lines after it are still read.
describe("midCurrencyToleranceErrors over lines Beancount skips (w31-routine/099)", () => {
  it.each(
    ["*", "#", ":", "!", "&", "?", "%"].flatMap((start) => [
      [start, "without a quote", ""],
      [start, "with an unmatched quote", ' 5"'],
    ]),
  )("still flags the line after a %s line %s", (start, _case, quote) => {
    const errors = run(
      [
        `${start} a ruler${quote}`,
        "2026-08-30 balance Assets:Cash 49.75 USD ~ 0.05 USD",
        "",
      ].join("\n"),
    );
    expect(errors.map((e) => e.line)).toEqual([2]);
  });
});

// w31-routine/269: stock's lexer reads a column-0 tag line as tokens, so a quote on
// it opens a string that runs to the next `"`: the balance it holds is none,
// and stock reads on after the quote that closes it.
describe("midCurrencyToleranceErrors after a tag line's quote (w31-routine/269)", () => {
  it("reads no balance inside the string, and flags the one after it", () => {
    const errors = run(
      [
        '#NOTE bought a 27" monitor',
        "2026-08-29 balance Assets:Cash 49.75 USD ~ 0.05 USD",
        '2026-08-30 * "Coffee qa"',
        "  Assets:Cash  -4.50 USD",
        "  Expenses:Food",
        "",
        "2026-08-31 balance Assets:Cash -4.50 USD ~ 0.05 USD",
        "",
      ].join("\n"),
    );
    expect(errors.map((e) => e.line)).toEqual([7]);
  });
});

// w31-routine/107: stock's lexer reads `2026/08/30` and `2026-8-30` as dates too, and
// bean-check 3.2.3 rejects the mid-currency tolerance on either.
describe("midCurrencyToleranceErrors over every date spelling (w31-routine/107)", () => {
  it.each(["2026-08-30", "2026/08/30", "2026-8-30", "2026/8/3"])(
    "flags the line dated %s",
    (date) => {
      const errors = run(
        [
          "2026-01-01 open Assets:Cash",
          `${date} balance Assets:Cash 49.75 USD ~ 0.05 USD`,
          `${date} balance Assets:Cash 49.75 ~ 0.05 USD`,
          "",
        ].join("\n"),
      );
      expect(errors.map((e) => [e.line, e.code])).toEqual([[2, "TOLERANCE"]]);
    },
  );

  it.each(["20260830", "2026.08.30", "26/08/30", "2026_08_30"])(
    "reads nothing at column 0 that is not a date: %s",
    (start) => {
      expect(
        run(`${start} balance Assets:Cash 49.75 USD ~ 0.05 USD\n`),
      ).toEqual([]);
    },
  );
});

// w31-routine/594: stock's lexer and grammar accept parenthesized amounts,
// currencies glued to numbers or closing parens, and date-glued `balance`
// keywords — and reject a `~` after the currency in all of them.
describe("midCurrencyToleranceErrors over parenthesized, currency-glued, and date-glued forms (w31-routine/594)", () => {
  it.each<[string, string, string]>([
    [
      "parenthesized amount",
      "2026-01-02 balance Assets:Cash (9999) USD ~ 0.05 USD",
      "USD",
    ],
    [
      "parenthesized arithmetic expression",
      "2026-01-02 balance Assets:Cash (40 + 10) USD ~ 0.05 USD",
      "USD",
    ],
    [
      "unary-signed parenthesized amount",
      "2026-01-02 balance Assets:Cash -(9999) USD ~ 0.05 USD",
      "USD",
    ],
    [
      "nested parenthesized amount glued to currency",
      "2026-01-02 balance Assets:Cash ((40 + 10))USD ~ 0.05 USD",
      "USD",
    ],
    [
      "currency glued to number",
      "2026-01-02 balance Assets:Cash 9999USD ~ 0.05 USD",
      "USD",
    ],
    [
      "currency glued to number and tilde",
      "2026-01-02 balance Assets:Cash 1,000.50EUR~0.01EUR",
      "EUR",
    ],
    [
      "currency glued to closing paren",
      "2026-01-02 balance Assets:Cash (9999)USD ~ 0.05 USD",
      "USD",
    ],
    [
      "date-glued balance keyword",
      "2026-01-02balance Assets:Cash 50 USD ~ 0.05 USD",
      "USD",
    ],
    [
      "slash date-glued balance keyword",
      "2026/01/02balance Assets:Cash 50 USD ~ 0.05 USD",
      "USD",
    ],
    [
      "short date-glued balance keyword",
      "2026-1-2balance Assets:Cash 50 USD ~ 0.05 USD",
      "USD",
    ],
    [
      "date-glued, parenthesized, and currency-glued combined",
      "2026-01-02balance Assets:Cash (9999)USD ~ 0.05 USD",
      "USD",
    ],
    [
      "futures currency before tilde",
      "2026-01-02 balance Assets:Cash 50 /ES ~ 0.05 /ES",
      "/ES",
    ],
    [
      "single-letter capital currency before tilde",
      "2026-01-02 balance Assets:Cash 50 X ~ 0.05 X",
      "X",
    ],
    [
      "mid-currency tolerance without trailing currency",
      "2026-01-02balance Assets:Cash 50 USD ~ 0.05",
      "USD",
    ],
  ])("flags %s", (_label, line, currency) => {
    const errors = run(
      [
        "2026-01-01 open Assets:Cash USD",
        "2026-01-01 open Equity:Opening USD",
        '2026-01-01 * "Open"',
        "  Assets:Cash  50 USD",
        "  Equity:Opening  -50 USD",
        line,
        "",
      ].join("\n"),
    );
    expect(errors.map((e) => [e.line, e.code, e.severity])).toEqual([
      [6, "TOLERANCE", "error"],
    ]);
    expect(errors[0]?.message).toContain(`"${currency} ~"`);
  });

  it.each([
    // Valid tolerance syntax with parens, glued date, or comments.
    "2026-01-02 balance Assets:Cash (40 + 10) ~ 0.05 USD",
    "2026-01-02balance Assets:Cash (40 + 10) ~ 0.05 USD",
    "2026-01-02balance Assets:Cash 50 ~ 0.05 USD",
    "2026-01-02balance Assets:Cash 50 USD",
    "2026-01-02 balance Assets:Cash (50)USD",
    "2026-01-02 balance Assets:Cash 50 USD ; ~ 0.05 USD",
    // Second tilde after a valid tolerance (refused by the engine itself).
    "2026-01-02 balance Assets:Cash 50 ~ 0.05 USD ~ 0.01 USD",
    // Invalid lexer/parser forms before `~` (reported by their own errors).
    "2026-01-02 balance Assets:Cash 50 X~ 0.05 X",
    "2026-01-02balances Assets:Cash 50 USD ~ 0.05 USD",
    "2026-01-02balanceAssets:Cash 50 USD ~ 0.05 USD",
    "2026-01-02 balance Assets:Cash (9999 USD ~ 0.05 USD",
    "2026-01-02 balance Assets:Cash 1,00 USD ~ 0.05 USD",
    "2026-01-02 balance Assets:Cash 50 USD- ~ 0.05 USD",
  ])("leaves %p alone", (line) => {
    expect(run(`${line}\n`)).toEqual([]);
  });
});
