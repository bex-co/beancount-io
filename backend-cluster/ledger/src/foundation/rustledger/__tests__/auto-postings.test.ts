import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { autoPostingRefusals } from "../auto-postings";

/**
 * w31/216: which transactions stock refuses for a second auto posting, read
 * off the text where the engine reports `E3002`, and which of the engine's
 * errors give way to stock's one.
 */
type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const transaction = (
  narration: string,
  postings: Posting[],
  date = "2026-01-05",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const amount = (account: string, number: string, currency: string): Posting =>
  ({ account, units: { number, currency } }) as Posting;
const error = (
  code: string,
  message: string,
  line: number | null,
  phase = "validate",
): BeancountError => ({
  message,
  code,
  phase,
  hint: null,
  file: line === null ? null : "main.bean",
  line,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});
const missingAmounts = (line: number, count = 2) =>
  error(
    "E3002",
    `Transaction has ${count} postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in`,
    line,
  );
const STOCK = "You may not have more than one auto-posting per currency";

const files = (...lines: string[]) => ({ "main.bean": lines.join("\n") });

/** Two blank legs against a EUR and a USD expense, as the engine books them. */
const TRIP = files(
  '2026-01-05 * "trip"',
  "  Expenses:Hotel  100 EUR",
  "  Expenses:Taxi  20 USD",
  "  Liabilities:CardEur",
  "    receipt: 1",
  "  ; a comment",
  "  ! Liabilities:CardUsd ; the card",
  "",
  '2026-01-05 * "fare"',
  "  Expenses:Taxi  5 USD",
  "  Liabilities:CardUsd",
);
const trip = () =>
  transaction("trip", [
    amount("Expenses:Hotel", "100", "EUR"),
    amount("Expenses:Taxi", "20", "USD"),
    amount("Liabilities:CardEur", "-100", "EUR"),
    amount("Liabilities:CardUsd", "-20", "USD"),
  ]);
const fare = () =>
  transaction("fare", [
    amount("Expenses:Taxi", "5", "USD"),
    amount("Liabilities:CardUsd", "-5", "USD"),
  ]);

describe("autoPostingRefusals", () => {
  it("refuses a transaction with two auto postings, on the last one's line", () => {
    const directives = [trip(), fare()];
    const found = autoPostingRefusals(directives, [missingAmounts(1)], TRIP);
    expect(found.refused).toEqual([directives[0]]);
    expect(found.errors).toEqual([
      expect.objectContaining({
        code: "BOOK",
        message: STOCK,
        file: "main.bean",
        line: 7,
        severity: "error",
      }),
    ]);
  });

  it("replaces the engine's errors on the transaction, and no other", () => {
    const directives = [trip(), fare()];
    const named = error(
      "BOOK",
      'interpolation failed: cannot infer currency for posting to account Liabilities:CardEur (2026-01-05, "trip")',
      null,
    );
    const engine = [
      missingAmounts(1),
      named,
      error("E1001", "Invalid reference to unknown account", 1),
      error("P0012", "syntax error", 1, "parse"),
      error("E3001", "Transaction does not balance", 9),
      error(
        "BOOK",
        'interpolation failed: cannot infer currency for posting to account Liabilities:CardUsd (2026-01-05, "fare")',
        null,
      ),
    ];
    const found = autoPostingRefusals(directives, engine, TRIP);
    expect(engine.filter(found.replaces)).toEqual(engine.slice(0, 3));
    expect(found.errors.filter(found.replaces)).toEqual([]);
  });

  it("leaves a blank posting beside one with a currency and no number to the engine", () => {
    // Stock reads `Assets:Bank USD` as a posting of unknown number, not an
    // auto posting: it refuses this "Too many missing numbers", not here.
    const found = autoPostingRefusals(
      [
        transaction("lunch", [
          amount("Expenses:Food", "10", "USD"),
          amount("Assets:Bank", "-10", "USD"),
        ]),
      ],
      [missingAmounts(1)],
      files(
        '2026-01-05 * "lunch"',
        "  Expenses:Food  10 USD",
        "  Assets:Bank  USD",
        "  Assets:Cash",
      ),
    );
    expect(found.refused).toEqual([]);
    expect(found.errors).toEqual([]);
    expect(found.replaces(missingAmounts(1))).toBe(false);
  });

  it("tells twins of one date and narration apart by their accounts", () => {
    const source = files(
      '2026-01-05 * "lunch"',
      "  Expenses:Food  10 USD",
      "  Expenses:Food  5 EUR",
      "  Assets:Bank",
      "  Assets:Cash",
      "",
      '2026-01-05 * "lunch"',
      "  Expenses:Food  7 USD",
      "  Assets:Bank",
      "  Assets:Cash",
    );
    const lunch = (...accounts: string[]) =>
      transaction(
        "lunch",
        accounts.map((account) => amount(account, "1", "USD")),
      );
    const both = [
      lunch("Expenses:Food", "Expenses:Food", "Assets:Bank", "Assets:Cash"),
      lunch("Expenses:Food", "Assets:Bank", "Assets:Cash"),
    ];
    const refused = autoPostingRefusals(
      both,
      [missingAmounts(1), missingAmounts(7)],
      source,
    );
    expect(refused.refused).toEqual(both);
    expect(refused.errors.map(({ line }) => line)).toEqual([5, 10]);

    // The second lunch books in stock; the first is the one with its accounts.
    const one = files(...source["main.bean"].split("\n").slice(0, -1));
    const bookError = error(
      "BOOK",
      'interpolation failed: cannot infer currency for posting to account Assets:Bank (2026-01-05, "lunch")',
      null,
    );
    const first = autoPostingRefusals(
      [...both],
      [missingAmounts(1), bookError],
      one,
    );
    expect(first.refused).toEqual([both[0]]);
    expect(first.errors.map(({ line }) => line)).toEqual([5]);
    expect(first.replaces(missingAmounts(1))).toBe(true);
    // It may name the other lunch: it stays.
    expect(first.replaces(bookError)).toBe(false);

    // Twins whose text writes the same accounts cannot be told apart.
    const same = autoPostingRefusals(
      [
        both[0]!,
        lunch("Expenses:Food", "Expenses:Food", "Assets:Bank", "Assets:Cash"),
      ],
      [missingAmounts(1)],
      files(
        ...source["main.bean"].split("\n").slice(0, 6),
        '2026-01-05 * "lunch"',
        "  Expenses:Food  7 USD",
        "  Expenses:Food  2 EUR",
        "  Assets:Bank  -7 USD",
        "  Assets:Cash",
      ),
    );
    expect(same.refused).toEqual([]);
    expect(same.errors).toEqual([]);
  });

  it("reads nothing without the engine's error", () => {
    const found = autoPostingRefusals([trip()], [], TRIP);
    expect(found.refused).toEqual([]);
    expect(found.replaces(missingAmounts(1))).toBe(false);
  });
});
