import type { QueryResult } from "@rustledger/wasm";
import {
  queryResultToShellResult,
  queryResultToText,
} from "../ledger-shell-mappers";

const inventory = (...units: [string, string][]) => ({
  positions: units.map(([number, currency]) => ({
    units: { number, currency },
  })),
});

const result = (
  rows: unknown[][],
  columns = ["account", "balance"],
): QueryResult => ({ columns, rows, errors: [] }) as unknown as QueryResult;

/**
 * w23-routine/200: an inventory that nets to nothing is blank in the text table, like
 * the `{}` the structured cell carries and stock's blank — the text used to
 * print the engine's zero-unit position as an invented `0.00 USD`.
 */
describe("inventory cells in the text table", () => {
  const lines = (rows: unknown[][]) =>
    queryResultToText(result(rows)).trimEnd().split("\n").slice(2);

  it("blanks a zero-net inventory and keeps the structured cell empty too", () => {
    const rows = [
      ["Assets:Cash", inventory(["5.00", "USD"])],
      ["Equity:Opening", inventory(["0.00", "USD"])],
    ];
    const text = lines(rows);
    expect(text[0]).toContain("5.00 USD");
    expect(text[1]).not.toMatch(/\d/);
    expect(text[1]).toContain("Equity:Opening");
    expect(queryResultToShellResult(result(rows)).table?.rows[1]?.[1]).toEqual(
      {},
    );
  });

  it("blanks an inventory whose lots in one currency cancel, and an empty one", () => {
    const text = lines([
      ["A", inventory(["5", "USD"], ["-5", "USD"])],
      ["B", inventory()],
    ]);
    expect(text[0]).not.toMatch(/\d/);
    expect(text[1]).not.toMatch(/\d/);
  });

  it("drops only the netted-out currency from a mixed inventory", () => {
    const [row] = lines([["A", inventory(["0", "EUR"], ["7.50", "USD"])]]);
    expect(row).toContain("7.50 USD");
    expect(row).not.toContain("EUR");
  });
});

/**
 * w31-routine/160: a sale that empties a lot leaves it in the engine's inventory as a
 * zero-unit position beside the lots still held. Stock removes the lot, so
 * `sum(position)` of 3 VTI held after selling a 5 VTI lot reads `3 VTI`, not
 * `0 VTI, 3 VTI`. The cells are the engine's own, from the note's ledger.
 */
describe("an emptied lot beside a held one", () => {
  const afterSale = inventory(["0", "VTI"], ["3", "VTI"]);
  const lines = (rows: unknown[][], columns: string[]) =>
    queryResultToText(result(rows, columns))
      .trimEnd()
      .split("\n")
      .slice(2)
      .map((line) => line.trimEnd());

  it("reads as the held lot alone in a sum(position) cell", () => {
    const columns = ["account", "sum(position)"];
    const rows = [["Assets:Broker", afterSale]];
    expect(lines(rows, columns)).toEqual(["Assets:Broker          3 VTI"]);
    expect(queryResultToShellResult(result(rows, columns)).table?.rows).toEqual(
      [["Assets:Broker", { VTI: "3" }]],
    );
  });

  it("reads as the held lot alone in a running balance column", () => {
    const columns = ["date", "balance"];
    const rows = [
      ["2026-01-02", inventory(["5", "VTI"])],
      ["2026-01-03", inventory(["5", "VTI"], ["3", "VTI"])],
      ["2026-01-04", afterSale],
    ];
    expect(lines(rows, columns)).toEqual([
      "2026-01-02    5 VTI",
      "2026-01-03    8 VTI",
      "2026-01-04    3 VTI",
    ]);
  });

  it("sums every lot still held and drops each emptied one", () => {
    const [row] = lines(
      [
        [
          "Assets:Broker",
          inventory(
            ["0", "GLD"],
            ["0", "GLD"],
            ["2", "GLD"],
            ["5", "GLD"],
            ["0.00", "USD"],
            ["10.00", "USD"],
          ),
        ],
      ],
      ["account", "sum(position)"],
    );
    expect(row).toBe("Assets:Broker  7 GLD, 10.00 USD");
  });

  it("does not take the scale of an emptied lot into the structured sum", () => {
    // Stock's inventory holds only the 3 VTI lot, so fava's `simple_units`
    // reads 3, not the 3.00 that summing in the emptied 0.00 lot gave.
    const rows = [["Assets:Broker", inventory(["0.00", "VTI"], ["3", "VTI"])]];
    const columns = ["account", "sum(position)"];
    expect(queryResultToShellResult(result(rows, columns)).table?.rows).toEqual(
      [["Assets:Broker", { VTI: "3" }]],
    );
    expect(lines(rows, columns)).toEqual(["Assets:Broker          3 VTI"]);
  });

  it("still blanks an inventory of emptied lots only", () => {
    const rows = [["Assets:Broker", inventory(["0", "VTI"], ["0", "VTI"])]];
    const columns = ["account", "sum(position)"];
    const [row] = lines(rows, columns);
    expect(row).toBe("Assets:Broker");
    expect(
      queryResultToShellResult(result(rows, columns)).table?.rows[0]?.[1],
    ).toEqual({});
  });
});

/**
 * w3-routine/672: the engine lists an inventory's positions in the order the rows'
 * postings came in, so a yearly income column read `USD, VACHR, IRAUSD` for one
 * year and `IRAUSD, USD, VACHR` for the next. Stock `bean-query` (beanquery
 * 0.2.0, `InventoryRenderer.positionsortkey`) lists every row by currency, A to
 * Z. The first two rows are the engine's own cells for the note's query on
 * the example ledger.
 */
describe("the order of an inventory's positions", () => {
  const lines = (rows: unknown[][], columns: string[]) =>
    queryResultToText(result(rows, columns))
      .trimEnd()
      .split("\n")
      .slice(2)
      .map((line) => line.trimEnd());

  it("lists every row's currencies A to Z, whatever order the engine gave", () => {
    const rows = [
      [
        2015,
        inventory(
          ["-134381.10", "USD"],
          ["-135", "VACHR"],
          ["-18000", "IRAUSD"],
        ),
      ],
      [
        2016,
        inventory(
          ["-18000", "IRAUSD"],
          ["-129974.58", "USD"],
          ["-130", "VACHR"],
        ),
      ],
      [
        2017,
        inventory(["-90", "VACHR"], ["-93588.90", "USD"], ["-18500", "IRAUSD"]),
      ],
    ];
    expect(lines(rows, ["y", "p"])).toEqual([
      "2015  -18000 IRAUSD, -134381.10 USD, -135 VACHR",
      "2016  -18000 IRAUSD, -129974.58 USD, -130 VACHR",
      "2017  -18500 IRAUSD, -93588.90 USD, -90 VACHR",
    ]);
  });

  it("compares currency names by code point, as stock's sort does", () => {
    // The example ledger's assets in the order its account tree took them,
    // and two names that a punctuation mark and a digit tell apart.
    const [row] = lines(
      [
        [
          "Assets:US",
          inventory(
            ["1.00", "USD"],
            ["2", "VACHR"],
            ["3.000", "VBMPX"],
            ["4.000", "RGAGX"],
            ["5", "VEA"],
            ["6", "ITOT"],
            ["7", "VHT"],
            ["8", "GLD"],
            ["9", "A.B"],
            ["10", "A1"],
          ),
        ],
      ],
      ["account", "sum(position)"],
    );
    expect(row).toBe(
      "Assets:US  9 A.B, 10 A1, 8 GLD, 6 ITOT, 4.000 RGAGX, 1.00 USD, 2 VACHR, 3.000 VBMPX, 5 VEA, 7 VHT",
    );
  });

  it("leaves the structured cell's sums as they were", () => {
    const rows = [[2015, inventory(["-135", "VACHR"], ["-18000", "IRAUSD"])]];
    expect(
      queryResultToShellResult(result(rows, ["y", "p"])).table?.rows,
    ).toEqual([[2015, { IRAUSD: "-18000", VACHR: "-135" }]]);
  });
});

/**
 * w31-routine/434: the engine's inventory cell carries each lot's units and
 * not its cost, so the text listed an account's lots as bare numbers
 * (`8 GLD, 5 GLD, 2 GLD, 2 GLD`) that read as duplicates. Stock prints each
 * lot with its cost; with no cost to print, the text sums a currency's lots,
 * as the structured cell, Fava and stock's `units(…)` read them. The cells are
 * the engine's own for the note's queries on the example ledger and on its
 * synthetic two-lot ledger.
 */
describe("an inventory that holds a currency in several lots", () => {
  const lines = (rows: unknown[][], columns: string[]) =>
    queryResultToText(result(rows, columns))
      .trimEnd()
      .split("\n")
      .slice(2)
      .map((line) => line.trimEnd());

  it("reads each currency's lots as one sum, beside a second currency", () => {
    const columns = ["account", "balance"];
    const rows = [
      [
        "Assets:US:ETrade",
        inventory(
          ["8", "GLD"],
          ["5", "GLD"],
          ["2", "GLD"],
          ["2", "GLD"],
          ["50", "ITOT"],
          ["19", "ITOT"],
          ["18", "ITOT"],
          ["9", "ITOT"],
          ["8", "ITOT"],
          ["10.00", "USD"],
        ),
      ],
    ];
    expect(lines(rows, columns)).toEqual([
      "Assets:US:ETrade  17 GLD, 104 ITOT, 10.00 USD",
    ]);
    expect(queryResultToShellResult(result(rows, columns)).table?.rows).toEqual(
      [["Assets:US:ETrade", { GLD: "17", ITOT: "104", USD: "10.00" }]],
    );
  });

  it("sums a running balance at the widest scale written, as stock's units() does", () => {
    const columns = ["date", "position", "balance"];
    const rows = [
      [
        "2020-01-06",
        {
          units: { number: "3.141592", currency: "QAF" },
          cost: { number: "10.00", currency: "USD", date: "2020-01-06" },
        },
        inventory(["3.141592", "QAF"]),
      ],
      [
        "2020-01-07",
        {
          units: { number: "2", currency: "QAF" },
          cost: { number: "10.00", currency: "USD", date: "2020-01-07" },
        },
        inventory(["3.141592", "QAF"], ["2", "QAF"]),
      ],
    ];
    expect(lines(rows, columns)).toEqual([
      "2020-01-06   3.141592 QAF {10.00 USD, 2020-01-06}   3.141592 QAF",
      "2020-01-07   2        QAF {10.00 USD, 2020-01-07}   5.141592 QAF",
    ]);
  });

  it("sums short lots and a currency's lots of either sign", () => {
    const [short, mixed] = lines(
      [
        [
          "Assets:Short",
          inventory(["-5", "GLD"], ["-2", "GLD"], ["-3.5", "GLD"]),
        ],
        ["Assets:Both", inventory(["5", "GLD"], ["-2", "GLD"])],
      ],
      ["account", "sum(position)"],
    );
    expect(short).toBe("Assets:Short      -10.5 GLD");
    expect(mixed).toBe("Assets:Both         3   GLD");
  });

  it("reads every inventory cell as the structured cell does", () => {
    const columns = ["p"];
    const rows = [
      [inventory(["2", "GLD"], ["5", "GLD"], ["3.25", "GLD"])],
      [inventory(["7", "VHT"], ["-7", "VHT"])],
      [inventory(["0", "VTI"], ["3.00", "VTI"], ["1.5", "VTI"])],
      [inventory(["1.10", "USD"], ["-1.1", "USD"], ["4", "EUR"])],
    ];
    const structured = queryResultToShellResult(result(rows, columns)).table
      ?.rows as [Record<string, string>][];
    const fromStructured = structured.map(([units]) =>
      Object.keys(units)
        .sort()
        .map((currency) => `${units[currency]} ${currency}`)
        .join(", "),
    );
    // The text lines each number up on its decimal point (w31-routine/658).
    expect(
      lines(rows, columns).map((line) => line.trim().replace(/ +/gu, " ")),
    ).toEqual(fromStructured);
    expect(fromStructured).toEqual(["10.25 GLD", "", "4.50 VTI", "4 EUR"]);
  });
});
