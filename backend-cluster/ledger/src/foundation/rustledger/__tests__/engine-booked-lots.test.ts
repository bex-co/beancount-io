import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/333): the parse lists a sale's lots at the units and in the
 * order stock books them, keeps the entry ID the source details know the sale
 * by, and BQL then runs over the materialized stream. Every other ledger is
 * queried as written. The loader is stubbed to book the note's repro as
 * rustledger 0.24.0 does (WASM-free); the live check is
 * `scripts/stock-lot-order.ts`.
 */
const queriedEntryPoints: string[] = [];
/** Whether the stubbed engine books the repro's sale, or a FIFO one. */
let mockStrict = true;

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

function mockStream(): DirectiveJson[] {
  const open = (account: string, booking?: string) => ({
    type: "open",
    date: "2026-09-01",
    account,
    currencies: [],
    ...(booking === undefined ? {} : { booking }),
  });
  const lot = (
    account: string,
    number: string,
    cost: string,
    date: string,
  ) => ({
    account,
    units: { number, currency: "QAR" },
    cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
  });
  const usd = (account: string, number: string) => ({
    account,
    units: { number, currency: "USD" },
  });
  const transaction = (
    date: string,
    narration: string,
    postings: unknown[],
  ) => ({
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings,
  });
  if (!mockStrict) {
    return [
      open("Assets:Broker", "FIFO"),
      open("Assets:Cash"),
      transaction("2026-09-02", "buy", [
        lot("Assets:Broker", "1", "100", "2026-09-02"),
        usd("Assets:Cash", "-100"),
      ]),
      transaction("2026-09-03", "buy", [
        lot("Assets:Broker", "2", "110", "2026-09-03"),
        usd("Assets:Cash", "-220"),
      ]),
      transaction("2026-09-10", "sell all", [
        lot("Assets:Broker", "-1", "100", "2026-09-02"),
        lot("Assets:Broker", "-2", "110", "2026-09-03"),
        usd("Assets:Cash", "320"),
      ]),
    ] as DirectiveJson[];
  }
  return [
    open("Assets:Broker", "STRICT"),
    open("Assets:Other"),
    open("Assets:Cash"),
    transaction("2026-09-02", "buy", [
      lot("Assets:Other", "1", "100", "2026-09-02"),
      usd("Assets:Cash", "-100"),
    ]),
    transaction("2026-09-03", "buy", [
      lot("Assets:Broker", "2", "110", "2026-09-03"),
      usd("Assets:Cash", "-220"),
    ]),
    transaction("2026-09-04", "transfer", [
      lot("Assets:Other", "-1", "100", "2026-09-02"),
      lot("Assets:Broker", "1", "100", "2026-09-02"),
    ]),
    transaction("2026-09-10", "sell all", [
      lot("Assets:Broker", "-1", "100", "2026-09-02"),
      lot("Assets:Broker", "-2.0", "110", "2026-09-03"),
      usd("Assets:Cash", "320.0"),
    ]),
  ] as DirectiveJson[];
}

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (_files: unknown, entryPoint: string) => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: mockStream,
        expandPads: () => ({
          directives: mockStream(),
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => mockStream().length,
        query: () => {
          queriedEntryPoints.push(entryPoint);
          return { columns: ["value"], rows: [["1"]], errors: [] };
        },
        free: () => undefined,
      }),
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";
import { buildEntryIdMap } from "@/foundation/rustledger/entry-hash";

const MATERIALIZED = "__plugin_transformed__.bean";
const AS_WRITTEN = "main.bean";

const REPRO = `2026-09-01 open Assets:Broker "STRICT"
2026-09-01 open Assets:Other
2026-09-01 open Assets:Cash

2026-09-02 * "buy"
  Assets:Other  1 QAR {100 USD, 2026-09-02}
  Assets:Cash  -100 USD

2026-09-03 * "buy"
  Assets:Broker  2 QAR {110 USD, 2026-09-03}
  Assets:Cash  -220 USD

2026-09-04 * "transfer"
  Assets:Other  -1 QAR {100 USD, 2026-09-02}
  Assets:Broker  1 QAR {100 USD, 2026-09-02}

2026-09-10 * "sell all"
  Assets:Broker  -3.0 QAR {}
  Assets:Cash  320.0 USD
`;

/** The same trades with one scale and each lot dated by its day. */
const FIFO = `2026-09-01 open Assets:Broker "FIFO"
2026-09-01 open Assets:Cash

2026-09-02 * "buy"
  Assets:Broker  1 QAR {100 USD}
  Assets:Cash  -100 USD

2026-09-03 * "buy"
  Assets:Broker  2 QAR {110 USD}
  Assets:Cash  -220 USD

2026-09-10 * "sell all"
  Assets:Broker  -3 QAR {}
  Assets:Cash  320 USD
`;

const sale = (directives: readonly DirectiveJson[]) =>
  directives.find(
    (directive) =>
      directive.type === "transaction" && directive.narration === "sell all",
  ) as Transaction;

describe("the parse and BQL over a sale stock books otherwise (w31-routine/333)", () => {
  beforeEach(() => {
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
  });

  it("lists the sale's lots as stock books them and keeps the source's entry ID", async () => {
    mockStrict = true;
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": REPRO },
      "main.bean",
    );
    expect(snapshot.rebookedLots).toBe(true);
    expect(
      sale(snapshot.directives).postings.map(
        ({ units }) => `${units!.number} ${units!.currency}`,
      ),
    ).toEqual(["-2 QAR", "-1 QAR", "320.0 USD"]);
    // The source details key the sale by what the engine booked; the public
    // ID hashes stock's units, and the provenance maps one to the other.
    const engine = mockStream();
    const sourceId = buildEntryIdMap(engine).get(sale(engine));
    const at = snapshot.directives.indexOf(sale(snapshot.directives));
    expect(snapshot.sourceIds?.[at]).toBe(sourceId);
    expect(
      buildEntryIdMap(snapshot.directives).get(sale(snapshot.directives)),
    ).not.toBe(sourceId);
  });

  it("queries the materialized stream", async () => {
    mockStrict = true;
    await queryLedgerFilesResultInProcess(
      { "main.bean": REPRO },
      "main.bean",
      "SELECT 1",
    );
    expect(queriedEntryPoints).toEqual([MATERIALIZED]);
  });

  it("queries the files as written where the engine books as stock does", async () => {
    mockStrict = false;
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": FIFO },
      "main.bean",
    );
    expect(snapshot.rebookedLots).toBeUndefined();
    expect(snapshot.sourceIds).toBeUndefined();
    await queryLedgerFilesResultInProcess(
      { "main.bean": FIFO },
      "main.bean",
      "SELECT 1",
    );
    expect(queriedEntryPoints).toEqual([AS_WRITTEN]);
  });

  // w31-routine/578: uniform-scale ledgers whose lot cost or header date is
  // written unpadded, extended, BOM-prefixed, or indented still query the
  // materialized stream, while same-day spellings keep the fast path.
  it.each([
    [
      "unpadded cost date",
      REPRO.replace("-3.0 QAR", "-3 QAR")
        .replaceAll("2026-09-03}", "2026-9-3}")
        .replaceAll("2026-09-02}", "2026-9-2}"),
    ],
    [
      "unpadded slash cost date",
      REPRO.replace("-3.0 QAR", "-3 QAR")
        .replaceAll("2026-09-03}", "2026/9/3}")
        .replaceAll("2026-09-02}", "2026/9/2}"),
    ],
    [
      "extended zero-padded cost date",
      REPRO.replace("-3.0 QAR", "-3 QAR")
        .replaceAll("2026-09-03}", "02026-09-03}")
        .replaceAll("2026-09-02}", "2026-009-002}"),
    ],
    [
      "unpadded buy header after earlier same-day directive",
      `2026-09-01 open Assets:Broker "STRICT"
2026-09-01 open Assets:Other
2026-09-01 open Assets:Cash

2026-09-03 * "buy"
  Assets:Broker  2 QAR {110 USD, 2026-09-03}
  Assets:Cash  -220 USD

2026-09-02 * "buy"
  Assets:Other  1 QAR {100 USD, 2026-09-02}
  Assets:Cash  -100 USD

2026-9-4 * "transfer"
  Assets:Other  -1 QAR {100 USD, 2026-09-02}
  Assets:Broker  1 QAR {100 USD, 2026-09-02}

2026-09-10 * "sell all"
  Assets:Broker  -3 QAR {}
  Assets:Cash  320 USD
`,
    ],
    [
      "indented buy header after earlier same-day directive",
      `2026-09-01 open Assets:Broker "STRICT"
2026-09-01 open Assets:Other
2026-09-01 open Assets:Cash

2026-09-03 * "buy"
  Assets:Broker  2 QAR {110 USD, 2026-09-03}
  Assets:Cash  -220 USD

2026-09-02 * "buy"
  Assets:Other  1 QAR {100 USD, 2026-09-02}
  Assets:Cash  -100 USD

  2026-09-04 * "transfer"
  Assets:Other  -1 QAR {100 USD, 2026-09-02}
  Assets:Broker  1 QAR {100 USD, 2026-09-02}

2026-09-10 * "sell all"
  Assets:Broker  -3 QAR {}
  Assets:Cash  320 USD
`,
    ],
    [
      "BOM-prefixed buy header with unpadded cost date",
      `\uFEFF2026-09-04 * "transfer"
  Assets:Other  -1 QAR {100 USD, 2026-9-2}
  Assets:Broker  1 QAR {100 USD, 2026-9-2}

2026-09-01 open Assets:Broker "STRICT"
2026-09-01 open Assets:Other
2026-09-01 open Assets:Cash

2026-09-02 * "buy"
  Assets:Other  1 QAR {100 USD, 2026-9-2}
  Assets:Cash  -100 USD

2026-09-03 * "buy"
  Assets:Broker  2 QAR {110 USD, 2026-9-3}
  Assets:Cash  -220 USD

2026-09-10 * "sell all"
  Assets:Broker  -3 QAR {}
  Assets:Cash  320 USD
`,
    ],
  ])(
    "queries the materialized stream for %s (w31-routine/578)",
    async (_label, source) => {
      mockStrict = true;
      await queryLedgerFilesResultInProcess(
        { "main.bean": source },
        "main.bean",
        "SELECT 1",
      );
      expect(queriedEntryPoints).toEqual([MATERIALIZED]);
    },
  );

  it("keeps the as-written fast path for same-day unpadded and extended cost dates (w31-routine/578)", async () => {
    mockStrict = false;
    const sameDay = `2026-09-01 open Assets:Broker "FIFO"
2026-09-01 open Assets:Cash

2026-09-02 * "buy"
  Assets:Broker  1 QAR {100 USD, 2026-9-2}
  Assets:Cash  -100 USD

2026-9-3 * "buy"
  Assets:Broker  2 QAR {110 USD, 02026-009-003}
  Assets:Cash  -220 USD

2026-09-10 * "sell all"
  Assets:Broker  -3 QAR {}
  Assets:Cash  320 USD
`;
    await queryLedgerFilesResultInProcess(
      { "main.bean": sameDay },
      "main.bean",
      "SELECT 1",
    );
    expect(queriedEntryPoints).toEqual([AS_WRITTEN]);
  });
});
