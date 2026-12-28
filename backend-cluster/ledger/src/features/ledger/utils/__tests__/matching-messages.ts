/**
 * Which errors the write gate's "is this error new?" rule matches (w31-routine/208).
 *
 * The rule has two copies, because packages share no code: the ledger
 * service's `newLedgerErrors` (`backend-cluster/ledger/src/features/ledger/
 * utils/new-ledger-errors.ts`) and backend-v2's `diffBeanCheckErrors`
 * (`backend-cluster/backend-v2/src/features/ledger/utils/bean-check-errors.ts`).
 * This file sits beside each copy's tests with the same text, and each package
 * runs every row through its own copy. When a rule changes in one copy, change
 * the other and add its rows to both files. Do not import one from the other.
 *
 * A row pairs an error the ledger already had (`before`) with one a write's
 * projection has (`after`). `matches` says the rule reads them as the same
 * error, so the write did not introduce it. Lines differ on purpose: an edit
 * above an error moves it without making it new (w23-routine/034).
 */
export interface MatchedError {
  readonly message: string;
  /** The file the error sits in; absent when the engine names none. */
  readonly file?: string;
  readonly line?: number;
}

export interface MatchingCase {
  readonly rule: string;
  readonly before: MatchedError;
  readonly after: MatchedError;
  readonly matches: boolean;
}

const at = (message: string, file: string, line: number): MatchedError => ({
  message,
  file,
  line,
});

export const MATCHING_MESSAGES: readonly MatchingCase[] = [
  {
    rule: "the same error on another line (w23-routine/034)",
    before: at("Document file not found: a.pdf", "main.bean", 93),
    after: at("Document file not found: a.pdf", "main.bean", 97),
    matches: true,
  },
  {
    rule: "the same error in another file",
    before: at(
      "Invalid reference to unknown account 'Expenses:Nowhere'",
      "main.bean",
      3,
    ),
    after: at(
      "Invalid reference to unknown account 'Expenses:Nowhere'",
      "txns/2026.bean",
      3,
    ),
    matches: false,
  },
  {
    rule: "an error with no file, by its message",
    before: { message: "Plugin failed" },
    after: { message: "Plugin failed" },
    matches: true,
  },
  {
    rule: "an entry's date and narration (w21/367)",
    before: at(
      'interpolation failed: cannot infer currency for posting to account Expenses:QaInterp (2026-08-30, "Groceries")',
      "main.bean",
      3,
    ),
    after: at(
      'interpolation failed: cannot infer currency for posting to account Expenses:QaInterp (2026-09-02, "Groceries edited")',
      "main.bean",
      3,
    ),
    matches: true,
  },
  {
    rule: "an entry tag does not hide another account (w21/367)",
    before: at(
      'interpolation failed: cannot infer currency for posting to account Expenses:QaInterp (2026-08-30, "Groceries")',
      "main.bean",
      3,
    ),
    after: at(
      'interpolation failed: cannot infer currency for posting to account Expenses:Other (2026-08-30, "Groceries")',
      "main.bean",
      3,
    ),
    matches: false,
  },
  {
    rule: "a failed balance's reached figure and residual (w21/618, w31-routine/422)",
    before: at(
      "Balance failed for Assets:Cash: expected 40.00 USD, got 49.75 USD (9.75 too much)",
      "main.bean",
      89,
    ),
    after: at(
      "Balance failed for Assets:Cash: expected 40.00 USD, got 44.75 USD (4.75 too much)",
      "main.bean",
      93,
    ),
    matches: true,
  },
  {
    rule: "a failed balance's expected amount (w21/618)",
    before: at(
      "Balance failed for Assets:Cash: expected 40.00 USD, got 49.75 USD (9.75 too much)",
      "main.bean",
      89,
    ),
    after: at(
      "Balance failed for Assets:Cash: expected 41.00 USD, got 44.75 USD (3.75 too much)",
      "main.bean",
      89,
    ),
    matches: false,
  },
  {
    rule: "an explicit tolerance's reached figure and residual (w21/681, w31-routine/422)",
    before: at(
      "Balance exceeds explicit tolerance for Assets:Tol: expected 100 USD ~ 0.01, got 0 USD (100 too little)",
      "main.bean",
      9,
    ),
    after: at(
      "Balance exceeds explicit tolerance for Assets:Tol: expected 100 USD ~ 0.01, got -5.00 USD (105.00 too little)",
      "main.bean",
      9,
    ),
    matches: true,
  },
  {
    rule: "a drained close's accumulated figure (w31-routine/156)",
    before: at(
      "Balance failed for 'Assets:Cash': expected 0 USD != accumulated 49.75 USD (49.75 too much)",
      "main.bean",
      90,
    ),
    after: at(
      "Balance failed for 'Assets:Cash': expected 0 USD != accumulated 29.75 USD (29.75 too much)",
      "main.bean",
      90,
    ),
    matches: true,
  },
  {
    rule: "a drained close on another account (w31-routine/156)",
    before: at(
      "Balance failed for 'Assets:Cash': expected 0 USD != accumulated 49.75 USD (49.75 too much)",
      "main.bean",
      90,
    ),
    after: at(
      "Balance failed for 'Assets:Bank': expected 0 USD != accumulated 29.75 USD (29.75 too much)",
      "main.bean",
      90,
    ),
    matches: false,
  },
  {
    rule: "a short reduction's available units (w31-routine/115)",
    before: at(
      'Not enough units in Assets:Broker: requested 10, available 5; not enough to reduce (2026-03-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'Not enough units in Assets:Broker: requested 10, available 7; not enough to reduce (2026-03-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "a short reduction's requested units (w31-routine/115)",
    before: at(
      'Not enough units in Assets:Broker: requested 10, available 5; not enough to reduce (2026-03-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'Not enough units in Assets:Broker: requested 12, available 7; not enough to reduce (2026-03-01, "Sell")',
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "an inventory's available units (w31-routine/115)",
    before: at(
      "Insufficient units of HOOL: requested 10, available 5",
      "main.bean",
      20,
    ),
    after: at(
      "Insufficient units of HOOL: requested 10, available 7",
      "main.bean",
      20,
    ),
    matches: true,
  },
  {
    rule: "how many lots an ambiguous match found (w31-routine/115)",
    before: at(
      'Ambiguous lot match for HOOL: 2 lots match in Assets:Strict (2026-03-01, "Sell")',
      "main.bean",
      24,
    ),
    after: at(
      'Ambiguous lot match for HOOL: 3 lots match in Assets:Strict (2026-03-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "an ambiguous match on another account (w31-routine/115)",
    before: at(
      'Ambiguous lot match for HOOL: 2 lots match in Assets:Strict (2026-03-01, "Sell")',
      "main.bean",
      24,
    ),
    after: at(
      'Ambiguous lot match for HOOL: 2 lots match in Assets:Other (2026-03-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: false,
  },
  {
    rule: "how many lots an inventory match found (w31-routine/115)",
    before: at("Ambiguous match: 2 lots match for HOOL", "main.bean", 24),
    after: at("Ambiguous match: 3 lots match for HOOL", "main.bean", 24),
    matches: true,
  },
  {
    rule: "the average cost a sale is compared with (w23-routine/546)",
    before: at(
      "Cost basis on reducing posting is too far from the average cost (20 vs. 10)",
      "main.bean",
      20,
    ),
    after: at(
      "Cost basis on reducing posting is too far from the average cost (20 vs. 11)",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "a sale at another cost than the average (w23-routine/546)",
    before: at(
      "Cost basis on reducing posting is too far from the average cost (20 vs. 10)",
      "main.bean",
      20,
    ),
    after: at(
      "Cost basis on reducing posting is too far from the average cost (21 vs. 11)",
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "a long or a negative average cost (w23-routine/546)",
    before: at(
      "Cost basis on reducing posting is too far from the average cost (-20.123456789 vs. -10)",
      "main.bean",
      20,
    ),
    after: at(
      "Cost basis on reducing posting is too far from the average cost (-20.123456789 vs. 10.66857142857142857142857143)",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "what an AVERAGE pool costs per unit (w23-routine/546)",
    before: at(
      'Assets:Broker: AVERAGE pool of ACME costs 10 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'Assets:Broker: AVERAGE pool of ACME costs 11 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "a sale at another cost than its AVERAGE pool (w23-routine/546)",
    before: at(
      'Assets:Broker: AVERAGE pool of ACME costs 10 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'Assets:Broker: AVERAGE pool of ACME costs 11 USD per unit, not the 21 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "what units of an AVERAGE pool cost in all (w23-routine/546)",
    before: at(
      "Assets:Broker: AVERAGE pool of ACME: the reduced units cost 30.00 USD at the pool's average, not the total 2000.50 USD the cost spec states; write the pool's cost or leave the spec empty (2026-05-01, \"Sell\")",
      "main.bean",
      20,
    ),
    after: at(
      "Assets:Broker: AVERAGE pool of ACME: the reduced units cost 33.65 USD at the pool's average, not the total 2000.50 USD the cost spec states; write the pool's cost or leave the spec empty (2026-05-01, \"Sell\")",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "what a {*} merge costs per unit (w23-routine/546)",
    before: at(
      'Assets:Broker: {*} merge of ACME: the merged pool costs 10 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'Assets:Broker: {*} merge of ACME: the merged pool costs 11 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "a {*} merge at another cost (w23-routine/546)",
    before: at(
      'Assets:Broker: {*} merge of ACME: the merged pool costs 10 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'Assets:Broker: {*} merge of ACME: the merged pool costs 11 USD per unit, not the 21 USD the cost spec states (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "what units of a {*} merge cost in all (w23-routine/546)",
    before: at(
      'Assets:Broker: {*} merge of ACME: the reduced units cost 50 USD at the merged pool\'s price, not the total 100 USD the cost spec states (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'Assets:Broker: {*} merge of ACME: the reduced units cost 55 USD at the merged pool\'s price, not the total 100 USD the cost spec states (2026-05-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "the proceeds a sale's lots leave (w23-routine/546)",
    before: at(
      "Invalid price vs. proceeds/gains: (75 USD) vs. (40 USD); difference: (35 USD)",
      "main.bean",
      20,
    ),
    after: at(
      "Invalid price vs. proceeds/gains: (75 USD) vs. (46 USD); difference: (29 USD)",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "the proceeds of a sale at another price (w23-routine/546)",
    before: at(
      "Invalid price vs. proceeds/gains: (75 USD) vs. (40 USD); difference: (35 USD)",
      "main.bean",
      20,
    ),
    after: at(
      "Invalid price vs. proceeds/gains: (80 USD) vs. (46 USD); difference: (34 USD)",
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "a cost that follows the lot sold (w23-routine/546)",
    before: at(
      'interpolation failed: inferred cost for USD posting is negative (-12 per unit); a lot cannot be acquired at a negative cost (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'interpolation failed: inferred cost for USD posting is negative (-10.8 per unit); a lot cannot be acquired at a negative cost (2026-05-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "a price that follows the lot sold (w23-routine/546)",
    before: at(
      'interpolation failed: the price of the Income:Gains posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'interpolation failed: the price of the Income:Gains posting would have to be -10.8 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "a price that follows the lot sold, on another account (w23-routine/546)",
    before: at(
      'interpolation failed: the price of the Income:Gains posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    after: at(
      'interpolation failed: the price of the Income:Other posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "how many expired contracts remain open (w23-routine/546)",
    before: at(
      "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Options",
      "main.bean",
      20,
    ),
    after: at(
      "AAPL260619P00150000 expired 2026-06-19 but -5 contract(s) remain open in Assets:Options",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "expired contracts in another account (w23-routine/546)",
    before: at(
      "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Options",
      "main.bean",
      20,
    ),
    after: at(
      "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Other",
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "the basis an assigned option's premium gives (w23-routine/546)",
    before: at(
      "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14700.00 USD (strike 150 × 100 − premium 300.00)",
      "main.bean",
      20,
    ),
    after: at(
      "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14690.00 USD (strike 150 × 100 − premium 310.00)",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "an assignment at another basis (w23-routine/546)",
    before: at(
      "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14700.00 USD (strike 150 × 100 − premium 300.00)",
      "main.bean",
      20,
    ),
    after: at(
      "AAPL260619P00150000 assignment: AAPL basis 14900.00 USD, expected 14690.00 USD (strike 150 × 100 − premium 310.00)",
      "main.bean",
      20,
    ),
    matches: false,
  },
  {
    rule: "the basis an assigned purchase lacks (w23-routine/546)",
    before: at(
      "AAPL260619P00150000 assignment: AAPL purchase has no cost; expected basis 14700.00 USD",
      "main.bean",
      20,
    ),
    after: at(
      "AAPL260619P00150000 assignment: AAPL purchase has no cost; expected basis 14690.00 USD",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "the cost an assigned option closes at (w23-routine/546)",
    before: at(
      "AAPL260619P00150000 assignment: option leg priced at 0.00 USD, not its cost 300.00 USD; close it at cost and fold the premium into the AAPL leg",
      "main.bean",
      20,
    ),
    after: at(
      "AAPL260619P00150000 assignment: option leg priced at 0.00 USD, not its cost 310.00 USD; close it at cost and fold the premium into the AAPL leg",
      "main.bean",
      24,
    ),
    matches: true,
  },
  {
    rule: "the account an undeclared currency names (w31-routine/127)",
    before: {
      message:
        "Missing Commodity directive for 'USD' in 'Assets:US:BofA:Checking'",
    },
    after: {
      message:
        "Missing Commodity directive for 'USD' in 'Assets:US:Ally:Savings'",
    },
    matches: true,
  },
  {
    rule: "another undeclared currency (w31-routine/127)",
    before: {
      message: "Missing Commodity directive for 'USD' in 'Assets:Bank'",
    },
    after: {
      message: "Missing Commodity directive for 'GBP' in 'Assets:Bank'",
    },
    matches: false,
  },
  {
    rule: "onecommodity's currency order and file (w31-routine/127)",
    before: at(
      "More than one currency in account 'Expenses:Travel': USD,EUR",
      "main.bean",
      17,
    ),
    after: at(
      "More than one currency in account 'Expenses:Travel': EUR,USD",
      "2027.bean",
      1,
    ),
    matches: true,
  },
  {
    rule: "onecommodity's third currency (w31-routine/127)",
    before: at(
      "More than one currency in account 'Expenses:Travel': USD,EUR",
      "main.bean",
      17,
    ),
    after: at(
      "More than one currency in account 'Expenses:Travel': USD,EUR,GBP",
      "main.bean",
      17,
    ),
    matches: false,
  },
  {
    rule: "coherent_cost's error in another file (w31-routine/128)",
    before: at(
      "Currency 'VTI' is used both with and without cost",
      "main.bean",
      98,
    ),
    after: at(
      "Currency 'VTI' is used both with and without cost",
      "qa-other.bean",
      3,
    ),
    matches: true,
  },
  {
    rule: "coherent_cost's error for another currency (w31-routine/128)",
    before: at(
      "Currency 'VTI' is used both with and without cost",
      "main.bean",
      98,
    ),
    after: at(
      "Currency 'BND' is used both with and without cost",
      "main.bean",
      120,
    ),
    matches: false,
  },
  {
    rule: "unique_prices' error in another file (w31-routine/128)",
    before: at("Disagreeing price entries", "qa-other.bean", 7),
    after: at("Disagreeing price entries", "main.bean", 10),
    matches: true,
  },
  {
    rule: "noduplicates' error in another file (w31-routine/128)",
    before: at(
      "Duplicate entry: Balance: 2026-02-01 balance Assets:Cash 10 USD",
      "main.bean",
      10,
    ),
    after: at(
      "Duplicate entry: Balance: 2026-02-01 balance Assets:Cash 10 USD",
      "other.bean",
      11,
    ),
    matches: true,
  },
  {
    rule: "a day's two balance figures, in another file (w31-routine/193)",
    before: at(
      "Duplicate balance assertion with different amounts",
      "other.bean",
      6,
    ),
    after: at(
      "Duplicate balance assertion with different amounts",
      "main.bean",
      8,
    ),
    matches: true,
  },
  {
    rule: "the inventory a pad at cost quotes (w31-routine/194)",
    before: at(
      "Attempt to pad an entry with cost for balance: (5 QAPADC {10 USD, 2026-11-02})",
      "main.bean",
      12,
    ),
    after: at(
      "Attempt to pad an entry with cost for balance: (4 QAPADC {10 USD, 2026-11-02})",
      "main.bean",
      17,
    ),
    matches: true,
  },
  {
    rule: "a pad at cost in another file (w31-routine/194)",
    before: at(
      "Attempt to pad an entry with cost for balance: (5 QAPADC {10 USD, 2026-11-02})",
      "main.bean",
      12,
    ),
    after: at(
      "Attempt to pad an entry with cost for balance: (5 QAPADC {10 USD, 2026-11-02})",
      "2026.bean",
      12,
    ),
    matches: false,
  },
  {
    rule: "the balance an unmatched posting at cost quotes (w31-routine/203)",
    before: at(
      'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})',
      "main.bean",
      14,
    ),
    after: at(
      'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02}, 2 QAV {31 USD, 2026-11-01})',
      "main.bean",
      18,
    ),
    matches: true,
  },
  {
    rule: "another unmatched posting at cost (w31-routine/203)",
    before: at(
      'No position matches "1 QAV {10 USD}" against balance (-2 QAV)',
      "main.bean",
      14,
    ),
    after: at(
      'No position matches "2 QAV {10 USD}" against balance (-2 QAV)',
      "main.bean",
      14,
    ),
    matches: false,
  },
  {
    rule: "the lots a FIFO reduction at cost quotes (w31-routine/203)",
    before: at(
      'Not enough lots to reduce "1 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
      "main.bean",
      14,
    ),
    after: at(
      'Not enough lots to reduce "1 QAV {30 USD}": 2 QAV {30 USD, 2026-11-01}, 6 QAV {30 USD, 2026-11-02}',
      "main.bean",
      18,
    ),
    matches: true,
  },
  {
    rule: "another FIFO reduction at cost (w31-routine/203)",
    before: at(
      'Not enough lots to reduce "1 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
      "main.bean",
      14,
    ),
    after: at(
      'Not enough lots to reduce "2 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
      "main.bean",
      14,
    ),
    matches: false,
  },
  {
    rule: "the lots an ambiguous STRICT match at cost quotes (w31-routine/203)",
    before: at(
      'Ambiguous matches for "1 QAV {}": 6 QAV {30 USD, 2026-11-02}',
      "main.bean",
      13,
    ),
    after: at(
      'Ambiguous matches for "1 QAV {}": 6 QAV {30 USD, 2026-11-02}, 1 QAV {40 USD, 2026-11-02}',
      "main.bean",
      13,
    ),
    matches: true,
  },
  {
    rule: "an engine error that loses its place among same-day twins (w31-routine/315)",
    before: at(
      'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QARS")',
      "main.bean",
      97,
    ),
    after: {
      message:
        'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QARS")',
    },
    matches: true,
  },
  {
    rule: "an engine error that gains its place among same-day twins (w31-routine/315)",
    before: {
      message:
        'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QARS")',
    },
    after: at(
      'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QARS")',
      "txns/2026.bean",
      12,
    ),
    matches: true,
  },
  {
    rule: "an error with no file does not excuse another message (w31-routine/315)",
    before: {
      message:
        'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QARS")',
    },
    after: at(
      'No matching lot for QARS in Assets:Broker (2026-08-31, "Sell QARS")',
      "main.bean",
      97,
    ),
    matches: false,
  },
  {
    rule: "a second commodity directive, in another file (w31-routine/374)",
    before: at("Duplicate commodity directives for 'QAR8DUP'", "main.bean", 9),
    after: at(
      "Duplicate commodity directives for 'QAR8DUP'",
      "qa-20261205-r8.bean",
      13,
    ),
    matches: true,
  },
  {
    rule: "a second commodity directive for another currency (w31-routine/374)",
    before: at("Duplicate commodity directives for 'QAR8DUP'", "main.bean", 9),
    after: at("Duplicate commodity directives for 'HOOL'", "main.bean", 9),
    matches: false,
  },
  {
    rule: "a second open, in another file (w31-routine/374)",
    before: at(
      "Account Assets:Qa20261205R8:Dup is already open (opened on 2026-01-01)",
      "main.bean",
      10,
    ),
    after: at(
      "Account Assets:Qa20261205R8:Dup is already open (opened on 2026-01-01)",
      "qa-20261205-r8.bean",
      14,
    ),
    matches: true,
  },
  {
    rule: "a second open of another account (w31-routine/374)",
    before: at(
      "Account Assets:Qa20261205R8:Dup is already open (opened on 2026-01-01)",
      "main.bean",
      10,
    ),
    after: at(
      "Account Assets:Qa20261205R8:Other is already open (opened on 2026-01-01)",
      "main.bean",
      10,
    ),
    matches: false,
  },
  {
    rule: "a second open after a close, in another file (w31-routine/454)",
    before: at(
      "Account Expenses:Coffee is opened again after its close on 2026-06-30",
      "main.bean",
      11,
    ),
    after: at(
      "Account Expenses:Coffee is opened again after its close on 2026-06-30",
      "accounts.bean",
      4,
    ),
    matches: true,
  },
  {
    rule: "a second open after another close (w31-routine/454)",
    before: at(
      "Account Expenses:Coffee is opened again after its close on 2026-06-30",
      "main.bean",
      11,
    ),
    after: at(
      "Account Expenses:Coffee is opened again after its close on 2026-10-01",
      "main.bean",
      11,
    ),
    matches: false,
  },
  {
    rule: "a second close, in another file (w31-routine/374)",
    before: at(
      "Account Assets:Qa20261205R8:Dup already closed",
      "main.bean",
      12,
    ),
    after: at(
      "Account Assets:Qa20261205R8:Dup already closed",
      "other.bean",
      30,
    ),
    matches: true,
  },
  {
    rule: "a repeated transaction, in another file (w31-routine/374)",
    before: at(
      'Duplicate transaction: 2026-01-01 "Groceries"',
      "main.bean",
      20,
    ),
    after: at('Duplicate transaction: 2026-01-01 "Groceries"', "other.bean", 7),
    matches: true,
  },
  {
    rule: "a repeated transaction of another day (w31-routine/374)",
    before: at(
      'Duplicate transaction: 2026-01-01 "Groceries"',
      "main.bean",
      20,
    ),
    after: at('Duplicate transaction: 2026-01-02 "Groceries"', "main.bean", 20),
    matches: false,
  },
  {
    rule: "the twin pad a later one leaves unused, in another file (w31-routine/374)",
    before: at("Unused Pad entry", "main.bean", 15),
    after: at("Unused Pad entry", "other.bean", 4),
    matches: true,
  },
  {
    rule: "a file included again, on another file's include (w23-routine/539)",
    before: at('Duplicate filename parsed: "a/x.bean"', "main.bean", 6),
    after: at('Duplicate filename parsed: "a/x.bean"', "a/index.bean", 1),
    matches: true,
  },
  {
    rule: "another file included again (w23-routine/539)",
    before: at('Duplicate filename parsed: "a/x.bean"', "main.bean", 6),
    after: at('Duplicate filename parsed: "a/y.bean"', "main.bean", 6),
    matches: false,
  },
  {
    rule: "an include cycle, in another file (w23-routine/539)",
    before: at(
      'Duplicate filename parsed: "a.bean" (include cycle: a.bean -> a.bean)',
      "a.bean",
      6,
    ),
    after: at(
      'Duplicate filename parsed: "a.bean" (include cycle: a.bean -> a.bean)',
      "b.bean",
      6,
    ),
    matches: false,
  },
  {
    rule: "a plugin that cannot run, declared in another file (w23-routine/539)",
    before: at(
      'Plugin "my.own" is not one Beancount.io can run, so it was skipped: check its name or remove the line.',
      "main.bean",
      1,
    ),
    after: at(
      'Plugin "my.own" is not one Beancount.io can run, so it was skipped: check its name or remove the line.',
      "plugins.bean",
      2,
    ),
    matches: true,
  },
  {
    rule: "another plugin that cannot run (w23-routine/539)",
    before: at(
      'Plugin "my.own" is not one Beancount.io can run, so it was skipped: check its name or remove the line.',
      "main.bean",
      1,
    ),
    after: at(
      'Plugin "my.other" is not one Beancount.io can run, so it was skipped: check its name or remove the line.',
      "main.bean",
      1,
    ),
    matches: false,
  },
  {
    rule: "a plugin the engine does not find, declared in another file (w23-routine/539)",
    before: at('Plugin not found: "zerosums"', "main.bean", 1),
    after: at('Plugin not found: "zerosums"', "plugins.bean", 2),
    matches: true,
  },
  {
    rule: "a sale entered before its purchases, at the first one (w23-routine/547)",
    before: at(
      'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2024-05-01, "sell")',
      "main.bean",
      7,
    ),
    after: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell")',
      "main.bean",
      12,
    ),
    matches: true,
  },
  {
    rule: "the same sale once two lots match (w23-routine/547)",
    before: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell")',
      "main.bean",
      12,
    ),
    after: at(
      'Ambiguous lot match for ACME: 2 lots match in Assets:Broker (2024-05-01, "sell")',
      "main.bean",
      16,
    ),
    matches: true,
  },
  {
    rule: "a sale that names a lot, once the account has some of it (w23-routine/547)",
    before: at(
      'No matching lot for ACME in Assets:Broker (2024-05-01, "sell")',
      "main.bean",
      12,
    ),
    after: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell")',
      "main.bean",
      16,
    ),
    matches: true,
  },
  {
    rule: "a sale from an AVERAGE account, once it holds enough (w23-routine/547)",
    before: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell")',
      "main.bean",
      12,
    ),
    after: at(
      'Assets:Broker: AVERAGE pool of ACME costs 13 USD per unit, not the 12 USD the cost spec states; write the pool\'s cost or leave the spec empty (2024-05-01, "sell")',
      "main.bean",
      16,
    ),
    matches: true,
  },
  {
    rule: "another kind of error on a sale of another day (w23-routine/547)",
    before: at(
      'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2024-05-01, "sell")',
      "main.bean",
      7,
    ),
    after: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-02, "sell")',
      "main.bean",
      12,
    ),
    matches: false,
  },
  {
    rule: "another kind of error on a sale with another narration (w23-routine/547)",
    before: at(
      'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2024-05-01, "sell")',
      "main.bean",
      7,
    ),
    after: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell more")',
      "main.bean",
      12,
    ),
    matches: false,
  },
  {
    rule: "another kind of error on a sale in another file (w23-routine/547)",
    before: at(
      'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2024-05-01, "sell")',
      "main.bean",
      7,
    ),
    after: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell")',
      "2024.bean",
      12,
    ),
    matches: false,
  },
  {
    rule: "a refused sale that is booked and does not balance (w23-routine/547)",
    before: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell")',
      "main.bean",
      12,
    ),
    after: at(
      "Transaction does not balance: residual -10 USD",
      "main.bean",
      15,
    ),
    matches: false,
  },
  {
    rule: "an account not open beside a sale refused before (w23-routine/547)",
    before: at(
      'Not enough units in Assets:Broker: requested 5, available 3; not enough to reduce (2024-05-01, "sell")',
      "main.bean",
      12,
    ),
    after: at("Account Income:Gains was never opened", "main.bean", 11),
    matches: false,
  },
  {
    rule: "a managed price include whose feed fails another way (w31-routine/670)",
    before: at(
      'include "https://beancount.io/prices/VTI-USD": managed price source is unavailable; no validated price feed could be fetched yet: fetch failed (timeout): timed out after 5000 ms',
      "main.bean",
      4,
    ),
    after: at(
      'include "https://beancount.io/prices/VTI-USD": managed price source is unavailable; no validated price feed could be fetched yet: fetch failed (http): HTTP 503',
      "main.bean",
      9,
    ),
    matches: true,
  },
  {
    rule: "a managed price include found to name no pair once its source answers (w31-routine/670)",
    before: at(
      'include "https://beancount.io/prices/VTI": managed price source is unavailable; no validated price feed could be fetched yet (see the ledger\'s managed price status)',
      "main.bean",
      4,
    ),
    after: at(
      'include "https://beancount.io/prices/VTI": no such price pair; did you mean https://beancount.io/prices/VTI-USD? Choose one at https://beancount.io/live-prices',
      "main.bean",
      4,
    ),
    matches: true,
  },
  {
    rule: "a managed price include of another name (w31-routine/670)",
    before: at(
      'include "https://beancount.io/prices/VTI": no such price pair; choose one at https://beancount.io/live-prices',
      "main.bean",
      4,
    ),
    after: at(
      'include "https://beancount.io/prices/ITOT": no such price pair; choose one at https://beancount.io/live-prices',
      "main.bean",
      4,
    ),
    matches: false,
  },
];
