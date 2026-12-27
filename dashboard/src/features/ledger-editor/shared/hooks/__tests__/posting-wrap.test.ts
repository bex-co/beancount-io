import { describe, expect, it } from "vitest";
// Where Monaco itself breaks a line, to check the choice against.
import { MonospaceLineBreaksComputerFactory } from "monaco-editor/esm/vs/editor/common/viewModel/monospaceLineBreaksComputer.js";
import { choosePostingWrap, readPostingColumns } from "../posting-wrap";

const columns = (lines: string[]) => readPostingColumns(lines, 2);

/** `line` as the rows an editor of `width` columns shows, with the guard. */
function wrapped(line: string, width: number): string[] {
  const wrap = choosePostingWrap(width, columns([line]), 2);
  // The break characters of `useFileEditorOptions`.
  const computer = new MonospaceLineBreaksComputerFactory(
    "",
    " \t",
  ).createLineBreaksComputer(
    { typicalHalfwidthCharacterWidth: 1, typicalFullwidthCharacterWidth: 2 },
    2,
    wrap.wordWrap === "on" ? width : Math.min(width, wrap.wordWrapColumn),
    // Monaco's `WrappingIndent`.
    { same: 1, indent: 2, deepIndent: 3 }[wrap.wrappingIndent],
    "normal",
    false,
  );
  computer.addRequest(line, null, null);
  const ends: number[] = computer.finalize()[0]?.breakOffsets ?? [line.length];
  return ends.map((end, row) => line.slice(ends[row - 1] ?? 0, end));
}

const pricePostings = [
  "  Assets:Investments:Brokerage:Stocks   10 VTI {231.45 USD} @ 232.10 USD",
  "  Assets:Investments:Brokerage:Cash  -2314.50 USD",
  "  Assets:Cash:Wallet-EUR      -100.00 EUR @ 1.0842 USD",
  "  Assets:Cash                  108.42 USD",
  "  Assets:Cash:Wallet-EUR      -250.00 EUR @@ 271.05 USD",
  "  Assets:Cash                  271.05 USD",
];

describe("posting wrap columns", () => {
  it("starts the continuation before a number at the file's currency column", () => {
    const postings = columns(["  Assets:Cash".padEnd(43) + "12.34 USD"]);
    expect(choosePostingWrap(49, postings, 2)).toEqual({
      wordWrap: "bounded",
      wordWrapColumn: 42,
      wrappingIndent: "deepIndent",
    });
    expect(choosePostingWrap(52, postings, 2).wordWrap).toBe("on");
  });

  it("starts the continuation before the lot cost at the wrap edge", () => {
    const postings = columns([
      "  Assets:US:Vanguard:VBMPX                          3.513 VBMPX {136.65 USD, 2015-01-05}",
    ]);
    expect(choosePostingWrap(76, postings, 2)).toEqual({
      wordWrap: "bounded",
      wordWrapColumn: 71,
      wrappingIndent: "deepIndent",
    });
  });

  it("keeps the default when the units and prices already fit together", () => {
    expect(choosePostingWrap(35, columns(pricePostings), 2)).toEqual({
      wordWrap: "on",
      wordWrapColumn: 80,
      wrappingIndent: "deepIndent",
    });
  });

  it("chooses the shared wrap column that keeps units and both kinds of price together", () => {
    expect(choosePostingWrap(38, columns(pricePostings), 2)).toEqual({
      wordWrap: "bounded",
      wordWrapColumn: 37,
      wrappingIndent: "deepIndent",
    });
  });

  it("checks the full amount, including an expression and a long currency", () => {
    const text = "  ! Assets:Bank  -(12.34 + 0.10) LONGCOIN @ 1 USD";
    const amount = "-(12.34 + 0.10)";
    const end = text.indexOf("LONGCOIN") + "LONGCOIN".length;
    expect(columns([text])).toEqual([
      expect.objectContaining({
        indent: 2,
        amounts: [
          {
            start: text.indexOf(amount),
            numberEnd: text.indexOf(amount) + amount.length,
            end,
          },
          {
            start: text.indexOf("1 USD"),
            numberEnd: text.indexOf("1 USD") + 1,
            end: text.length,
          },
        ],
      }),
    ]);
  });

  it.each([
    [
      "  Assets:Invest  10 VTI {231.45 USD} @ 232.10 USD",
      ["10 VTI", "231.45 USD", "232.10 USD"],
    ],
    [
      "  Assets:Cash:Wallet-EUR      -100.00 EUR @ 1.0842 USD",
      ["-100.00 EUR", "1.0842 USD"],
    ],
    [
      "  Assets:Cash:Wallet-EUR      -250.00 EUR @@ 271.05 USD",
      ["-250.00 EUR", "271.05 USD"],
    ],
    [
      '  Assets:Invest  VTI {{(2 + 5) USD, "lot 99 GBP {01 JPY"}} @@ 9 USD ; @ 7 EUR',
      ["(2 + 5) USD", "9 USD"],
    ],
    [
      "  Assets:Invest  1 VTI {7 # 3 USD, 2026-12-10} ; 2 USD",
      ["1 VTI", "3 USD"],
    ],
    [
      '  Assets:Invest  1 VTI {{2026-12-10, 25.50 USD, "lot"}}',
      ["1 VTI", "25.50 USD"],
    ],
    [
      "  Assets:Invest  1 /ES {{2026/6/2,25.50 /ZC}} @@ 85 /ZC",
      ["1 /ES", "25.50 /ZC", "85 /ZC"],
    ],
  ])("reads number–currency spans in %s", (line, expected) => {
    const [posting] = columns([line]);
    expect(
      posting.amounts.map(({ start, end }) => line.slice(start, end)),
    ).toEqual(expected);
  });

  // w23-routine/578: a mark, a joiner or another sign hid the whole posting,
  // and marks took no column where Monaco counts each.
  it.each([
    "Expenses:Travel:हिंदी-यात्रा",
    "Expenses:Travel:เที่ยวไทย",
    "Expenses:Travel:خانه\u200cها",
    "Expenses:Food:Ca\u0300-phe\u0302",
    "Expenses:Food:Col·legi",
    "Expenses:Food:Coffee",
    "Expenses:food",
  ])("keeps the amount of a posting on %s whole at any width", (account) => {
    const line = `  ${account}`.padEnd(54) + "9769.08 USD";
    for (let width = 24; width <= 70; width += 1) {
      const rows = wrapped(line, width);
      expect(
        rows.some((row) => row.includes("9769.08 USD")),
        `${width} columns: ${JSON.stringify(rows)}`,
      ).toBe(true);
    }
  });

  it("counts a tab to its stop, and two columns for a wide character", () => {
    const [posting] = columns(["\tExpenses:餐饮:🍕1\t5 USD"]);
    expect(posting).toMatchObject({
      indent: 2,
      units: { start: 20, numberEnd: 21, end: 25 },
    });
  });

  it("ignores text in a multiline narration, a comment or metadata", () => {
    expect(
      columns([
        '2026-01-01 * "Narration starts here',
        "  Assets:Cash   12.34 USD",
        'Narration ends here"',
        "  ; Assets:Cash   12.34 USD",
        "  rate: 12.34 USD",
      ]),
    ).toEqual([]);
  });
});
