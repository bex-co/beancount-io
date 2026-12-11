import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { balanceFailureHint, withStockResidual } from "../balance-residual";
import { failedBalanceDiffs } from "../journal-serialize";
import { withStockBalanceFigures } from "../stock-balance-figures";

/**
 * w31-routine/455: a failed balance assertion stated the account's figure,
 * and so its residual, at the engine's places. rustledger 0.24.0 keeps a
 * cost-less position that nets to zero at its places and leaves a zero
 * amount's places out of its sum; stock's `Inventory` does neither. Each
 * engine message below is rustledger 0.24.0's for the ledger beside it, and
 * each figure and residual is bean-check 3.2.3's on the same text. The live
 * check is `verify:rustledger`'s `balance-figures.ts`.
 */
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type DatedError = BeancountError & { date?: string };

const transaction = (
  date: string,
  legs: Array<[account: string, number: string]>,
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "t",
  tags: [],
  links: [],
  postings: legs.map(([account, number]) => ({
    account,
    units: { number, currency: "USD" },
  })),
});

/** The engine's failure of the balance on `date`, with the date it is on. */
const failure = (
  message: string,
  date = "2026-09-10",
  code = "E2001",
): DatedError => ({
  message,
  code,
  phase: "validate",
  hint: null,
  file: "main.bean",
  line: 10,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
  date,
});

const failed = (account: string, expected: string, got: string) =>
  `Balance failed for ${account}: expected ${expected} USD, got ${got} USD`;

/** `-28.050` and `28.050` net to zero across the wallet and its coins. */
const COINS = transaction("2026-09-05", [
  ["Assets:Qa:Wallet", "-28.050"],
  ["Assets:Qa:Wallet:Coins", "28.050"],
]);

/** `-21.750` and `21.750` net the card to zero before its top-up. */
const netted = (topUp: string) => [
  transaction("2026-09-04", [
    ["Assets:Qa:Card", "-21.750"],
    ["Equity:Qa", "21.750"],
  ]),
  transaction("2026-09-05", [
    ["Assets:Qa:Card", "21.750"],
    ["Equity:Qa", "-21.750"],
  ]),
  transaction("2026-09-06", [
    ["Assets:Qa:Card", topUp],
    ["Equity:Qa", `-${topUp}`],
  ]),
];

/** A top-up, then a `0.00` posting, which stock adds at its places. */
const zeroed = (topUp: string) => [
  transaction("2026-09-05", [
    ["Assets:Qa:Card", topUp],
    ["Equity:Qa", `-${topUp}`],
  ]),
  transaction("2026-09-06", [
    ["Assets:Qa:Card", "0.00"],
    ["Equity:Qa", "0"],
  ]),
];

const respell = (
  error: DatedError,
  directives: DirectiveJson[],
  counted: (directive: Transaction) => boolean = () => true,
) => withStockBalanceFigures([error], directives, counted)[0]!;

describe("withStockBalanceFigures", () => {
  it.each([
    [
      "an account whose postings netted to zero (inferred tolerance)",
      [COINS],
      failed("Assets:Qa:Wallet", "-108.4", "0.000"),
      "Balance failed for Assets:Qa:Wallet: expected -108.4 USD, got 0 USD (108.4 too much)",
    ],
    [
      "a zero posting after a top-up",
      zeroed("250.1"),
      failed("Assets:Qa:Card", "-11.3", "250.1"),
      "Balance failed for Assets:Qa:Card: expected -11.3 USD, got 250.10 USD (261.40 too much)",
    ],
    [
      "a top-up after a pair that netted to zero",
      netted("250.1"),
      failed("Assets:Qa:Card", "-11.3", "250.100"),
      "Balance failed for Assets:Qa:Card: expected -11.3 USD, got 250.1 USD (261.4 too much)",
    ],
    [
      "integer amounts after a pair that netted to zero",
      netted("250"),
      failed("Assets:Qa:Card", "-11", "250.000"),
      "Balance failed for Assets:Qa:Card: expected -11 USD, got 250 USD (261 too much)",
    ],
    [
      "an integer top-up and a zero posting",
      zeroed("250"),
      failed("Assets:Qa:Card", "-11", "250"),
      "Balance failed for Assets:Qa:Card: expected -11 USD, got 250.00 USD (261.00 too much)",
    ],
    [
      "an integer assertion over postings that netted to zero",
      [COINS],
      failed("Assets:Qa:Wallet", "-108", "0.000"),
      "Balance failed for Assets:Qa:Wallet: expected -108 USD, got 0 USD (108 too much)",
    ],
  ])("states stock's figure: %s", (_, directives, engine, stock) => {
    expect(
      withStockResidual(respell(failure(engine), directives).message, "E2001"),
    ).toBe(stock);
  });

  it("states stock's figure past an explicit tolerance", () => {
    const engine = failure(
      "Balance exceeds explicit tolerance for Assets:Qa:Wallet: expected -108.4 USD ~ 0.01, got 0.000 USD (difference: 108.400)",
      "2026-09-10",
      "E2002",
    );
    const { message } = respell(engine, [COINS]);
    expect(message).toBe(
      "Balance exceeds explicit tolerance for Assets:Qa:Wallet: expected -108.4 USD ~ 0.01, got 0 USD (difference: 108.400)",
    );
    expect(withStockResidual(message, "E2002")).toBe(
      "Balance exceeds explicit tolerance for Assets:Qa:Wallet: expected -108.4 USD ~ 0.01, got 0 USD (108.4 too much)",
    );
  });

  it("gives the hint and the journal's diff_amount stock's places", () => {
    const error = respell(
      failure(failed("Assets:Qa:Wallet", "-108.4", "0.000")),
      [COINS],
    );
    expect(balanceFailureHint(error.message, "E2001", error.date)).toMatch(
      /^Assets:Qa:Wallet has 108\.4 USD more than asserted/,
    );
    const assertion: DirectiveJson = {
      type: "balance",
      date: "2026-09-10",
      account: "Assets:Qa:Wallet",
      amount: { number: "-108.4", currency: "USD" },
    };
    expect([
      ...failedBalanceDiffs([COINS, assertion], [error]).values(),
    ]).toEqual([{ number: "108.4", currency: "USD" }]);
  });

  it("adds the children after the account, by name, as compute_balance does", () => {
    // Stock keeps an inventory per account: the wallet holds -23.050 and its
    // coins 28.050, so the sum is 5.000. One inventory for the subtree would
    // have dropped the 0.000 and held 5.
    const five = transaction("2026-09-06", [
      ["Assets:Qa:Wallet", "5"],
      ["Equity:Qa", "-5"],
    ]);
    expect(
      respell(failure(failed("Assets:Qa:Wallet", "-108.4", "5")), [COINS, five])
        .message,
    ).toBe(failed("Assets:Qa:Wallet", "-108.4", "5.000"));
    // Account A first, then B: 5 + 28.050 - 28.050 is 5.000.
    const pair = transaction("2026-09-05", [
      ["Assets:Qa:Card:B", "-28.050"],
      ["Assets:Qa:Card:A", "28.050"],
    ]);
    const card = transaction("2026-09-06", [
      ["Assets:Qa:Card", "5"],
      ["Equity:Qa", "-5"],
    ]);
    expect(
      respell(failure(failed("Assets:Qa:Card", "-108.4", "5")), [pair, card])
        .message,
    ).toBe(failed("Assets:Qa:Card", "-108.4", "5.000"));
  });

  it("orders children by name component, not by the joined string", () => {
    // `Card:A:Z` comes before `Card:A-B`, as `sorted()` orders the children
    // `A` and `A-B`; by the joined string, `:` sorts after `-`.
    const legs = transaction("2026-09-05", [
      ["Assets:Qa:Card:A-B", "-28.050"],
      ["Assets:Qa:Card:A:Z", "5"],
      ["Assets:Qa:Card:A", "28.050"],
      ["Equity:Qa", "-5"],
    ]);
    // A (28.050) + A:Z (5) + A-B (-28.050) is 5.000, bean-check's figure;
    // A + A-B + A:Z would net the pair to zero first and hold 5.
    expect(
      respell(failure(failed("Assets:Qa:Card", "-1", "5")), [legs]).message,
    ).toBe(failed("Assets:Qa:Card", "-1", "5.000"));
  });

  it("checks a balance before the transactions of its own day", () => {
    const sameDay = transaction("2026-09-10", [
      ["Assets:Qa:Wallet", "1.0000"],
      ["Equity:Qa", "-1.0000"],
    ]);
    expect(
      respell(failure(failed("Assets:Qa:Wallet", "-108.4", "0.000")), [
        COINS,
        sameDay,
      ]).message,
    ).toBe(failed("Assets:Qa:Wallet", "-108.4", "0"));
  });

  it("sums the transactions stock counts, not refused ones", () => {
    const refused = transaction("2026-09-06", [
      ["Assets:Qa:Wallet", "1.0000"],
      ["Equity:Qa", "-1.0000"],
    ]);
    expect(
      respell(
        failure(failed("Assets:Qa:Wallet", "-108.4", "0.000")),
        [COINS, refused],
        (directive) => directive !== refused,
      ).message,
    ).toBe(failed("Assets:Qa:Wallet", "-108.4", "0"));
  });

  it("leaves a figure stock computes otherwise, and one with no date", () => {
    const other = failure(failed("Assets:Qa:Wallet", "-108.4", "1.000"));
    expect(respell(other, [COINS])).toBe(other);
    const undated = {
      ...failure(failed("Assets:Qa:Wallet", "-108.4", "0.000")),
    };
    delete undated.date;
    expect(respell(undated, [COINS])).toBe(undated);
  });

  it("keeps a plugin's note and every other error as they are", () => {
    const noted = failure(
      `${failed("Assets:Qa:Wallet", "-108.4", "0.000")}\n  (from plugin x)`,
    );
    const other = { ...failure("Invalid reference"), code: "E1001" };
    const [respelled, untouched] = withStockBalanceFigures(
      [noted, other],
      [COINS],
      () => true,
    );
    expect(respelled!.message).toBe(
      `${failed("Assets:Qa:Wallet", "-108.4", "0")}\n  (from plugin x)`,
    );
    expect(untouched).toBe(other);
  });
});
