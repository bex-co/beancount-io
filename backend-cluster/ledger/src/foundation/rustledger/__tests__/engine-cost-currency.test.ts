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
  if (text.includes("QALOT")) {
    const labelMatch = /\{(?:USD,\s*)?"((?:[^"\\]|\\.)*)"\}/u.exec(text);
    const label = labelMatch
      ? labelMatch[1]!.replace(/\\(.)/gu, "$1")
      : "LOT}1";
    const inferredUsd = /\{USD,\s*"(?:[^"\\]|\\.)*"\}\s*@\s*110 USD/u.test(
      text,
    );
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
      {
        type: "open",
        date: "2026-01-01",
        account: "Income:Gains",
        currencies: [],
      },
      transaction("2026-01-02", "buy-eur", [
        {
          account: "Assets:Broker",
          units: { number: "1", currency: "QALOT" },
          cost: {
            number: { kind: "per_unit", value: "100" },
            currency: "EUR",
            date: "2026-01-02",
            label,
          },
        },
        {
          account: "Assets:Cash",
          units: { number: "-100", currency: "EUR" },
        },
      ]),
      transaction("2026-01-03", "buy-usd", [
        {
          account: "Assets:Broker",
          units: { number: "1", currency: "QALOT" },
          cost: {
            number: { kind: "per_unit", value: "100" },
            currency: "USD",
            date: "2026-01-03",
            label,
          },
        },
        {
          account: "Assets:Cash",
          units: { number: "-100", currency: "USD" },
        },
      ]),
      transaction(
        "2026-01-04",
        "sell-usd",
        inferredUsd
          ? [
              {
                account: "Assets:Broker",
                units: { number: "-1", currency: "QALOT" },
                cost: {
                  number: { kind: "per_unit", value: "100" },
                  currency: "USD",
                  date: "2026-01-03",
                  label,
                },
                price: { number: "110", currency: "USD" },
              },
              {
                account: "Assets:Cash",
                units: { number: "110", currency: "USD" },
              },
              {
                account: "Income:Gains",
                units: { number: "-10", currency: "USD" },
              },
            ]
          : [
              {
                account: "Assets:Broker",
                units: { number: "-1", currency: "QALOT" },
                cost: {
                  number: { kind: "per_unit", value: "100" },
                  currency: "EUR",
                  date: "2026-01-02",
                  label,
                },
                price: { number: "110", currency: "USD" },
              },
              {
                account: "Assets:Cash",
                units: { number: "110", currency: "USD" },
              },
              {
                account: "Income:Gains",
                units: { number: "100", currency: "EUR" },
              },
              {
                account: "Income:Gains",
                units: { number: "-110", currency: "USD" },
              },
            ],
      ),
    ];
  }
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

describe("cost-currency inference with quoted brace/escape lot labels (w31-routine/583)", () => {
  const braceLedger = (rawLabel: string) =>
    [
      '2026-01-01 open Assets:Broker "FIFO"',
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Income:Gains",
      '2026-01-02 * "buy-eur"',
      `  Assets:Broker  1 QALOT {100 EUR, "${rawLabel}"}`,
      "  Assets:Cash  -100 EUR",
      '2026-01-03 * "buy-usd"',
      `  Assets:Broker  1 QALOT {100 USD, "${rawLabel}"}`,
      "  Assets:Cash  -100 USD",
      '2026-01-04 * "sell-usd"',
      `  Assets:Broker  -1 QALOT {"${rawLabel}"} @ 110 USD`,
      "  Assets:Cash  110 USD",
      "  Income:Gains",
      "",
    ].join("\n");

  it.each([
    ["LOT}1", "LOT}1"],
    ["a{b", "a{b"],
    ["a{LOT", "a{LOT"],
    ['a\\"}b', 'a"}b'],
    ['LOT\\"}1', 'LOT"}1'],
  ])(
    'sells the USD lot and books Income:Gains -10 USD for label "%s" in snapshot and BQL',
    async (rawLabel, decodedLabel) => {
      const source = braceLedger(rawLabel);
      const snapshot = await parseLedgerFilesInProcess(
        { "main.bean": source },
        "main.bean",
      );
      expect(snapshot.errors).toEqual([]);
      expect(snapshot.valid).toBe(true);
      const sell = snapshot.directives.find(
        (d) => d.type === "transaction" && d.narration === "sell-usd",
      ) as Extract<DirectiveJson, { type: "transaction" }>;
      expect(sell.postings[0]?.cost).toEqual({
        number: { kind: "per_unit", value: "100" },
        currency: "USD",
        date: "2026-01-03",
        label: decodedLabel,
      });
      expect(sell.postings.filter((p) => p.account === "Income:Gains")).toEqual(
        [
          {
            account: "Income:Gains",
            units: { number: "-10", currency: "USD" },
          },
        ],
      );

      await queryLedgerFilesResultInProcess(
        { "main.bean": source },
        "main.bean",
        "SELECT account, sum(position) GROUP BY account",
      );
      expect(queried).toHaveLength(1);
      expect(queried[0]).toContain(
        `  Assets:Broker  -1 QALOT {USD, "${rawLabel}"} @ 110 USD`,
      );
      expect(queried[0]!.split("\n")).toHaveLength(source.split("\n").length);
    },
  );
});
