import { amountRuns, lineColumns } from "../amount-runs";

// w23-routine/427: a wrapped posting broke at the space inside its amount, so
// at the default text size `-120.40 USD` showed as `-120.40` / `USD`. The
// editor keeps each run found here on one visual line.

function runTexts(
  line: string,
  options?: { startsInString?: boolean; maxLength?: number },
): string[] {
  return amountRuns(line, options).runs.map(({ from, to }) =>
    line.slice(from, to),
  );
}

describe("amountRuns", () => {
  it("keeps a posting's number with its currency", () => {
    expect(runTexts("  Liabilities:CreditCard:Visa  -120.40 USD")).toEqual([
      "-120.40 USD",
    ]);
    expect(runTexts("  Expenses:Food:Groceries       120.40 USD")).toEqual([
      "120.40 USD",
    ]);
    expect(runTexts("  Assets:Bank:Checking  1,234.56   EUR")).toEqual([
      "1,234.56   EUR",
    ]);
  });

  it("returns offsets into the line", () => {
    expect(
      amountRuns("  Liabilities:CreditCard:Visa  -120.40 USD").runs,
    ).toEqual([{ from: 31, to: 42 }]);
  });

  it("keeps a cost's braces and a price's marker with their amounts", () => {
    expect(
      runTexts("  Assets:Broker:QAMQA  3 QAMQA {100.00 USD} @ 101.50 USD"),
    ).toEqual(["3 QAMQA", "{100.00 USD}", "@ 101.50 USD"]);
    expect(runTexts("  Assets:Broker:QAMQA  -2 QAMQA {} @@ 88.00 USD")).toEqual(
      ["-2 QAMQA", "@@ 88.00 USD"],
    );
    expect(runTexts("  Assets:Broker:QAMQA  1 QAMQA {{200.00 USD}}")).toEqual([
      "1 QAMQA",
      "{{200.00 USD}}",
    ]);
    // A cost with a date or label keeps its amount and leaves the rest.
    expect(
      runTexts('  Assets:Broker:QAMQA  1 QAMQA {100.00 USD, 2026-01-02, "a"}'),
    ).toEqual(["1 QAMQA", "{100.00 USD"]);
  });

  it("finds amounts on directives as well as postings", () => {
    expect(runTexts("2026-08-29 balance Assets:Cash  49.75 USD")).toEqual([
      "49.75 USD",
    ]);
    expect(runTexts("2026-07-01 price QAMQA 101.50 USD")).toEqual([
      "101.50 USD",
    ]);
  });

  it("finds nothing that is not a number and a currency", () => {
    expect(runTexts('2026-07-10 * "TRADER JOES" "Groceries"')).toEqual([]);
    expect(runTexts("2026-01-01 open Equity:Opening-Balances USD")).toEqual([]);
    expect(runTexts("2026-01-01 open Assets:Cash USD,EUR")).toEqual([]);
    expect(runTexts("  Assets:Cash")).toEqual([]);
    expect(runTexts("  Assets:Cash  10 Usd")).toEqual([]);
    expect(runTexts("  Assets:Cash  10 U")).toEqual([]);
    expect(runTexts("  Assets:Cash  10USD")).toEqual([]);
  });

  it("finds nothing inside a string", () => {
    expect(runTexts('2026-07-10 * "Shop" "paid 10.00 USD @ 1.10 EUR"')).toEqual(
      [],
    );
    expect(runTexts('  memo: "say \\"5 USD\\" twice"  ')).toEqual([]);
  });

  it("finds nothing after a comment starts", () => {
    expect(runTexts("  Assets:Cash  5.00 USD ; was 6.00 USD")).toEqual([
      "5.00 USD",
    ]);
    expect(runTexts("; 2026-07-10 Assets:Cash  5.00 USD")).toEqual([]);
    expect(runTexts('  Assets:Cash  5.00 USD ; "7 USD')).toEqual(["5.00 USD"]);
    expect(amountRuns('  Assets:Cash  5.00 USD ; "7 USD').endsInString).toBe(
      false,
    );
  });

  it("carries a string across lines", () => {
    const first = amountRuns('2026-07-10 * "Shop" "first 1.00 USD');
    expect(first.runs).toEqual([]);
    expect(first.endsInString).toBe(true);
    const second = 'and 2.00 USD" ; 3.00 USD';
    expect(runTexts(second, { startsInString: true })).toEqual([]);
    expect(amountRuns(second, { startsInString: true }).endsInString).toBe(
      false,
    );
    expect(
      runTexts('still 4.00 USD" "x"  6.00 EUR', { startsInString: true }),
    ).toEqual(["6.00 EUR"]);
  });

  it("leaves a run wider than a line to wrap", () => {
    const line = "  Liabilities:CreditCard:Visa  -120.40 USD";
    expect(runTexts(line, { maxLength: 11 })).toEqual(["-120.40 USD"]);
    expect(runTexts(line, { maxLength: 10 })).toEqual([]);
    expect(runTexts(line, { maxLength: 0 })).toEqual([]);
  });
});

describe("lineColumns", () => {
  it("counts the whole characters that fit", () => {
    expect(lineColumns(330, 8.43)).toBe(39);
    expect(lineColumns(84, 8.4)).toBe(10);
  });

  it("is zero before the editor is laid out", () => {
    expect(lineColumns(0, 8.43)).toBe(0);
    expect(lineColumns(330, 0)).toBe(0);
    expect(lineColumns(Number.NaN, 8.43)).toBe(0);
  });
});
