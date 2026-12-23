import type { QueryResult } from "@rustledger/wasm";
import { readsAccountsTable } from "../account-dates";
import { withWrittenBookings } from "../written-bookings";

const answer = (...cells: string[]) =>
  ({
    columns: ["entry"],
    rows: cells.map((cell) => [cell]),
    errors: [],
  }) as unknown as QueryResult;

const written = new Map<string, string | undefined>([
  ["Assets:Broker", "FIFO"],
  ["Assets:Fund", undefined],
]);

describe("withWrittenBookings", () => {
  it("prints each open with the method the ledger wrote, or none", () => {
    const { rows } = withWrittenBookings(
      "/* all */ PRINT FROM year = 2024",
      answer(
        '2024-01-01 open Assets:Broker ABC,XYZ "NONE"\n  note: "x"\n',
        '\n2024-01-01 open Assets:Fund "NONE"\n',
        '2024-01-01 open Assets:Own "NONE"\n',
        '2024-01-02 * "open Assets:Broker" "NONE"\n',
      ),
      written,
    );
    expect(rows).toEqual([
      ['2024-01-01 open Assets:Broker ABC,XYZ "FIFO"\n  note: "x"\n'],
      ["\n2024-01-01 open Assets:Fund\n"],
      ['2024-01-01 open Assets:Own "NONE"\n'],
      ['2024-01-02 * "open Assets:Broker" "NONE"\n'],
    ]);
  });

  it("leaves every other statement's cells alone", () => {
    const result = answer('2024-01-01 open Assets:Broker "NONE"');
    expect(withWrittenBookings("SELECT narration", result, written)).toBe(
      result,
    );
  });
});

describe("readsAccountsTable", () => {
  it.each([
    ["SELECT account, booking FROM #accounts", true],
    ["select booking from accounts where booking = 'FIFO'", true],
    ["SELECT booking FROM (SELECT booking FROM #accounts)", true],
    ["SELECT account, sum(position) GROUP BY account", false],
    ["SELECT accounts FROM #entries", false],
    ["SELECT narration WHERE narration = 'FROM accounts'", false],
  ])("%s: %s", (query, expected) => {
    expect(readsAccountsTable(query)).toBe(expected);
  });
});
