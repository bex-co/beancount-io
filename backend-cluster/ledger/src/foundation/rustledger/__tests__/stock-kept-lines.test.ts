import { withStockKeptLines } from "../stock-kept-lines";

// w6/m14: rustledger 0.25 refuses these lines and drops the transaction;
// stock reports them and books it, so the engine is handed what stock books.
describe("withStockKeptLines", () => {
  const txn = (...body: string[]) =>
    ['2026-01-02 * "x"', ...body, "  Equity:O"].join("\n");

  it.each([
    [
      "a total price on a posting with no units",
      txn("  Assets:Cash @@ 5 USD"),
      txn(`  Assets:Cash ${" ".repeat(8)}`),
    ],
    [
      "a cost and a price in two currencies",
      txn("  Assets:Broker  1 HOOL {5 USD} @ 6 EUR"),
      txn("  Assets:Broker  1 HOOL {5 USD}        "),
    ],
    [
      "a tags line after the first posting",
      txn("  Assets:Cash  1 USD", "  #late ^r1"),
      txn("  Assets:Cash  1 USD", "  ;late ^r1"),
    ],
    [
      "a metadata key repeated on the transaction",
      txn('  k1: "ab"', '  k1: "cd"', "  Assets:Cash  1 USD"),
      txn('  k1: "ab"', '  ;1: "cd"', "  Assets:Cash  1 USD"),
    ],
    [
      "a metadata key repeated on a posting",
      txn("  Assets:Cash  1 USD", '    k1: "ab"', '    k1: "cd"'),
      txn("  Assets:Cash  1 USD", '    k1: "ab"', '    ;1: "cd"'),
    ],
    [
      "a repeated key after a string with a line at column 0",
      txn('  note: "first', 'second"', '  k1: "a"', '  k1: "b"'),
      txn('  note: "first', 'second"', '  k1: "a"', '  ;1: "b"'),
    ],
    [
      "a repeated key whose value runs over several lines",
      txn('  k1: "a"', '  k1: "b', "c", "", '  d"', "  Assets:Cash  1 USD"),
      txn('  k1: "a"', '  ;1: "b', " ;", " ;", '  ;"', "  Assets:Cash  1 USD"),
    ],
    [
      "a second cost amount, date and label",
      txn(
        '  Assets:Broker  1 HOOL {5 USD, 6 USD, 2026-01-01, 2026-01-05, "a", "b"}',
      ),
      txn(
        '  Assets:Broker  1 HOOL {5 USD       , 2026-01-01            , "a"     }',
      ),
    ],
  ])("hands the engine %s as stock books it", (_label, written, handed) => {
    expect(withStockKeptLines(written)).toBe(handed);
    expect(withStockKeptLines(written).split("\n")).toHaveLength(
      written.split("\n").length,
    );
  });

  it.each([
    [
      "a tags line before the first posting",
      txn("  #early", "  Assets:Cash  1 USD"),
    ],
    [
      "one key on the transaction and its posting",
      txn('  k1: "a"', "  Assets:Cash  1 USD", '    k1: "b"'),
    ],
    [
      "a repeated key on an open",
      '2026-01-01 open Assets:Cash\n  k1: "a"\n  k1: "b"',
    ],
    [
      "key and tag lines inside a narration",
      [
        '2026-01-02 * "x" "first',
        "  k1: 1",
        "  k1: 2",
        '  #late"',
        "  Assets:Cash  1 USD",
        "  Equity:O",
      ].join("\n"),
    ],
    [
      "a repeated key inside a metadata value",
      txn('  memo: "first', "  k1: 1", '  k1: 2"', "  Assets:Cash  1 USD"),
    ],
    [
      "a price at cost in the cost's currency",
      txn("  Assets:Broker  1 HOOL {5 USD} @ 6 USD"),
    ],
    [
      "a cost with one of each component",
      txn('  Assets:Broker  1 HOOL {5 USD, 2026-01-01, "a"}'),
    ],
  ])("leaves %s as written", (_label, written) => {
    expect(withStockKeptLines(written)).toBe(written);
  });
});
