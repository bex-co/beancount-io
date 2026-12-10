import type * as monaco from "monaco-editor";
import { describe, expect, it } from "vitest";
import { choosePostingWrap, readPostingColumns } from "../posting-wrap";

const columns = (lines: string[]) =>
  readPostingColumns(
    {
      getVisibleColumnFromPosition: ({ column }: { column: number }) => column,
    } as monaco.editor.IStandaloneCodeEditor,
    lines,
  );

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
