import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import {
  atLinesBeforeEdits,
  newLedgerErrors,
  projectNewLedgerErrors,
  refuseProjectedErrors,
  type LineEdit,
} from "../new-ledger-errors";
import {
  NewLedgerErrorsError,
  UnbalancedTransactionError,
} from "@/shared/errors";
import { MATCHING_MESSAGES, type MatchedError } from "./matching-messages";

const at = (message: string, filename: string, lineno: number) => ({
  message,
  source: { filename, lineno },
});

// Production composes the projection and the refusal (ledger-journal-service,
// api/entries); these tests pin that composition's wording and refusal kinds.
const refuseViaProjection = async (
  after: readonly BeancountErrorPublic[],
  before: () => Promise<readonly BeancountErrorPublic[]>,
  action: Parameters<typeof refuseProjectedErrors>[1],
): Promise<void> =>
  refuseProjectedErrors(await projectNewLedgerErrors(after, before), action);

describe("newLedgerErrors", () => {
  it("returns only the errors the projection adds", () => {
    const before = [at("Balance failed for Assets:Cash", "main.bean", 4)];
    const after = [
      at("Balance failed for Assets:Cash", "main.bean", 4),
      at("Duplicate open directive for Assets:Cash", "main.bean", 12),
    ];
    expect(newLedgerErrors(before, after)).toEqual([
      at("Duplicate open directive for Assets:Cash", "main.bean", 12),
    ]);
  });

  it("treats the same message at another position as new", () => {
    const before = [
      at("Duplicate open directive for Assets:Cash", "main.bean", 3),
    ];
    const after = [
      at("Duplicate open directive for Assets:Cash", "main.bean", 3),
      at("Duplicate open directive for Assets:Cash", "main.bean", 9),
    ];
    expect(newLedgerErrors(before, after)).toEqual([after[1]]);
  });

  // w21/367: interpolation and lot-match errors end with the entry's date and
  // narration, so editing either made the existing error read as a new one.
  describe("an error that quotes the entry's date and narration", () => {
    const interpolation = (date: string, narration: string) =>
      `interpolation failed: cannot infer currency for posting to account Expenses:QaInterp (${date}, "${narration}")`;
    const lot = (date: string, narration: string) =>
      `Ambiguous lot match for 10 AAPL {} (${date}, "${narration}")`;

    it("is not new after a narration-only edit", () => {
      const before = [
        at(interpolation("2026-08-30", "Groceries"), "main.bean", 3),
      ];
      const after = [
        at(interpolation("2026-08-30", "Groceries edited"), "main.bean", 3),
      ];
      expect(newLedgerErrors(before, after)).toEqual([]);
    });

    it("is not new after a date-only edit, nor for a lot match", () => {
      expect(
        newLedgerErrors(
          [at(interpolation("2026-08-30", "Groceries"), "main.bean", 3)],
          [at(interpolation("2026-09-02", "Groceries"), "main.bean", 3)],
        ),
      ).toEqual([]);
      expect(
        newLedgerErrors(
          [at(lot("2026-03-01", "Sell"), "main.bean", 8)],
          [at(lot("2026-03-04", 'Sell "all"'), "main.bean", 8)],
        ),
      ).toEqual([]);
    });

    it("still counts a second broken entry, a different message and another file as new", () => {
      const old = at(interpolation("2026-08-30", "Groceries"), "main.bean", 3);
      const second = at(interpolation("2026-09-01", "Rent"), "main.bean", 9);
      expect(newLedgerErrors([old], [old, second])).toEqual([second]);
      const other = at(
        'interpolation failed: cannot infer currency for posting to account Expenses:Other (2026-08-30, "Groceries")',
        "main.bean",
        3,
      );
      expect(newLedgerErrors([old], [other])).toEqual([other]);
      const elsewhere = at(old.message, "other.bean", 3);
      expect(newLedgerErrors([old], [elsewhere])).toEqual([elsewhere]);
    });
  });

  it("matches errors without a source by message", () => {
    expect(
      newLedgerErrors(
        [{ message: "Plugin failed" }],
        [{ message: "Plugin failed" }],
      ),
    ).toEqual([]);
    expect(newLedgerErrors([], [{ message: "Plugin failed" }])).toEqual([
      { message: "Plugin failed" },
    ]);
  });

  it("finds nothing new for a clean write", () => {
    expect(newLedgerErrors([], [])).toEqual([]);
  });
});

// w21/681: an assertion with a `~` tolerance that already fails changed its
// "got" figure with any add above it, so the same error read as a new one.
describe("an explicit-tolerance balance failure", () => {
  const exceeds = (got: string, difference: string): BeancountErrorPublic => ({
    message: `Balance exceeds explicit tolerance for Assets:Tol: expected 100 USD ~ 0.01, got ${got} USD (difference: ${difference})`,
    severity: "error",
    source: { filename: "main.bean", lineno: 9 },
  });

  it("is not new when only the reached figure changed", () => {
    expect(
      newLedgerErrors([exceeds("0", "100")], [exceeds("-5.00", "105.00")]),
    ).toEqual([]);
  });

  it("still counts a failure on another account or expected amount as new", () => {
    const other = {
      ...exceeds("0", "100"),
      message: exceeds("0", "100").message.replace(
        "Assets:Tol",
        "Assets:Other",
      ),
    };
    expect(newLedgerErrors([exceeds("0", "100")], [other])).toEqual([other]);
    const amount = {
      ...exceeds("0", "100"),
      message: exceeds("0", "100").message.replace(
        "expected 100",
        "expected 200",
      ),
    };
    expect(newLedgerErrors([exceeds("0", "100")], [amount])).toEqual([amount]);
  });

  it("counts an assertion that was passing and now fails", () => {
    expect(newLedgerErrors([], [exceeds("90", "10")])).toHaveLength(1);
  });
});

// w31-routine/115: a lot-booking error quotes the lots the account holds, so a buy
// dated before the reduction changed it and the error the ledger already had
// read as a new one. The engine's own wording, entry tag included.
describe("a lot-booking error already in the ledger", () => {
  const short = (
    available: string,
    requested = "10",
    account = "Assets:Broker",
    tag = '(2026-03-01, "Sell")',
  ): BeancountErrorPublic =>
    at(
      `Not enough units in ${account}: requested ${requested}, available ${available}; not enough to reduce ${tag}`,
      "main.bean",
      20,
    );
  const ambiguous = (
    lots: number,
    account = "Assets:Strict",
  ): BeancountErrorPublic =>
    at(
      `Ambiguous lot match for HOOL: ${lots} lots match in ${account} (2026-03-01, "Sell")`,
      "main.bean",
      24,
    );
  const insufficient = (available: string, requested = "10") =>
    at(
      `Insufficient units of HOOL: requested ${requested}, available ${available}`,
      "main.bean",
      20,
    );
  const inventory = (lots: number) =>
    at(`Ambiguous match: ${lots} lots match for HOOL`, "main.bean", 24);

  it("is not new when only the available figure changed", () => {
    expect(
      newLedgerErrors(
        [short("5")],
        [{ ...short("7"), source: { filename: "main.bean", lineno: 24 } }],
      ),
    ).toEqual([]);
    expect(newLedgerErrors([insufficient("5")], [insufficient("7")])).toEqual(
      [],
    );
  });

  it("is not new when only the number of matching lots changed", () => {
    expect(newLedgerErrors([ambiguous(2)], [ambiguous(3)])).toEqual([]);
    expect(newLedgerErrors([inventory(2)], [inventory(3)])).toEqual([]);
  });

  it("counts a changed requested amount as new", () => {
    const more = short("7", "12");
    expect(newLedgerErrors([short("5")], [more])).toEqual([more]);
    const larger = insufficient("7", "12");
    expect(newLedgerErrors([insufficient("5")], [larger])).toEqual([larger]);
  });

  it("counts a second failing reduction as new", () => {
    const second = short("7", "10", "Assets:Broker", '(2026-03-02, "Sell 2")');
    expect(newLedgerErrors([short("5")], [short("7"), second])).toEqual([
      second,
    ]);
    const copy = ambiguous(3);
    expect(newLedgerErrors([ambiguous(2)], [ambiguous(3), copy])).toEqual([
      copy,
    ]);
  });

  it("counts a reduction on another account, or one that newly fails, as new", () => {
    const other = short("5", "10", "Assets:Other");
    expect(newLedgerErrors([short("5")], [other])).toEqual([other]);
    const elsewhere = ambiguous(2, "Assets:Other");
    expect(newLedgerErrors([ambiguous(2)], [elsewhere])).toEqual([elsewhere]);
    expect(newLedgerErrors([], [short("7")])).toHaveLength(1);
  });
});

// w31-routine/203: stock's words for a posting at cost that reduces a position held
// without a cost quote the account's balance or the lots it matched, which a
// buy dated before it changes (`uncosted-reductions.ts`).
describe("a refused reduction of a position held without a cost", () => {
  const unmatched = (posting: string, balance: string) =>
    at(
      `No position matches "${posting}" against balance (${balance})`,
      "main.bean",
      13,
    );
  const short = (posting: string, lots: string) =>
    at(`Not enough lots to reduce "${posting}": ${lots}`, "main.bean", 13);
  const ambiguous = (posting: string, lots: string) =>
    at(`Ambiguous matches for "${posting}": ${lots}`, "main.bean", 13);

  it("is not new when only the balance or the lots changed", () => {
    expect(
      newLedgerErrors(
        [unmatched("1 QAV {10 USD}", "-2 QAV, 6 QAV {30 USD, 2026-11-02}")],
        [
          unmatched(
            "1 QAV {10 USD}",
            "-2 QAV, 6 QAV {30 USD, 2026-11-02}, 1 QAV {40 USD, 2026-11-03}",
          ),
        ],
      ),
    ).toEqual([]);
    expect(
      newLedgerErrors(
        [short("1 QAV {30 USD}", "6 QAV {30 USD, 2026-11-02}")],
        [short("1 QAV {30 USD}", "7 QAV {30 USD, 2026-11-02}")],
      ),
    ).toEqual([]);
    expect(
      newLedgerErrors(
        [ambiguous("1 QAV {}", "6 QAV {30 USD, 2026-11-02}")],
        [
          ambiguous(
            "1 QAV {}",
            "6 QAV {30 USD, 2026-11-02}, 1 QAV {40 USD, 2026-11-02}",
          ),
        ],
      ),
    ).toEqual([]);
  });

  it("counts another posting, or a second refusal, as new", () => {
    const other = unmatched("2 QAV {10 USD}", "-2 QAV");
    expect(
      newLedgerErrors([unmatched("1 QAV {10 USD}", "-2 QAV")], [other]),
    ).toEqual([other]);
    const second = unmatched("1 QAV {10 USD}", "-3 QAV");
    expect(
      newLedgerErrors(
        [unmatched("1 QAV {10 USD}", "-2 QAV")],
        [unmatched("1 QAV {10 USD}", "-2 QAV"), second],
      ),
    ).toEqual([second]);
  });
});

// w31-routine/194: the pad plugin's error quotes the padded account's inventory,
// which any entry above the balance changes (`pad-at-cost.ts`).
describe("a pad-at-cost error already in the ledger", () => {
  const padded = (inventory: string, filename = "main.bean") =>
    at(
      `Attempt to pad an entry with cost for balance: ${inventory}`,
      filename,
      13,
    );

  it("is not new when only the inventory changed", () => {
    expect(
      newLedgerErrors(
        [padded("(5 QAV {10 USD, 2026-02-01})")],
        [
          {
            ...padded("(5 QAV {10 USD, 2026-02-01}, 7.50 USD)"),
            source: { filename: "main.bean", lineno: 15 },
          },
        ],
      ),
    ).toEqual([]);
  });

  it("counts a lot more, or one in another file, as new", () => {
    const two = "(5 QAV {10 USD, 2026-02-01}, 5 QAV {20 USD, 2026-02-02})";
    expect(
      newLedgerErrors(
        [padded("(5 QAV {10 USD, 2026-02-01})")],
        [padded(two), padded(two)],
      ),
    ).toHaveLength(1);
    const other = padded("(5 QAV {10 USD, 2026-02-01})", "2026.bean");
    expect(
      newLedgerErrors([padded("(5 QAV {10 USD, 2026-02-01})")], [other]),
    ).toEqual([other]);
  });
});

// w31-routine/127: `check_commodity` names the first account that uses a currency,
// and `onecommodity` lists an account's currencies in the order first used,
// on its last entry. A write that changes either relabels the error the
// ledger already had (the plugins' own wording, `check-commodity.ts`,
// `one-commodity.ts`).
describe("a commodity-plugin error already in the ledger", () => {
  const missing = (currency: string, context: string) => ({
    message: `Missing Commodity directive for '${currency}' in '${context}'`,
  });
  const mixed = (
    currencies: string,
    filename = "main.bean",
    account = "Expenses:Travel",
    label = "currency",
  ) =>
    at(
      `More than one ${label} in account '${account}': ${currencies}`,
      filename,
      17,
    );

  it("is not new when another account is the first to use the currency", () => {
    expect(
      newLedgerErrors(
        [missing("USD", "Assets:US:BofA:Checking")],
        [missing("USD", "Assets:US:Ally:Savings")],
      ),
    ).toEqual([]);
    expect(
      newLedgerErrors(
        [missing("BND", "Price Directive Context")],
        [missing("BND", "Assets:Broker")],
      ),
    ).toEqual([]);
  });

  it("counts a second undeclared currency, or a second copy, as new", () => {
    const gbp = missing("GBP", "Assets:UK:Cash");
    expect(
      newLedgerErrors(
        [missing("USD", "Assets:Bank")],
        [missing("USD", "Assets:Bank"), gbp],
      ),
    ).toEqual([gbp]);
    const copy = missing("USD", "Assets:Ally");
    expect(
      newLedgerErrors(
        [missing("USD", "Assets:Bank")],
        [missing("USD", "Assets:Bank"), copy],
      ),
    ).toEqual([copy]);
  });

  it("is not new when its currencies reorder or it moves to another file", () => {
    expect(newLedgerErrors([mixed("USD,EUR")], [mixed("EUR,USD")])).toEqual([]);
    expect(
      newLedgerErrors([mixed("USD,EUR")], [mixed("USD,EUR", "2027.bean")]),
    ).toEqual([]);
    expect(
      newLedgerErrors(
        [mixed("USD,EUR", "main.bean", "Assets:Broker", "cost currency")],
        [mixed("EUR,USD", "2027.bean", "Assets:Broker", "cost currency")],
      ),
    ).toEqual([]);
  });

  it("counts a third currency, another account or the cost wording as new", () => {
    const third = mixed("USD,EUR,GBP");
    expect(newLedgerErrors([mixed("USD,EUR")], [third])).toEqual([third]);
    const other = mixed("USD,EUR", "main.bean", "Expenses:Food");
    expect(newLedgerErrors([mixed("USD,EUR")], [other])).toEqual([other]);
    const cost = mixed(
      "USD,EUR",
      "main.bean",
      "Expenses:Travel",
      "cost currency",
    );
    expect(newLedgerErrors([mixed("USD,EUR")], [cost])).toEqual([cost]);
  });
});

// w31-routine/128: `coherent_cost` places its error on the first transaction by date
// that holds the currency without a cost (`coherent-cost.ts`),
// `unique_prices` on the day's first price by line whatever its file
// (`unique-prices.ts`), and `noduplicates` on the later copy by date and line
// (`noduplicates.ts`). A write in one file moves each into another.
describe("a plugin error a write moves to another file", () => {
  const mixedCost = (currency: string, filename: string, lineno: number) =>
    at(
      `Currency '${currency}' is used both with and without cost`,
      filename,
      lineno,
    );
  const disagreeing = (filename: string, lineno: number) =>
    at("Disagreeing price entries", filename, lineno);
  const duplicate = (filename: string, lineno: number) =>
    at(
      "Duplicate entry: Balance: 2026-02-01 balance Assets:Cash 10 USD",
      filename,
      lineno,
    );

  it("is not new when an earlier or remaining uncosted holding sits in another file", () => {
    expect(
      newLedgerErrors(
        [mixedCost("VTI", "main.bean", 98)],
        [mixedCost("VTI", "qa-other.bean", 3)],
      ),
    ).toEqual([]);
  });

  it("is not new when the day's prices reorder across files", () => {
    expect(
      newLedgerErrors(
        [disagreeing("qa-other.bean", 7)],
        [disagreeing("main.bean", 10)],
      ),
    ).toEqual([]);
  });

  it("is not new when the later duplicate is the copy in another file", () => {
    expect(
      newLedgerErrors(
        [duplicate("main.bean", 10)],
        [duplicate("other.bean", 11)],
      ),
    ).toEqual([]);
  });

  // w31-routine/193: a day's balances sort by line alone, so a line written above
  // one moves the conflict onto the other one's file.
  it("is not new when the later of a day's two balance figures is in another file", () => {
    const figure = (filename: string, lineno: number) =>
      at(
        "Duplicate balance assertion with different amounts",
        filename,
        lineno,
      );
    expect(
      newLedgerErrors([figure("inc.bean", 2)], [figure("main.bean", 3)]),
    ).toEqual([]);
    const second = figure("main.bean", 9);
    expect(
      newLedgerErrors(
        [figure("inc.bean", 2)],
        [figure("main.bean", 3), second],
      ),
    ).toEqual([second]);
  });

  it("counts a second currency held both ways as new", () => {
    const bnd = mixedCost("BND", "main.bean", 120);
    expect(
      newLedgerErrors(
        [mixedCost("VTI", "main.bean", 98)],
        [mixedCost("VTI", "qa-other.bean", 3), bnd],
      ),
    ).toEqual([bnd]);
  });

  it("counts a second disagreeing day, or a third duplicate, as new", () => {
    const second = disagreeing("qa-other.bean", 9);
    expect(
      newLedgerErrors(
        [disagreeing("qa-other.bean", 7)],
        [disagreeing("main.bean", 10), second],
      ),
    ).toEqual([second]);
    const third = duplicate("main.bean", 12);
    expect(
      newLedgerErrors(
        [duplicate("main.bean", 10)],
        [duplicate("other.bean", 11), third],
      ),
    ).toEqual([third]);
  });
});

// w31-routine/208: the rule's other copy, backend-v2's `diffBeanCheckErrors`, runs the
// same table; a row added here belongs there too. It missed the pad, lot and
// duplicate-balance rules this copy gained, and refused valid writes.
describe("newLedgerErrors on the matching table shared with backend-v2", () => {
  const located = ({ message, file, line }: MatchedError) =>
    file === undefined ? { message } : at(message, file, line ?? 1);

  it.each(MATCHING_MESSAGES)("$rule", ({ before, after, matches }) => {
    const introduced = newLedgerErrors([located(before)], [located(after)]);
    expect(introduced).toEqual(matches ? [] : [located(after)]);
  });
});

// w23-routine/546: the message quotes the average, which every earlier
// purchase moves, so a right purchase was refused for a sale already reported.
describe("newLedgerErrors over a sale check_average_cost reports", () => {
  const sale = (cost: string, average: string, line: number) =>
    at(
      `Cost basis on reducing posting is too far from the average cost (${cost} vs. ${average})`,
      "main.bean",
      line,
    );
  const known = [sale("20", "10", 11)];
  const moved = sale("20", "11", 15);

  it("knows the sale when a purchase moves the average", () => {
    expect(newLedgerErrors(known, [moved])).toEqual([]);
  });

  it.each(["20", "25"])("counts a second sale at a wrong cost, %s", (cost) => {
    const second = sale(cost, "11", 20);
    expect(newLedgerErrors(known, [moved, second])).toEqual([second]);
  });
});

// w23-routine/547: the engine gives one reason a transaction is refused for, and
// it follows the lots before the entry, so each purchase a sale lacked was
// refused for the error the sale already had.
describe("newLedgerErrors over a transaction refused for another reason", () => {
  const NO_LOTS =
    "interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns)";
  const short = (requested: number) =>
    `Not enough units in Assets:Broker: requested ${requested}, available 3; not enough to reduce`;
  const NO_LOT = "No matching lot for ACME in Assets:Broker";
  const AMBIGUOUS =
    "Ambiguous lot match for ACME: 2 lots match in Assets:Broker";
  const refused = (
    reason: string,
    line: number,
    narration = "sell",
    file = "main.bean",
  ) => at(`${reason} (2024-05-01, "${narration}")`, file, line);

  it("knows the sale at each reason, whichever way it changes", () => {
    const reasons = [NO_LOTS, short(5), AMBIGUOUS, NO_LOT];
    for (const before of reasons) {
      for (const after of reasons) {
        expect(
          newLedgerErrors([refused(before, 7)], [refused(after, 12)]),
        ).toEqual([]);
      }
    }
  });

  it("excuses one error of the entry for each it had", () => {
    const before = [refused(short(5), 7)];
    const second = refused(AMBIGUOUS, 20);
    expect(newLedgerErrors(before, [refused(short(5), 7), second])).toEqual([
      second,
    ]);
    expect(newLedgerErrors(before, [second, refused(short(5), 7)])).toEqual([
      second,
    ]);
    const third = refused(NO_LOT, 28);
    expect(
      newLedgerErrors(before, [refused(NO_LOTS, 7), second, third]),
    ).toEqual([second, third]);
  });

  it("tells two entries of a day apart by what each requests", () => {
    expect(
      newLedgerErrors(
        [refused(short(7), 7), refused(NO_LOTS, 12)],
        [refused(short(5), 16), refused(short(7), 11)],
      ),
    ).toEqual([]);
  });

  it("names the sale a purchase breaks, not the one refused before", () => {
    const broken = refused(NO_LOT, 20, "sell later");
    expect(
      newLedgerErrors([refused(NO_LOT, 7)], [refused(short(5), 12), broken]),
    ).toEqual([broken]);
  });

  it("counts another amount or account of the same reason as new", () => {
    const larger = refused(short(6), 7);
    expect(newLedgerErrors([refused(short(5), 7)], [larger])).toEqual([larger]);
    const other = refused(NO_LOT.replace("Broker", "Other"), 7);
    expect(newLedgerErrors([refused(NO_LOT, 7)], [other])).toEqual([other]);
  });

  it("knows the sale in the file the write moves it to", () => {
    const moved = [{ file: "main.bean", start: 6, end: 10, to: "2024.bean" }];
    const before = [refused(NO_LOTS, 7)];
    const after = [refused(short(5), 2, "sell", "2024.bean")];
    expect(newLedgerErrors(before, after, moved)).toEqual([]);
    expect(newLedgerErrors(before, after)).toEqual(after);
  });

  it("does not let a warning take the place of an error", () => {
    const warning = {
      ...refused(AMBIGUOUS, 12),
      severity: "warning" as const,
    };
    expect(
      newLedgerErrors(
        [refused(short(5), 7)],
        [warning, refused(AMBIGUOUS, 16)],
      ),
    ).toEqual([]);
  });
});

// w31-routine/315: an engine error the ledger cannot place among same-day twins
// gains or loses its place when a write adds or removes a twin.
describe("newLedgerErrors over an error with no file", () => {
  const SALE =
    'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QARS")';

  it("excuses one copy of its message, placed or not", () => {
    expect(
      newLedgerErrors(
        [{ message: SALE }],
        [at(SALE, "main.bean", 97), { message: SALE }],
      ),
    ).toEqual([at(SALE, "main.bean", 97)]);
    expect(
      newLedgerErrors([{ message: SALE }], [at(SALE, "main.bean", 97)]),
    ).toEqual([]);
  });

  it("is matched after the errors placed alike", () => {
    const before = [at(SALE, "a.bean", 3), { message: SALE }];
    expect(
      newLedgerErrors(before, [{ message: SALE }, at(SALE, "b.bean", 5)]),
    ).toEqual([at(SALE, "b.bean", 5)]);
    expect(
      newLedgerErrors(before, [at(SALE, "b.bean", 5), { message: SALE }]),
    ).toEqual([at(SALE, "b.bean", 5)]);
  });
});

describe("newLedgerErrors after an edit or delete", () => {
  it("does not count an existing error the write moved to another line", () => {
    // Deleting a block above it shifts the duplicate open up (w21/m1).
    const before = [
      at("Duplicate open directive for Assets:Cash", "main.bean", 90),
    ];
    const after = [
      at("Duplicate open directive for Assets:Cash", "main.bean", 87),
    ];
    expect(newLedgerErrors(before, after)).toEqual([]);
  });

  it("keeps the same message in another file apart", () => {
    const before = [
      at("Duplicate open directive for Assets:Cash", "a.bean", 3),
    ];
    const after = [at("Duplicate open directive for Assets:Cash", "b.bean", 3)];
    expect(newLedgerErrors(before, after)).toEqual(after);
  });
});

describe("newLedgerErrors after a move (w31-routine/126)", () => {
  const UNOPENED = "Account Expenses:Qa:Unopened was never opened";
  // main.bean lines 90-92 (0-based [89, 92)) move to qa-move.bean.
  const moved = [{ file: "main.bean", start: 89, end: 92, to: "qa-move.bean" }];

  it("matches an error inside the moved lines in the file they move to", () => {
    const before = [at(UNOPENED, "main.bean", 90)];
    const after = [at(UNOPENED, "qa-move.bean", 1)];
    expect(newLedgerErrors(before, after)).toEqual(after);
    expect(newLedgerErrors(before, after, moved)).toEqual([]);
    // The last moved line moves too; the one below it stays.
    expect(
      newLedgerErrors([at(UNOPENED, "main.bean", 92)], after, moved),
    ).toEqual([]);
    expect(
      newLedgerErrors([at(UNOPENED, "main.bean", 93)], after, moved),
    ).toEqual(after);
  });

  it("keeps an error outside the moved lines in its own file", () => {
    const stays = at(UNOPENED, "main.bean", 40);
    expect(newLedgerErrors([stays], [stays], moved)).toEqual([]);
    const elsewhere = at(UNOPENED, "other.bean", 90);
    expect(
      newLedgerErrors([elsewhere], [at(UNOPENED, "qa-move.bean", 1)], moved),
    ).toHaveLength(1);
  });

  it("still counts a second copy of the moved error as new", () => {
    const second = at(UNOPENED, "qa-move.bean", 5);
    expect(
      newLedgerErrors(
        [at(UNOPENED, "main.bean", 90)],
        [at(UNOPENED, "qa-move.bean", 1), second],
        moved,
      ),
    ).toEqual([second]);
  });
});

describe("projectNewLedgerErrors", () => {
  it("reports counts and the diff without refusing", async () => {
    const known = at("Balance failed for Assets:Cash", "main.bean", 4);
    const added = at(
      "Duplicate open directive for Assets:Cash",
      "main.bean",
      12,
    );
    await expect(
      projectNewLedgerErrors([known, added], async () => [known]),
    ).resolves.toEqual({ errorsBefore: 1, errorsAfter: 2, newErrors: [added] });
  });

  it("excludes warnings from the counts as from the diff", async () => {
    const warning = {
      message: "Transaction has only one posting",
      source: { filename: "main.bean", lineno: 90 },
      severity: "warning" as const,
    };
    await expect(
      projectNewLedgerErrors([warning], async () => [warning]),
    ).resolves.toEqual({ errorsBefore: 0, errorsAfter: 0, newErrors: [] });
  });
});

describe("the write gate over a fresh projection", () => {
  const balance = at(
    "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD",
    "main.bean",
    84,
  );

  it("reads today's errors even for a clean projection", async () => {
    // The counts are reported on the response whether the write is refused,
    // committed, or previewed, so the laziness had to go (w23-routine/161).
    const before = jest.fn(async () => []);
    await refuseViaProjection([], before, "delete");
    expect(before).toHaveBeenCalled();
  });

  it("refuses an introduced error, naming the write", async () => {
    await expect(
      refuseViaProjection([balance], async () => [], "delete"),
    ).rejects.toMatchObject({
      constructor: NewLedgerErrorsError,
      message:
        "this deletion would introduce 1 new bean-check error: Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD (main.bean:84)",
      metadata: {
        code: "NEW_LEDGER_ERRORS",
        details: { count: 1, action: "delete" },
      },
    });
  });

  // w21/369: a parse error repeats; naming it once says the same thing.
  it("names an error that repeats at one place once", async () => {
    const parse = (lineno: number) =>
      at("parse error: unexpected input", "2024.bean", lineno);
    await expect(
      refuseViaProjection(
        [parse(7), parse(7), parse(7), parse(9)],
        async () => [],
        "update",
      ),
    ).rejects.toMatchObject({
      message:
        "this edit would introduce 2 new bean-check errors: parse error: unexpected input (2024.bean:7); parse error: unexpected input (2024.bean:9)",
      metadata: { details: { count: 2 } },
    });
  });

  // w23-routine/087: the add path refuses imbalance as UNBALANCED; an edit whose
  // only new error is imbalance must read the same, not VALIDATION_FAILED.
  it("refuses a lone introduced imbalance as UNBALANCED with the residual", async () => {
    await expect(
      refuseViaProjection(
        [
          at(
            "Transaction does not balance: residual -0.50 USD",
            "main.bean",
            89,
          ),
        ],
        async () => [],
        "update",
      ),
    ).rejects.toMatchObject({
      constructor: UnbalancedTransactionError,
      message:
        "Transaction does not balance: residual -0.50 USD (main.bean:89)",
      metadata: { code: "UNBALANCED", details: { residual: "-0.50 USD" } },
    });
  });

  it("keeps VALIDATION_FAILED when imbalance arrives with another error", async () => {
    await expect(
      refuseViaProjection(
        [
          at(
            "Transaction does not balance: residual -0.50 USD",
            "main.bean",
            89,
          ),
          at("Balance failed for Assets:Cash", "main.bean", 90),
        ],
        async () => [],
        "update",
      ),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
  });

  it("lets a write through that leaves only errors the ledger had", async () => {
    await expect(
      refuseViaProjection([balance], async () => [balance], "update"),
    ).resolves.toBeUndefined();
  });

  it("words a structured add as before", async () => {
    await expect(
      refuseViaProjection([balance], async () => [], "add"),
    ).rejects.toThrow(/^adding these entries would introduce 1 new/);
  });
});

// w21/188: the engine's warnings are not what bean-check refuses a write for.
describe("warnings and the write gate", () => {
  const warning = {
    message: "Transaction has only one posting",
    source: { filename: "main.bean", lineno: 90 },
    severity: "warning" as const,
  };

  it("does not count a new warning as a new error", () => {
    expect(newLedgerErrors([], [warning])).toEqual([]);
  });

  it("does not refuse a write that only adds a warning", async () => {
    const before = jest.fn(async () => []);
    await expect(
      refuseViaProjection([warning], before, "add" as never),
    ).resolves.toBeUndefined();
    // Read for the reported counts, not for a refusal (w23-routine/161).
    expect(before).toHaveBeenCalled();
  });

  it("still refuses a real new error beside a warning", async () => {
    await expect(
      refuseViaProjection(
        [warning, { message: "does not balance", severity: "error" as const }],
        async () => [],
        "add" as never,
      ),
    ).rejects.toThrow();
  });
});

// w21/618: a balance assertion that already fails quotes the figure it reached;
// editing an amount above it changed that figure and read as a new error.
describe("a balance assertion that was already failing", () => {
  const failed = (
    got: string,
    expected = "40.00 USD",
    account = "Assets:Cash",
  ) =>
    at(
      `Balance failed for ${account}: expected ${expected}, got ${got}`,
      "main.bean",
      87,
    );

  it("is not new when only the reached figure changed", () => {
    expect(
      newLedgerErrors([failed("49.75 USD")], [failed("46.25 USD")]),
    ).toEqual([]);
  });

  it("is new when it asserts another account or amount", () => {
    expect(
      newLedgerErrors(
        [failed("49.75 USD")],
        [failed("46.25 USD", "40.00 USD", "Assets:Bank")],
      ),
    ).toHaveLength(1);
    expect(
      newLedgerErrors(
        [failed("49.75 USD")],
        [failed("46.25 USD", "41.00 USD")],
      ),
    ).toHaveLength(1);
  });

  it("still counts a second failing copy as introduced", () => {
    expect(
      newLedgerErrors(
        [failed("49.75 USD")],
        [failed("46.25 USD"), failed("46.25 USD")],
      ),
    ).toHaveLength(1);
  });

  // w31-routine/156: check_drained's zero balance on a close, in Beancount's words.
  it("is not new when a drained close's accumulated figure changed", () => {
    const drained = (accumulated: string, account = "Assets:Cash") =>
      at(
        `Balance failed for '${account}': expected 0 USD != accumulated ${accumulated} USD (${accumulated} too much)`,
        "main.bean",
        90,
      );
    expect(newLedgerErrors([drained("49.75")], [drained("29.75")])).toEqual([]);
    expect(
      newLedgerErrors([drained("49.75")], [drained("29.75", "Assets:Bank")]),
    ).toHaveLength(1);
  });
});

// w31-routine/116: a refusal and a preview name each new error at its line in the
// file as it stands, undoing the write's cuts, replacements and inserts.
describe("atLinesBeforeEdits", () => {
  const FAILED = "Balance failed for Assets:Cash";
  const lines = (projection: { newErrors: BeancountErrorPublic[] }) =>
    projection.newErrors.map(({ source }) => source?.lineno);
  const project = (
    newErrors: BeancountErrorPublic[],
    edits: [string, LineEdit[]][],
  ) =>
    atLinesBeforeEdits(
      { errorsBefore: 0, errorsAfter: newErrors.length, newErrors },
      new Map(edits),
    );

  it("moves an error below a longer or shorter replacement back by the difference", () => {
    // Lines 83-86 (0-based [82, 86)) replaced by five lines, then by three.
    const errors = [at(FAILED, "main.bean", 88), at(FAILED, "main.bean", 80)];
    expect(
      lines(
        project(errors, [["main.bean", [{ start: 82, end: 86, lines: 5 }]]]),
      ),
    ).toEqual([87, 80]);
    expect(
      lines(
        project(
          [at(FAILED, "main.bean", 86)],
          [["main.bean", [{ start: 82, end: 86, lines: 3 }]]],
        ),
      ),
    ).toEqual([87]);
  });

  it("keeps the written line of an error inside a replacement or an insert", () => {
    const errors = [at(FAILED, "main.bean", 83), at(FAILED, "main.bean", 87)];
    expect(
      lines(
        project(errors, [["main.bean", [{ start: 82, end: 86, lines: 5 }]]]),
      ),
    ).toEqual([83, 87]);
    expect(
      lines(
        project(
          [at(FAILED, "main.bean", 4)],
          [["main.bean", [{ start: 3, end: 3, lines: 1 }]]],
        ),
      ),
    ).toEqual([4]);
  });

  it("undoes the edits last to first, as a delete's cuts and a move's include run", () => {
    // Cut bottom-first: lines 9-12, then 3-6; then an include at index 1 of
    // what was left. Line 9 after the write was 8 before the include, the
    // line that was 16 before the cuts.
    const edits: [string, { start: number; end: number; lines: number }[]][] = [
      [
        "main.bean",
        [
          { start: 8, end: 12, lines: 0 },
          { start: 2, end: 6, lines: 0 },
          { start: 1, end: 1, lines: 1 },
        ],
      ],
    ];
    expect(
      lines(
        project(
          [
            at(FAILED, "main.bean", 1),
            at(FAILED, "main.bean", 2),
            at(FAILED, "main.bean", 3),
            at(FAILED, "main.bean", 5),
            at(FAILED, "main.bean", 9),
          ],
          edits,
        ),
      ),
    ).toEqual([1, 2, 2, 8, 16]);
  });

  it("leaves errors in other files, errors with no source, and the counts alone", () => {
    const errors = [
      at(FAILED, "books/2026.bean", 88),
      { message: "Load failed", source: null },
    ];
    expect(
      project(errors, [["main.bean", [{ start: 0, end: 0, lines: 3 }]]]),
    ).toEqual({ errorsBefore: 0, errorsAfter: 2, newErrors: errors });
  });

  it("keeps the written line of an error in an entry the write adds", () => {
    expect(
      lines(
        project(
          [at(FAILED, "main.bean", 94)],
          [["main.bean", [{ start: 92, end: 93, lines: 4, adds: "x" }]]],
        ),
      ),
    ).toEqual([94]);
  });
});

// w23-routine/431: a refused add cited its entry's error at the line the
// entry would have had, one past a blank line after the end of the file. The
// entry was never written, so the refusal names it instead.
describe("refuseProjectedErrors over the write's edits", () => {
  const INACTIVE = "Posting to inactive account Assets:Old";
  const FAILED = "Balance failed for Assets:Cash";
  const ADDED = "in the entry being added to main.bean";
  // main.bean had 92 lines and a final newline; the add wrote a blank line
  // and a three-line entry after them, 0-based [92, 96).
  const APPENDED = { start: 92, end: 93, lines: 4, adds: ADDED };
  const refusal = (
    newErrors: BeancountErrorPublic[],
    edits: [string, LineEdit[]][],
    action: "add" | "update" = "add",
  ): Error => {
    try {
      refuseProjectedErrors(
        { errorsBefore: 0, errorsAfter: newErrors.length, newErrors },
        action,
        new Map(edits),
      );
    } catch (error) {
      return error as Error;
    }
    throw new Error("the write was not refused");
  };

  // w31-routine/802: the message keeps bean-check's words.
  it("carries the hints of its errors, each once and three at most", () => {
    const hinted = (...hints: (string | null)[]) =>
      refusal(
        hints.map((hint, line) => ({
          ...at(FAILED, "main.bean", line + 1),
          hint,
        })),
        [],
      );
    expect(hinted("Use the next day", null, "Use the next day")).toMatchObject({
      metadata: { details: { count: 3, hint: "Use the next day" } },
    });
    expect(hinted("a", "b", "c", "d")).toMatchObject({
      metadata: { details: { hint: "a. b. c" } },
    });
    expect(
      (hinted(null) as NewLedgerErrorsError).metadata!.details,
    ).not.toHaveProperty("hint");
  });

  it("names an error in an entry the write adds by that entry", () => {
    const refused = refusal(
      [at(INACTIVE, "main.bean", 94)],
      [["main.bean", [APPENDED]]],
    );
    expect(refused).toBeInstanceOf(NewLedgerErrorsError);
    expect(refused.message).toBe(
      `adding these entries would introduce 1 new bean-check error: ${INACTIVE} (${ADDED})`,
    );
  });

  it("names an error the file has a line for at that line", () => {
    // Above the entry, in another file, and below an include line put in at
    // the top, which moved it one lower in the checked text.
    const refused = refusal(
      [
        at(FAILED, "main.bean", 40),
        at(FAILED, "2026.bean", 94),
        at(INACTIVE, "main.bean", 95),
      ],
      [["main.bean", [{ start: 1, end: 1, lines: 1 }, APPENDED]]],
    );
    expect(refused.message).toBe(
      `adding these entries would introduce 3 new bean-check errors: ${FAILED} (main.bean:39); ${FAILED} (2026.bean:94); ${INACTIVE} (${ADDED})`,
    );
  });

  it("keeps the written line of an error in a rewritten entry", () => {
    // Lines 83-86 (0-based [82, 86)) rewritten as five: an editor maps the
    // written line onto its own (mobile's tidyRefusalDetail).
    const refused = refusal(
      [at(INACTIVE, "main.bean", 87), at(FAILED, "main.bean", 90)],
      [["main.bean", [{ start: 82, end: 86, lines: 5 }]]],
      "update",
    );
    expect(refused.message).toBe(
      `this edit would introduce 2 new bean-check errors: ${INACTIVE} (main.bean:87); ${FAILED} (main.bean:89)`,
    );
  });

  it("names an added entry's lone imbalance by the entry, as UNBALANCED", () => {
    const refused = refusal(
      [at("Transaction does not balance: residual -0.50 USD", "main.bean", 94)],
      [["main.bean", [APPENDED]]],
    );
    expect(refused).toMatchObject({
      constructor: UnbalancedTransactionError,
      message: `Transaction does not balance: residual -0.50 USD (${ADDED})`,
      metadata: { code: "UNBALANCED", details: { residual: "-0.50 USD" } },
    });
  });
});
