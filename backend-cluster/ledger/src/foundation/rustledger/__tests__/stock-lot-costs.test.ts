import { parseableFiles } from "../parseable-files";
import { postingDecimals } from "../posting-syntax-errors";
import { stockLotCost, withStockLotCosts } from "../stock-lot-costs";

/**
 * w31-routine/334: stock books a lot bought with a total or compound cost at the
 * per-unit figure its 28-digit `Decimal` context divides, and matches a sale
 * on it; rustledger 0.24.0 books it at its own 29-digit quotient. Every
 * expected figure is the one stock 3.2.3's `bean-query` reads as the lot's
 * `cost_number` for the same line; the live engine is pinned in
 * `verify:rustledger` (`scripts/stock-lot-costs.ts`).
 */
const THIRD = "33.33333333333333333333333333";

const rewritten = (line: string) => withStockLotCosts(`${line}\n`).trimEnd();

describe("withStockLotCosts", () => {
  it("writes a total that does not divide as stock's per-unit figure", () => {
    expect(rewritten("  Assets:Broker  3 VTI {{100.00 USD}}")).toBe(
      `  Assets:Broker  3 VTI {${THIRD} USD}`,
    );
    expect(rewritten("  Assets:Broker  6 VTI {{10.00 USD}}")).toBe(
      "  Assets:Broker  6 VTI {1.666666666666666666666666667 USD}",
    );
  });

  it("adds a compound cost's per-unit part as stock does, then divides", () => {
    expect(rewritten("  Assets:Broker  7 VTI {10.00 # 5.00 USD}")).toBe(
      "  Assets:Broker  7 VTI {10.71428571428571428571428571 USD}",
    );
  });

  it("writes a sale the same way, so it matches the lot, and keeps its price", () => {
    expect(
      rewritten("  Assets:Broker  -3 VTI {{100.00 USD}} @ 40.00 USD ; sold"),
    ).toBe(`  Assets:Broker  -3 VTI {${THIRD} USD} @ 40.00 USD ; sold`);
  });

  it("keeps a date, a label and their order", () => {
    expect(
      rewritten('  Assets:Broker  3 VTI {{100.00 USD, 2026-01-02, "lot, a"}}'),
    ).toBe(`  Assets:Broker  3 VTI {${THIRD} USD, 2026-01-02, "lot, a"}`);
    expect(rewritten('  Assets:Broker  3 VTI {"lot", 10 # 0.5 USD}')).toBe(
      '  Assets:Broker  3 VTI {"lot", 10.16666666666666666666666667 USD}',
    );
  });

  it("steps over quoted lot labels containing braces, escaped quotes, hashes, and commas (w31-routine/583)", () => {
    for (const label of ['"lot}1"', '"a{b"', '"a\\"}b"', '"a#b,c"']) {
      expect(rewritten(`  Assets:Broker  3 VTI {${label}, 10 # 5 USD}`)).toBe(
        `  Assets:Broker  3 VTI {${label}, 11.66666666666666666666666667 USD}`,
      );
    }
    expect(rewritten('  Assets:Broker  3 VTI {{"lot}1", 100.00 USD}}')).toBe(
      `  Assets:Broker  3 VTI {"lot}1", ${THIRD} USD}`,
    );
    // A `#` only inside a quoted label stays on the fast path unchanged.
    const quotedHash = '  Assets:Broker  3 VTI {"lot#1", 10 USD}\n';
    expect(withStockLotCosts(quotedHash)).toBe(quotedHash);
  });

  it("reads units and amounts written as expressions", () => {
    expect(rewritten("  Assets:Broker  (1 + 2) VTI {{(50 * 2) USD}}")).toBe(
      `  Assets:Broker  (1 + 2) VTI {${THIRD} USD}`,
    );
  });

  it("leaves a total that divides within 28 digits, where both engines agree", () => {
    for (const line of [
      "  Assets:Broker  4 VTI {{100.00 USD}}",
      "  Assets:Broker  8 VTI {{1000 USD}}",
      "  Assets:Broker  7 VTI {10 # 70 USD}",
    ]) {
      expect(rewritten(line)).toBe(line);
    }
  });

  it("leaves a quotient below 0.1, whose 28 digits the engine cannot hold", () => {
    const line = "  Assets:Broker  30 VTI {{1.00 USD}}";
    expect(rewritten(line)).toBe(line);
  });

  it("leaves a cost with a number or currency left out, a negative one and one stock refuses", () => {
    for (const line of [
      "  Assets:Broker  3 VTI {# 100 USD}",
      "  Assets:Broker  3 VTI {100 # USD}",
      "  Assets:Broker  3 VTI {{100}}",
      "  Assets:Broker  VTI {{100 USD}}",
      "  Assets:Broker  0 VTI {{100 USD}}",
      "  Assets:Broker  3 VTI {{-100 USD}}",
      "  Assets:Broker  3 VTI {{100 USD, *}}",
      "  Assets:Broker  3 VTI {{1 # 100 USD}}",
      "  Assets:Broker  3 VTI {{100 USD, 2026-01-02, 2026-01-03}}",
    ]) {
      expect(rewritten(line)).toBe(line);
    }
  });

  it("leaves strings and comments, and moves no line", () => {
    const source = [
      '2026-01-02 * "buy" "a note',
      "  Assets:Broker  3 VTI {{100.00 USD}}",
      '"',
      "  ; Assets:Broker  3 VTI {{100.00 USD}}",
      "  Assets:Broker  3 VTI {{100.00 USD}}",
      "  Assets:Bank",
      "",
    ].join("\n");
    expect(withStockLotCosts(source).split("\n")).toEqual([
      '2026-01-02 * "buy" "a note',
      "  Assets:Broker  3 VTI {{100.00 USD}}",
      '"',
      "  ; Assets:Broker  3 VTI {{100.00 USD}}",
      `  Assets:Broker  3 VTI {${THIRD} USD}`,
      "  Assets:Bank",
      "",
    ]);
  });

  it("returns a source with no total or compound cost as it is", () => {
    const source = "  Assets:Broker  3 VTI {100 USD}\n  Assets:Bank #tag\n";
    expect(withStockLotCosts(source)).toBe(source);
  });
});

describe("stockLotCost", () => {
  it("is the figure the rewrite writes, and undefined where it writes none", () => {
    const read = (line: string) => {
      const figure = stockLotCost(postingDecimals(line)!);
      return figure && figure.value.toFixed(-figure.exponent);
    };
    expect(read("  Assets:Broker  -3 VTI {{100.00 USD}}")).toBe(THIRD);
    expect(read("  Assets:Broker  3 VTI {{99 USD}}")).toBeUndefined();
    expect(read(`  Assets:Broker  3 VTI {${THIRD} USD}`)).toBeUndefined();
  });
});

describe("parseableFiles and a lot bought with a total", () => {
  it("hands the engine stock's per-unit figure, not the compound {0 # T}", () => {
    const files = {
      "main.bean": [
        '2026-01-02 * "buy"',
        "  Assets:Broker  3 VTI {{100.00 USD}}",
        "  Assets:Broker  4 VTI {{100.00 USD}}",
        "  Assets:Bank",
        "",
      ].join("\n"),
    };
    expect(
      parseableFiles(files, "main.bean")["main.bean"]!.split("\n"),
    ).toEqual([
      '2026-01-02 * "buy"',
      `  Assets:Broker  3 VTI {${THIRD} USD}`,
      "  Assets:Broker  4 VTI {0 # 100.00 USD}",
      "  Assets:Bank",
      "",
    ]);
  });
});
