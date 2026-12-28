import { firstNewLedgerError, type LedgerError } from "../new-ledger-error";

// A raw file save that leaves a new ledger error warns with it (w21/m1). The
// comparison must not blame the save for errors the ledger already had.
const balance = (lineno: number) => ({
  message: "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD",
  filename: "main.bean",
  lineno,
});
const duplicate = (lineno: number) => ({
  message: "Duplicate open directive for Assets:Cash",
  filename: "main.bean",
  lineno,
});

describe("firstNewLedgerError", () => {
  it("names the error a save added", () => {
    expect(firstNewLedgerError([], [balance(84)])).toEqual(balance(84));
  });

  it("ignores an existing error the save only moved", () => {
    expect(firstNewLedgerError([duplicate(90)], [duplicate(87)])).toBe(null);
  });

  it("counts a second copy of a known error as new", () => {
    expect(
      firstNewLedgerError([duplicate(3)], [duplicate(3), duplicate(9)]),
    ).toEqual(duplicate(9));
  });

  it("finds the new one among existing errors", () => {
    expect(
      firstNewLedgerError([duplicate(3)], [duplicate(3), balance(84)]),
    ).toEqual(balance(84));
  });

  it("reports nothing for a save that fixed an error", () => {
    expect(firstNewLedgerError([balance(84)], [])).toBe(null);
  });

  it("reports nothing without a snapshot from before the save", () => {
    expect(firstNewLedgerError(null, [balance(84)])).toBe(null);
    expect(firstNewLedgerError([], undefined)).toBe(null);
  });
});

/** An error as `getLedgerErrors` lists it; no file is one the server cannot place. */
const at = (
  message: string,
  filename: string | null = "main.bean",
  lineno: number | null = filename === null ? null : 9,
): LedgerError => ({ message, filename, lineno });
const failing = (
  got: string,
  { account = "Assets:Checking", expected = "60.00", lineno = 9 } = {},
) =>
  at(
    `Balance failed for ${account}: expected ${expected} USD, got ${got}`,
    "main.bean",
    lineno,
  );
const refused = (requested: number, available: number, tag: string) =>
  at(
    `Not enough units in Assets:Broker: requested ${requested}, available ${available}; not enough to reduce (${tag})`,
  );
const SELL = '2026-11-05, "sell"';

// A right entry that moves a failing balance's figure left the ledger with the
// same error, and the alert blamed the save for it (w23-routine/545).
describe("firstNewLedgerError, for an error whose figure a save moved", () => {
  const before = [failing("100.00 USD (40.00 too much)")];

  it("ignores a failing balance that a save brings nearer, or past", () => {
    for (const got of [
      "75.00 USD (15.00 too much)",
      "70.00 USD (10.00 too much)",
      "50.00 USD (10.00 too little)",
    ]) {
      const after = [failing(got, { lineno: 12 })];
      expect(firstNewLedgerError(before, after)).toBe(null);
    }
  });

  it("names a balance that starts to fail, with its figures", () => {
    const starts = failing("75.00 USD (15.00 too much)");
    expect(firstNewLedgerError([], [starts])).toBe(starts);
    // Beside one that failed before, with a figure that moved too.
    const moved = failing("95.00 USD (35.00 too much)");
    for (const other of [
      { account: "Assets:Savings" },
      { expected: "61.00" },
    ]) {
      const added = failing("95.00 USD (35.00 too much)", other);
      expect(firstNewLedgerError(before, [moved, added])).toBe(added);
      expect(firstNewLedgerError(before, [added, moved])).toBe(added);
      // The save repaired the one and broke the other.
      expect(firstNewLedgerError(before, [added])).toBe(added);
    }
  });

  it("names the second failing copy, not the first, wherever it is", () => {
    const old = failing("100.00 USD (40.00 too much)", { lineno: 12 });
    const above = failing("90.00 USD (30.00 too much)", { lineno: 6 });
    const below = failing("90.00 USD (30.00 too much)", { lineno: 15 });
    expect(firstNewLedgerError(before, [above, old])).toBe(above);
    expect(firstNewLedgerError(before, [old, below])).toBe(below);
  });

  it("names a new error of another kind after one that moved", () => {
    const moved = failing("75.00 USD (15.00 too much)");
    const added = at("Transaction does not balance: residual 1 USD");
    expect(firstNewLedgerError(before, [moved, added])).toBe(added);
  });

  it("names the first of several, one in a file before one in none", () => {
    const moved = failing("75.00 USD (15.00 too much)");
    const first = at("Account Assets:A was never opened");
    const next = at("Account Assets:B was never opened");
    const nowhere = at("Missing Commodity directive for 'USD' in 'A:B'", null);
    const after = [moved, first, next, nowhere];
    expect(firstNewLedgerError(before, after)).toBe(first);
    expect(firstNewLedgerError(before, [nowhere, moved, next])).toBe(next);
    expect(firstNewLedgerError(before, [moved, nowhere])).toBe(nowhere);
  });

  it("ignores a refused sale that finds more units, or is edited", () => {
    const sale = [refused(50, 14, SELL)];
    for (const after of [
      refused(50, 17, SELL),
      refused(50, 14, '2026-11-06, "sell (all, 2)"'),
      refused(50, 17, '2026-11-06, "sell\nall"'),
    ]) {
      expect(firstNewLedgerError(sale, [after])).toBe(null);
    }
  });

  it("names a second sale at a wrong cost, not the one whose average moved", () => {
    const sale = (cost: string, average: string, lineno: number) =>
      at(
        `Cost basis on reducing posting is too far from the average cost (${cost} vs. ${average})`,
        "main.bean",
        lineno,
      );
    const known = [sale("20", "10", 12)];
    const moved = sale("20", "11", 16);
    expect(firstNewLedgerError(known, [moved])).toBe(null);
    const other = sale("25", "11", 20);
    expect(firstNewLedgerError(known, [moved, other])).toBe(other);
    expect(firstNewLedgerError(known, [other])).toBe(other);
    const alike = sale("20", "11", 20);
    expect(firstNewLedgerError(known, [moved, alike])).toBe(alike);
  });

  it("names a refused sale of other units, and a second one", () => {
    const sale = refused(50, 14, SELL);
    const other = refused(60, 14, SELL);
    expect(firstNewLedgerError([sale], [other])).toBe(other);
    const earlier = refused(50, 14, '2026-10-01, "sell"');
    expect(firstNewLedgerError([sale], [earlier, sale])).toBe(earlier);
  });
});

// The engine gives one reason a transaction is refused for, and it follows the
// lots before the entry: each purchase a sale lacked opened the alert
// (w23-routine/547).
describe("firstNewLedgerError, for a transaction refused for another reason", () => {
  const TAG = '2024-05-01, "sell"';
  const NO_LOTS = `interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (${TAG})`;
  const AMBIGUOUS = `Ambiguous lot match for ACME: 2 lots match in Assets:Broker (${TAG})`;
  const NO_LOT = `No matching lot for ACME in Assets:Broker (${TAG})`;
  const SHORT = refused(5, 3, TAG).message;

  it("ignores a sale that was refused before, whatever for", () => {
    const reasons = [NO_LOTS, SHORT, AMBIGUOUS, NO_LOT];
    for (const before of reasons) {
      for (const after of reasons) {
        expect([
          before,
          after,
          firstNewLedgerError([at(before)], [at(after)]),
        ]).toEqual([before, after, null]);
      }
    }
  });

  it("names a sale that was booked, of another entry or file", () => {
    expect(firstNewLedgerError([], [at(SHORT)])).toEqual(at(SHORT));
    for (const other of [
      refused(5, 3, '2024-05-02, "sell"'),
      refused(5, 3, '2024-05-01, "sell more"'),
      at(SHORT, "2024.bean"),
      at("Transaction does not balance: residual -10 USD"),
      at("Account Income:Gains was never opened"),
    ]) {
      expect(firstNewLedgerError([at(NO_LOTS)], [other])).toBe(other);
    }
  });

  it("names the one the save added, not the one refused before", () => {
    const second = at(AMBIGUOUS, "main.bean", 20);
    const known = at(SHORT, "main.bean", 7);
    expect(firstNewLedgerError([known], [known, second])).toBe(second);
    expect(firstNewLedgerError([known], [second, known])).toBe(second);
    const broken = at(NO_LOT.replace("sell", "sell later"));
    expect(firstNewLedgerError([at(NO_LOT)], [at(SHORT), broken])).toBe(broken);
  });

  it("tells two entries of a day apart by what each requests", () => {
    expect(
      firstNewLedgerError(
        [refused(7, 3, TAG), at(NO_LOTS)],
        [refused(5, 3, TAG), refused(7, 4, TAG)],
      ),
    ).toBe(null);
  });
});

// What each rule matches: an error before a save, the same one after it, and
// one that is new though it reads much alike. The servers' own rows are in
// their `__tests__/matching-messages.ts`.
const SAME_ERROR: [string, string, string][] = [
  [
    "Balance exceeds explicit tolerance for A:B: expected 60.00 USD ~ 0.01, got 100.00 USD (40.00 too much)",
    "Balance exceeds explicit tolerance for A:B: expected 60.00 USD ~ 0.01, got 75.00 USD (15.00 too much)",
    "Balance exceeds explicit tolerance for A:B: expected 60.00 USD ~ 0.02, got 75.00 USD (15.00 too much)",
  ],
  [
    'interpolation failed: cannot infer currency for posting to account A:B (2026-02-01, "Lunch")',
    'interpolation failed: cannot infer currency for posting to account A:B (2026-02-02, "Dinner")',
    'interpolation failed: cannot infer currency for posting to account A:C (2026-02-01, "Lunch")',
  ],
  [
    'Ambiguous lot match for ACME: 2 lots match in A:B (2026-06-01, "sell")',
    'Ambiguous lot match for ACME: 3 lots match in A:B (2026-06-01, "sell")',
    'Ambiguous lot match for ACME: 2 lots match in A:C (2026-06-01, "sell")',
  ],
  [
    "Attempt to pad an entry with cost for balance: (5 ACME {10 USD, 2026-01-05})",
    "Attempt to pad an entry with cost for balance: (4 ACME {10 USD, 2026-01-05})",
    "Unused Pad entry",
  ],
  [
    "Missing Commodity directive for 'USD' in 'Assets:Cash'",
    "Missing Commodity directive for 'USD' in 'Assets:Aaa'",
    "Missing Commodity directive for 'EUR' in 'Assets:Cash'",
  ],
  [
    "More than one currency in account 'A:B': USD,EUR",
    "More than one currency in account 'A:B': EUR,USD",
    "More than one currency in account 'A:B': EUR,GBP,USD",
  ],
  [
    "More than one cost currency in account 'A:B': USD,EUR",
    "More than one cost currency in account 'A:B': EUR,USD",
    "More than one currency in account 'A:B': EUR,USD",
  ],
  // A sale's own figure beside one that earlier purchases set (w23-routine/546).
  [
    "Cost basis on reducing posting is too far from the average cost (20 vs. 10)",
    "Cost basis on reducing posting is too far from the average cost (20 vs. 11)",
    "Cost basis on reducing posting is too far from the average cost (21 vs. 11)",
  ],
  [
    "Cost basis on reducing posting is too far from the average cost (-20.123456789 vs. -10)",
    "Cost basis on reducing posting is too far from the average cost (-20.123456789 vs. 10.66857142857142857142857143)",
    "Cost basis on reducing posting is too far from the average cost (20.123456789 vs. -10)",
  ],
  [
    'Assets:Broker: AVERAGE pool of ACME costs 10 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
    'Assets:Broker: AVERAGE pool of ACME costs 11 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
    'Assets:Broker: AVERAGE pool of ACME costs 11 USD per unit, not the 21 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
  ],
  [
    "Assets:Broker: AVERAGE pool of ACME: the reduced units cost 30.00 USD at the pool's average, not the total 2000.50 USD the cost spec states; write the pool's cost or leave the spec empty (2026-05-01, \"Sell\")",
    "Assets:Broker: AVERAGE pool of ACME: the reduced units cost 33.65 USD at the pool's average, not the total 2000.50 USD the cost spec states; write the pool's cost or leave the spec empty (2026-05-01, \"Sell\")",
    "Assets:Broker: AVERAGE pool of ACME: the reduced units cost 33.65 USD at the pool's average, not the total 2000.00 USD the cost spec states; write the pool's cost or leave the spec empty (2026-05-01, \"Sell\")",
  ],
  [
    'Assets:Broker: {*} merge of ACME: the merged pool costs 10 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
    'Assets:Broker: {*} merge of ACME: the merged pool costs 11 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
    'Assets:Broker: {*} merge of ACME: the merged pool costs 11 USD per unit, not the 21 USD the cost spec states (2026-05-01, "Sell")',
  ],
  [
    'Assets:Broker: {*} merge of ACME: the reduced units cost 50 USD at the merged pool\'s price, not the total 100 USD the cost spec states (2026-05-01, "Sell")',
    'Assets:Broker: {*} merge of ACME: the reduced units cost 55 USD at the merged pool\'s price, not the total 100 USD the cost spec states (2026-05-01, "Sell")',
    'Assets:Broker: {*} merge of ACME: the reduced units cost 55 USD at the merged pool\'s price, not the total 101 USD the cost spec states (2026-05-01, "Sell")',
  ],
  [
    "Invalid price vs. proceeds/gains: (75 USD) vs. (40 USD); difference: (35 USD)",
    "Invalid price vs. proceeds/gains: (75 USD) vs. (46 USD); difference: (29 USD)",
    "Invalid price vs. proceeds/gains: (80 USD) vs. (46 USD); difference: (34 USD)",
  ],
  [
    'interpolation failed: inferred cost for USD posting is negative (-12 per unit); a lot cannot be acquired at a negative cost (2026-05-01, "Sell")',
    'interpolation failed: inferred cost for USD posting is negative (-10.8 per unit); a lot cannot be acquired at a negative cost (2026-05-01, "Sell")',
    'interpolation failed: inferred cost for EUR posting is negative (-12 per unit); a lot cannot be acquired at a negative cost (2026-05-01, "Sell")',
  ],
  [
    'interpolation failed: the price of the Income:Gains posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
    'interpolation failed: the price of the Income:Gains posting would have to be -10.8 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
    'interpolation failed: the price of the Income:Other posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
  ],
  [
    "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Options",
    "AAPL260619P00150000 expired 2026-06-19 but -5 contract(s) remain open in Assets:Options",
    "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Other",
  ],
  [
    "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14700.00 USD (strike 150 × 100 − premium 300.00)",
    "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14690.00 USD (strike 150 × 100 − premium 310.00)",
    "AAPL260619P00150000 assignment: AAPL basis 14900.00 USD, expected 14690.00 USD (strike 150 × 100 − premium 310.00)",
  ],
  [
    "AAPL260619P00150000 assignment: AAPL purchase has no cost; expected basis 14700.00 USD",
    "AAPL260619P00150000 assignment: AAPL purchase has no cost; expected basis 14690.00 USD",
    "AAPL260619P00150000 assignment: MSFT purchase has no cost; expected basis 14700.00 USD",
  ],
  [
    "AAPL260619P00150000 assignment: option leg priced at 0.00 USD, not its cost 300.00 USD; close it at cost and fold the premium into the AAPL leg",
    "AAPL260619P00150000 assignment: option leg priced at 0.00 USD, not its cost 310.00 USD; close it at cost and fold the premium into the AAPL leg",
    "AAPL260619P00150000 assignment: option leg priced at 1.00 USD, not its cost 310.00 USD; close it at cost and fold the premium into the AAPL leg",
  ],
  // Why a managed price include has no prices (w31-routine/670).
  [
    'include "https://beancount.io/prices/VTI": managed price source is unavailable; no validated price feed could be fetched yet: fetch failed (http): HTTP 503',
    'include "https://beancount.io/prices/VTI": no such price pair; did you mean https://beancount.io/prices/VTI-USD? Choose one at https://beancount.io/live-prices',
    'include "https://beancount.io/prices/ITOT": no such price pair; choose one at https://beancount.io/live-prices',
  ],
  // The words of a server older than the app.
  [
    "Balance failed for 'A:B': expected 0 USD != accumulated 49.75 USD (49.75 too much)",
    "Balance failed for 'A:B': expected 0 USD != accumulated 29.75 USD (29.75 too much)",
    "Balance failed for 'A:C': expected 0 USD != accumulated 29.75 USD (29.75 too much)",
  ],
  [
    "Insufficient units of ACME: requested 10, available 5",
    "Insufficient units of ACME: requested 10, available 7",
    "Insufficient units of ACME: requested 12, available 5",
  ],
  [
    'No position matches "1 ACME {10 USD}" against balance (-2 ACME)',
    'No position matches "1 ACME {10 USD}" against balance (-2 ACME, 6 ACME {30 USD})',
    'No position matches "2 ACME {10 USD}" against balance (-2 ACME)',
  ],
  [
    'Not enough lots to reduce "1 ACME {30 USD}": 6 ACME {30 USD}',
    'Not enough lots to reduce "1 ACME {30 USD}": 2 ACME {30 USD}, 6 ACME {30 USD}',
    'Not enough lots to reduce "2 ACME {30 USD}": 6 ACME {30 USD}',
  ],
  [
    'Ambiguous matches for "1 ACME {}": 6 ACME {30 USD}',
    'Ambiguous matches for "1 ACME {}": 6 ACME {30 USD}, 1 ACME {40 USD}',
    'Ambiguous matches for "2 ACME {}": 6 ACME {30 USD}',
  ],
  [
    "Ambiguous match: 2 lots match for ACME",
    "Ambiguous match: 3 lots match for ACME",
    "Ambiguous match: 2 lots match for BOND",
  ],
];

// One error per thing, on whichever copy the engine reads last or first.
const IN_ANY_FILE = [
  "More than one currency in account 'A:B': EUR,USD",
  "Currency 'ACME' is used both with and without cost",
  "Disagreeing price entries",
  'Duplicate entry: 2026-02-01 "Groceries"',
  "Duplicate balance assertion with different amounts",
  "Duplicate commodity directives for 'ACME'",
  "Account A:B is already open (opened on 2026-01-01)",
  "Account A:B is opened again after its close on 2026-06-30",
  "Account A:B already closed",
  'Duplicate transaction: 2026-01-01 "Groceries"',
  "Unused Pad entry",
  'Duplicate filename parsed: "a/x.bean"',
  'Plugin not found: "zerosums"',
  'Plugin "my.own" is not one Beancount.io can run, so it was skipped: check its name or remove the line.',
];

describe("firstNewLedgerError, by the servers' matching rules", () => {
  it("matches what a save can change in a message, and nothing else", () => {
    for (const [before, same, other] of SAME_ERROR) {
      expect([same, firstNewLedgerError([at(before)], [at(same)])]).toEqual([
        same,
        null,
      ]);
      const added = at(other);
      expect(firstNewLedgerError([at(before)], [added])).toBe(added);
    }
  });

  it("matches an error that moves to another copy, in any file", () => {
    for (const message of IN_ANY_FILE) {
      const moved = at(message, "2026.bean", 1);
      expect([message, firstNewLedgerError([at(message)], [moved])]).toEqual([
        message,
        null,
      ]);
      // A second one is new, and it is the one in the other file.
      expect(firstNewLedgerError([at(message)], [moved, at(message)])).toBe(
        moved,
      );
    }
  });

  it("counts any other error in another file as a second one", () => {
    for (const message of [
      "Balance failed for A:B: expected 60.00 USD, got 100.00 USD (40.00 too much)",
      "Account A:B was never opened",
      "Transaction does not balance: residual 1 USD",
      'Duplicate filename parsed: "a.bean" (include cycle: a.bean -> a.bean)',
    ]) {
      const other = at(message, "2026.bean", 1);
      expect(firstNewLedgerError([at(message)], [other])).toBe(other);
      expect(firstNewLedgerError([at(message)], [other, at(message)])).toBe(
        other,
      );
    }
  });

  it("matches an error that loses its file or gets one, once", () => {
    const placed = failing("2 USD (2 too much)", { expected: "0" });
    const lost = at(placed.message, null);
    expect(firstNewLedgerError([placed], [lost])).toBe(null);
    expect(firstNewLedgerError([lost], [placed])).toBe(null);
    const second = { ...placed, filename: "2026.bean" };
    expect(firstNewLedgerError([lost], [second, placed])).toBe(placed);
    expect(firstNewLedgerError([placed], [lost, lost])).toBe(lost);
    // One in its own file is matched there first.
    expect(firstNewLedgerError([lost, placed], [second, placed])).toBe(null);
    const other = at("Account A:B was never opened");
    expect(firstNewLedgerError([lost], [other])).toBe(other);
  });

  it("reads each error a fixed number of times, however many there are", () => {
    let reads = 0;
    const many = (got: number) =>
      Array.from({ length: 3000 }, (_, i) => ({
        // Alike but for the figure, in many files and in none.
        get message() {
          reads += 1;
          return `Balance failed for A:B: expected 60.00 USD, got ${got} USD`;
        },
        filename: i % 3 === 0 ? null : `${i % 700}.bean`,
        lineno: i,
      }));
    expect(firstNewLedgerError(many(1), many(2))).toBe(null);
    expect(reads <= 6000 * 5).toBe(true);
  });
});
