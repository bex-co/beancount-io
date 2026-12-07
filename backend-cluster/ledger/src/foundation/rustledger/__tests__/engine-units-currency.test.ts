import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/245: a posting with a price and no units (`Assets:Euro  @ 1.10 USD`)
 * takes the currency of the account's holdings when they are in one currency,
 * as stock books it, and is refused `Could not resolve units currency` and
 * left out of every balance when they are in none. rustledger 0.24.0 gives the
 * posting its price's currency. The engine is stubbed with what it books for
 * each text it is handed (WASM-free); the live check is
 * `scripts/units-currency-inference.ts`.
 */
const queried: string[] = [];
const handed: string[] = [];

/** Holds 50 EUR, then buys more with no units: stock books 100 EUR. */
const HELD = [
  "2026-01-01 open Assets:Euro",
  "2026-01-01 open Assets:Bank USD",
  "",
  '2026-01-02 * "Buy euros"',
  "  Assets:Euro  50.00 EUR @ 1.10 USD",
  "  Assets:Bank",
  "",
  '2026-01-03 * "Buy more euros"',
  "  Assets:Euro  @ 1.10 USD",
  "  Assets:Bank  -110.00 USD",
  "",
  '2026-01-04 * "fund"',
  "  Assets:Bank  200 USD",
  "  Equity:Open",
].join("\n");

/** The same buy into an account that holds nothing: stock refuses it. */
const EMPTY = HELD.replace(
  [
    '2026-01-02 * "Buy euros"',
    "  Assets:Euro  50.00 EUR @ 1.10 USD",
    "  Assets:Bank",
    "",
    "",
  ].join("\n"),
  "\n\n\n\n",
);

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const amount = (number: string, currency: string) => ({ number, currency });
const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});

/**
 * What the engine books for `text`: the units-less buy in the price's
 * currency, or in EUR once the currency is written in.
 */
function booked(text: string): DirectiveJson[] {
  const written = text.includes("  Assets:Euro  EUR  @ 1.10 USD");
  return [
    {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Euro",
      currencies: [],
    },
    {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Bank",
      currencies: ["USD"],
    },
    ...(text.includes('"Buy euros"')
      ? [
          transaction("2026-01-02", "Buy euros", [
            {
              account: "Assets:Euro",
              units: amount("50.00", "EUR"),
              price: amount("1.10", "USD"),
            },
            { account: "Assets:Bank", units: amount("-55.00", "USD") },
          ]),
        ]
      : []),
    transaction("2026-01-03", "Buy more euros", [
      {
        account: "Assets:Euro",
        units: written ? amount("100", "EUR") : amount("110.00", "USD"),
        price: amount("1.10", "USD"),
      },
      { account: "Assets:Bank", units: amount("-110.00", "USD") },
    ]),
    transaction("2026-01-04", "fund", [
      { account: "Assets:Bank", units: amount("200", "USD") },
      { account: "Equity:Open", units: amount("-200", "USD") },
    ]),
  ];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint]!;
        handed.push(text);
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: () => booked(text),
          expandPads: () => ({
            directives: booked(text),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => booked(text).length,
          query: () => {
            queried.push(text);
            return { columns: ["value"], rows: [["1"]], errors: [] };
          },
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";
import {
  isUncategorizedDirective,
  isUnbookedDirective,
} from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  queried.length = 0;
  handed.length = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

const buy = (directives: readonly DirectiveJson[]) =>
  directives.find(
    (directive) =>
      directive.type === "transaction" &&
      directive.narration === "Buy more euros",
  ) as Extract<DirectiveJson, { type: "transaction" }>;

describe("a posting with a price and no units", () => {
  it("books in the one currency its account holds, as stock does", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": HELD },
      "main.bean",
    );
    expect(snapshot.errors).toEqual([]);
    expect(buy(snapshot.directives).postings[0]!.units).toEqual(
      amount("100", "EUR"),
    );
    expect(isUnbookedDirective(buy(snapshot.directives))).toBe(false);
    // Written in front of the price, no line moved.
    const written = handed.find((text) =>
      text.includes("  Assets:Euro  EUR  @ 1.10 USD"),
    );
    expect(written?.split("\n")).toHaveLength(HELD.split("\n").length);
  });

  it("is refused on its line and left out of every balance where the account holds nothing", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": EMPTY },
      "main.bean",
    );
    expect(snapshot.errors.map((error) => [error.line, error.message])).toEqual(
      [[9, "Could not resolve units currency"]],
    );
    expect(snapshot.valid).toBe(false);
    const refused = buy(snapshot.directives);
    expect(isUnbookedDirective(refused)).toBe(true);
    // Stock never enters it: Fava's lists leave it out (w31-routine/215).
    expect(isUncategorizedDirective(refused)).toBe(true);
    // Nothing written in for a currency stock does not give.
    expect(handed.some((text) => text.includes("EUR  @"))).toBe(false);
  });

  it("is not in the source a BQL query runs over where it is refused", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": EMPTY },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0]!;
    expect(ran).not.toContain('"Buy more euros"');
    expect(ran).toContain('"fund"');
    expect(ran.split("\n")).toHaveLength(EMPTY.split("\n").length);
  });
});
