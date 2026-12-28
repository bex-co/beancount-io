import { isPrint, stockPrintText } from "../stock-print";

describe("isPlainPrint", () => {
  it.each([
    ["PRINT FROM year = 2026", true],
    [" print from close on 2026-01-03;", true],
    ["SELECT * FROM entries", false],
    ["PRINTS", false],
  ])("reads %p as a PRINT statement: %p", (query, expected) => {
    expect(isPrint(query)).toBe(expected);
  });
});

describe("stockPrintText", () => {
  const text = (...cells: string[]) =>
    stockPrintText({
      columns: ["directive"],
      rows: cells.map((cell) => [cell]),
      errors: [],
    });

  // Each expectation is stock beanquery 0.2.0's PRINT of the same entries.
  it("opens with a blank line when the first entry is a commodity, as print_entries does", () => {
    expect(
      text(
        "2025-12-31 commodity HOOL\n",
        "2026-01-01 open Assets:Cash USD\n",
        "2026-01-01 close Assets:Cash\n",
      ),
    ).toBe(
      "\n2025-12-31 commodity HOOL\n" +
        "\n2026-01-01 open Assets:Cash USD\n" +
        "\n2026-01-01 close Assets:Cash\n",
    );
  });

  it("keeps a run of one type together and sets each transaction apart", () => {
    expect(
      text(
        "2026-01-01 open Assets:Cash USD\n",
        "2026-01-01 open Equity:Opening\n",
        '2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        '2026-01-02 ! "B"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        "2026-01-03 price HOOL 10 USD\n",
        "2026-01-03 price HOOL 11 USD\n",
        "2026-01-04 pad Assets:Cash Equity:Opening\n",
        '2026-01-04 P "(Padding)"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        '2026-01-05 note Assets:Cash "n"\n',
      ),
    ).toBe(
      "2026-01-01 open Assets:Cash USD\n" +
        "2026-01-01 open Equity:Opening\n" +
        '\n2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        '\n2026-01-02 ! "B"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        "\n2026-01-03 price HOOL 10 USD\n" +
        "2026-01-03 price HOOL 11 USD\n" +
        "\n2026-01-04 pad Assets:Cash Equity:Opening\n" +
        '\n2026-01-04 P "(Padding)"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        '\n2026-01-05 note Assets:Cash "n"\n',
    );
  });

  it("ends each directive with one newline and prints nothing for no entries", () => {
    expect(text("2026-01-01 open Assets:Cash USD")).toBe(
      "2026-01-01 open Assets:Cash USD\n",
    );
    expect(text()).toBe("");
  });

  // 0.25's own PRINT opens a transaction's row with a blank line (w6/m14).
  it("reads the engine's leading blank line as stock's gap, not one more", () => {
    expect(
      text(
        "2026-01-01 open Assets:Cash USD\n",
        '\n2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n',
        "\n2026-01-03 balance Assets:Cash 1 USD\n",
      ),
    ).toBe(
      "2026-01-01 open Assets:Cash USD\n" +
        '\n2026-01-02 * "A"\n  Assets:Cash  1 USD\n  Equity:Opening  -1 USD\n' +
        "\n2026-01-03 balance Assets:Cash 1 USD\n",
    );
  });
});
