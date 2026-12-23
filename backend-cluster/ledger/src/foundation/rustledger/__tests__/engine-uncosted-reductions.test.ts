import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/203: after `6 QAV {30 USD}` and a sale written without its cost
 * (`-2 QAV @ 25 USD`), stock reads `1 QAV {10 USD}` as a reduction of the
 * uncosted position, finds no lot at 10 USD, and refuses the buy `No position
 * matches`. The engine books it as a new lot and draws a 10 USD price from it
 * under `implicit_prices`. The engine is stubbed with the booked stream it
 * returns (WASM-free); the live check is `scripts/uncosted-reductions.ts`.
 */
const queried: string[] = [];

const SOURCE = [
  'plugin "beancount.plugins.implicit_prices"',
  "2026-11-01 open Assets:Broker",
  "2026-11-01 open Assets:Cash",
  "",
  '2026-11-02 * "buy"',
  "  Assets:Broker  6 QAV {30 USD}",
  "  Assets:Cash  -180 USD",
  "",
  '2026-11-03 * "sale written without its cost"',
  "  Assets:Broker  -2 QAV @ 25 USD",
  "  Assets:Cash  50 USD",
  "",
  '2026-11-04 * "buy more"',
  "  Assets:Broker  1 QAV {10 USD}",
  "  Assets:Cash  -10 USD",
  "",
].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (number: string, cost: string, date: string): Posting => ({
  account: "Assets:Broker",
  units: { number, currency: "QAV" },
  cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
});
const usd = (number: string): Posting => ({
  account: "Assets:Cash",
  units: { number, currency: "USD" },
});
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
const price = (date: string, number: string): DirectiveJson => ({
  type: "price",
  date,
  currency: "QAV",
  amount: { number, currency: "USD" },
});

/** What the engine books for `text`: the buy as a new lot, with its price. */
function booked(text: string): DirectiveJson[] {
  return [
    {
      type: "open",
      date: "2026-11-01",
      account: "Assets:Broker",
      currencies: [],
    },
    {
      type: "open",
      date: "2026-11-01",
      account: "Assets:Cash",
      currencies: [],
    },
    transaction("2026-11-02", "buy", [
      lot("6", "30", "2026-11-02"),
      usd("-180"),
    ]),
    price("2026-11-02", "30"),
    transaction("2026-11-03", "sale written without its cost", [
      {
        account: "Assets:Broker",
        units: { number: "-2", currency: "QAV" },
        price: { number: "25", currency: "USD" },
      },
      usd("50"),
    ]),
    price("2026-11-03", "25"),
    ...(text.includes("  Assets:Broker  1 QAV {10 USD}")
      ? [
          transaction("2026-11-04", "buy more", [
            lot("1", "10", "2026-11-04"),
            usd("-10"),
          ]),
          price("2026-11-04", "10"),
        ]
      : []),
  ];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const text = files[entryPoint];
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
import { isUnbookedDirective } from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  queried.length = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

describe("a buy at cost into an account holding the commodity without a cost", () => {
  it("is refused on its first line, marked not booked, and draws no price", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(snapshot.errors.map((error) => [error.line, error.message])).toEqual(
      [
        [
          13,
          'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})',
        ],
      ],
    );
    expect(snapshot.valid).toBe(false);
    expect(
      snapshot.directives
        .filter(isUnbookedDirective)
        .map((directive) => (directive as { narration?: string }).narration),
    ).toEqual(["buy more"]);
    expect(
      snapshot.directives
        .filter((directive) => directive.type === "price")
        .map((directive) => directive.date),
    ).toEqual(["2026-11-02", "2026-11-03"]);
  });

  it("leaves only its entry in the source a BQL query runs over, which keeps its lines", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0]!;
    // Stock keeps a buy it could not book, without its postings (w6/m14).
    expect(ran).toContain('2026-11-04 * "buy more"\n\n\n');
    expect(ran).not.toContain("1 QAV {10 USD}");
    expect(ran).toContain('"sale written without its cost"');
    expect(ran.split("\n")).toHaveLength(SOURCE.split("\n").length);
  });
});
