import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * w31-routine/204: stock books every transaction before any plugin runs, and a group
 * of postings that fails to book is gone from the entry, so its checking
 * plugins never read a refused sale. The ledger's plugin checks read it
 * whole: under `onecommodity` a sale of a ticker the account never held added
 * `More than one currency`, and under `nounused` an account named only by
 * that sale was not reported unused. The engine is stubbed with the booked
 * stream it returns (WASM-free); the expected errors are bean-check 3.2.3's.
 */
const SALE = "sale of a ticker never bought";

const source = (plugins: string[]) =>
  [
    ...plugins.map((plugin) => `plugin "beancount.plugins.${plugin}"`),
    '2026-11-01 open Assets:Broker "FIFO"',
    "2026-11-01 open Assets:Cash",
    "2026-11-01 open Income:Gains",
    "",
    '2026-11-02 * "buy"',
    "  Assets:Broker  5 QARXV {10 USD}",
    "  Assets:Cash  -50 USD",
    "",
    `2026-11-03 * "${SALE}"`,
    "  Assets:Broker  -2 QARXW {} @ 12 USD",
    "  Assets:Cash  24 USD",
    "  Income:Gains",
    "",
  ].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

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
const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2026-11-01",
  account,
  currencies: [],
  ...(booking === undefined ? {} : { booking }),
});

/**
 * What the engine books: the sale half booked, as it keeps a failed one. New
 * objects each run, as the engine's are, so no mark carries over.
 */
const booked = (): DirectiveJson[] => [
  open("Assets:Broker", "FIFO"),
  open("Assets:Cash"),
  open("Income:Gains"),
  transaction("2026-11-02", "buy", [
    {
      account: "Assets:Broker",
      units: { number: "5", currency: "QARXV" },
      cost: {
        number: { kind: "per_unit", value: "10" },
        currency: "USD",
        date: "2026-11-02",
      },
    },
    { account: "Assets:Cash", units: { number: "-50", currency: "USD" } },
  ]),
  transaction("2026-11-03", SALE, [
    {
      account: "Assets:Broker",
      units: { number: "-2", currency: "QARXW" },
      cost: { currency: "USD" },
      price: { number: "12", currency: "USD" },
    },
    { account: "Assets:Cash", units: { number: "24", currency: "USD" } },
    { account: "Income:Gains" },
  ]),
];

const INTERPOLATION = `interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2026-11-03, "${SALE}")`;

const engineError = (
  code: string,
  phase: string,
  message: string,
): BeancountError => ({
  message,
  code,
  phase,
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});

/** The engine's errors: the sale it cannot book, and its own onecommodity. */
function engineErrors(text: string): BeancountError[] {
  return [
    engineError("BOOK", "book", INTERPOLATION),
    ...(text.includes("onecommodity")
      ? [
          engineError(
            "PLUGIN",
            "plugin",
            "Account 'Assets:Broker' uses multiple currencies: QARXV and QARXW",
          ),
        ]
      : []),
  ];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        const errors = engineErrors(files[entryPoint]!);
        const directives = booked();
        return {
          isValid: () => false,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: ["USD"] }) as LedgerOptions,
          getDirectives: () => directives,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";
import { isUnbookedDirective } from "@/foundation/rustledger/plugins/provenance";

beforeEach(() => {
  clearLedgerSnapshotCache();
});

const parse = async (plugins: string[]) => {
  const snapshot = await parseLedgerFilesInProcess(
    { "main.bean": source(plugins) },
    "main.bean",
  );
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    unbooked: snapshot.directives
      .filter(isUnbookedDirective)
      .map((directive) => (directive as { narration?: string }).narration),
  };
};

describe("the checking plugins over a transaction that failed to book", () => {
  it("onecommodity reads no currency from it", async () => {
    expect(await parse(["onecommodity"])).toEqual({
      errors: [[10, INTERPOLATION]],
      unbooked: [SALE],
    });
  });

  it("nounused counts no account named by it alone", async () => {
    expect(await parse(["nounused"])).toEqual({
      errors: [
        [10, INTERPOLATION],
        [4, "Unused account 'Income:Gains'"],
      ],
      unbooked: [SALE],
    });
  });

  it("pedantic's checks read none of it", async () => {
    // No `More than one currency`, and no commodity directive missing for
    // QARXW, which only the refused sale names.
    const { errors } = await parse(["pedantic"]);
    expect(errors).toEqual([
      [10, INTERPOLATION],
      [4, "Unused account 'Income:Gains'"],
      [null, "Missing Commodity directive for 'QARXV' in 'Assets:Broker'"],
      [null, "Missing Commodity directive for 'USD' in 'Assets:Broker'"],
    ]);
  });
});
