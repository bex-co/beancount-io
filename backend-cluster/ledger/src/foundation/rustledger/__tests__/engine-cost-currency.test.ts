import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * w31-routine/198: a buy of two lots written without their cost currency
 * (`5 QAS {10}`, `5 QAS {12}`) against one USD leg has two postings of unknown
 * currency and an account holding nothing, so stock refuses it `Failed to
 * categorize posting 1` and `2` and leaves it out of its entries. The engine
 * books both lots in USD. The engine is stubbed with the booked stream it
 * returns (WASM-free); the live check is `scripts/cost-currency-inference.ts`.
 */
const queried: string[] = [];

const SOURCE = [
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Assets:Cash",
  "",
  '2026-02-01 * "buy"',
  "  Assets:Broker  5 QAS {10}",
  "  Assets:Broker  5 QAS {12}",
  "  Assets:Cash  -110 USD",
  "",
  '2026-02-02 * "fund"',
  "  Assets:Cash  200 USD",
  "  Equity:Open",
].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (number: string): Posting => ({
  account: "Assets:Broker",
  units: { number: "5", currency: "QAS" },
  cost: {
    number: { kind: "per_unit", value: number },
    currency: "USD",
    date: "2026-02-01",
  },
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

/** What the engine books for `text`: the buy when its text is there. */
function booked(text: string): DirectiveJson[] {
  return [
    {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Broker",
      currencies: [],
      booking: "FIFO",
    },
    {
      type: "open",
      date: "2026-01-01",
      account: "Assets:Cash",
      currencies: [],
    },
    ...(text.includes('"buy"')
      ? [
          transaction("2026-02-01", "buy", [
            lot("10"),
            lot("12"),
            {
              account: "Assets:Cash",
              units: { number: "-110", currency: "USD" },
            },
          ]),
        ]
      : []),
    transaction("2026-02-02", "fund", [
      { account: "Assets:Cash", units: { number: "200", currency: "USD" } },
      { account: "Equity:Open", units: { number: "-200", currency: "USD" } },
    ]),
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
import {
  isUncategorizedDirective,
  isUnbookedDirective,
} from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  queried.length = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

describe("a cost whose currency stock cannot tell", () => {
  it("is refused on each posting's line and left out of every balance in the snapshot", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": SOURCE },
      "main.bean",
    );
    expect(snapshot.errors.map((error) => [error.line, error.message])).toEqual(
      [
        [5, "Failed to categorize posting 1"],
        [6, "Failed to categorize posting 2"],
      ],
    );
    expect(snapshot.valid).toBe(false);
    const unbooked = snapshot.directives
      .filter(isUnbookedDirective)
      .map((directive) => (directive as { narration?: string }).narration);
    expect(unbooked).toEqual(["buy"]);
    // Not entered at all, unlike a failed sale stock keeps with no postings:
    // Fava's payee, narration, tag and year lists leave it out (w31-routine/215).
    expect(
      snapshot.directives
        .filter(isUncategorizedDirective)
        .map((directive) => (directive as { narration?: string }).narration),
    ).toEqual(["buy"]);
  });

  it("is not in the source a BQL query runs over, which keeps its lines", async () => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": SOURCE },
      "main.bean",
      "SELECT account",
    );
    expect(queried).toHaveLength(1);
    const ran = queried[0]!;
    expect(ran).not.toContain('"buy"');
    expect(ran).not.toContain("QAS");
    expect(ran).toContain('"fund"');
    expect(ran.split("\n")).toHaveLength(SOURCE.split("\n").length);
  });
});
