import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/179): the stream a ledger with a `pad` is queried over
 * keeps a quoted number- or date-shaped metadata value quoted and an empty
 * payee `""`. The engine's wire flattens Number and Date metadata to text, so
 * the re-rendered `ref: "00123"` was written `ref: 00123` and BQL read the
 * number 123, and `* "" "Rent"` was written `* "Rent"` with a NULL payee. The
 * live check is the `meta-literals` pair in the BQL oracle; here the loader is
 * stubbed and the text each query ran against is recorded.
 */
const queried: string[] = [];
let directives: DirectiveJson[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => directives,
        expandPads: () => ({
          directives,
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => directives.length,
        query: () => {
          queried.push(files[entryPoint] ?? "");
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
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

const PAD =
  "2026-09-02 open Assets:Padded USD\n" +
  "2026-09-02 pad Assets:Padded Equity:Opening\n" +
  "2026-09-03 balance Assets:Padded 1.00 USD\n";

const SOURCE =
  '2026-08-30 * "" "quoted probe"\n' +
  '  ref: "00123"\n' +
  '  due: "2025-03-01"\n' +
  "  months: 3\n" +
  "  Assets:Cash  -1.00 USD\n" +
  '    po: "0007"\n' +
  "  Expenses:Food  1.00 USD\n\n" +
  '2026-08-31 * "bare probe"\n' +
  "  ref: 00123\n" +
  "  Assets:Cash  -1.00 USD\n" +
  "  Expenses:Food  1.00 USD\n";

/** What the engine's parse of SOURCE returns: every value is text. */
const PARSED: DirectiveJson[] = [
  {
    type: "transaction",
    date: "2026-08-30",
    flag: "*",
    payee: "",
    narration: "quoted probe",
    tags: [],
    links: [],
    meta: { ref: "00123", due: "2025-03-01", months: "3" },
    postings: [
      {
        account: "Assets:Cash",
        units: { number: "-1.00", currency: "USD" },
        meta: { po: "0007" },
      },
      { account: "Expenses:Food", units: { number: "1.00", currency: "USD" } },
    ],
  } as DirectiveJson,
  {
    type: "transaction",
    date: "2026-08-31",
    flag: "*",
    narration: "bare probe",
    tags: [],
    links: [],
    // The engine reads the bare `00123` as the number 123.
    meta: { ref: "123" },
    postings: [
      {
        account: "Assets:Cash",
        units: { number: "-1.00", currency: "USD" },
      },
      { account: "Expenses:Food", units: { number: "1.00", currency: "USD" } },
    ],
  } as DirectiveJson,
];

async function streamFor(source: string): Promise<string> {
  await queryLedgerFilesResultInProcess(
    { "main.bean": source },
    "main.bean",
    "SELECT 1",
  );
  expect(queried).toHaveLength(1);
  return queried[0]!;
}

describe("queryLedgerFilesResultInProcess and metadata types", () => {
  beforeEach(() => {
    queried.length = 0;
    directives = PARSED;
    clearLedgerSnapshotCache();
  });

  it("keeps a quoted number or date a string in the stream of a pad ledger", async () => {
    const stream = await streamFor(`${SOURCE}\n${PAD}`);
    expect(stream).toContain('  ref: "00123"\n');
    expect(stream).toContain('  due: "2025-03-01"\n');
    expect(stream).toContain('    po: "0007"\n');
  });

  it("keeps a bare number or date bare", async () => {
    const stream = await streamFor(`${SOURCE}\n${PAD}`);
    expect(stream).toContain("  months: 3\n");
    expect(stream).toContain("  ref: 123\n");
  });

  it('writes an empty payee as ""', async () => {
    const stream = await streamFor(`${SOURCE}\n${PAD}`);
    expect(stream).toContain('2026-08-30 * "" "quoted probe"\n');
    expect(stream).toContain('2026-08-31 * "bare probe"\n');
  });

  it("builds the stream again when the ledger changes", async () => {
    await streamFor(`${SOURCE}\n${PAD}`);
    directives = PARSED.slice(1);
    queried.length = 0;
    const stream = await streamFor(`${SOURCE.split("\n\n")[1]}\n${PAD}`);
    expect(stream).not.toContain("quoted probe");
    expect(stream).toContain("  ref: 123\n");
  });

  it("queries the files as written when there is nothing to re-render", async () => {
    expect(await streamFor(SOURCE)).toBe(SOURCE);
  });

  // w31-routine/565: escaped quoted metadata and indented/recovered pushmeta stay quoted.
  it("keeps escaped quoted metadata and indented/recovered pushmeta quoted in the pad stream", async () => {
    directives = [
      {
        type: "transaction",
        date: "2026-08-30",
        flag: "*",
        narration: "escaped",
        tags: [],
        links: [],
        meta: {
          esc_ref: "00123",
          lead_ref: "00123",
          esc_date: "2026-03-01",
          ind_ref: "00456",
          rec_ref: "00789",
        },
        postings: [
          {
            account: "Assets:Cash",
            units: { number: "-1.00", currency: "USD" },
            meta: { po: "0007" },
          },
          {
            account: "Expenses:Food",
            units: { number: "1.00", currency: "USD" },
          },
        ],
      } as DirectiveJson,
    ];
    const source = [
      '  pushmeta ind_ref: "00456"',
      '// pushmeta rec_ref: "00789"',
      '2026-08-30 * "escaped"',
      '  esc_ref: "001\\23"',
      '  lead_ref: "\\00123"',
      '  esc_date: "2026-03-\\01"',
      "  Assets:Cash  -1.00 USD",
      '    po: "000\\7"',
      "  Expenses:Food  1.00 USD",
      "",
      "  popmeta ind_ref:",
      "// popmeta rec_ref:",
      PAD,
    ].join("\n");
    const stream = await streamFor(source);
    expect(stream).toContain('  esc_ref: "00123"\n');
    expect(stream).toContain('  lead_ref: "00123"\n');
    expect(stream).toContain('  esc_date: "2026-03-01"\n');
    expect(stream).toContain('  ind_ref: "00456"\n');
    expect(stream).toContain('  rec_ref: "00789"\n');
    expect(stream).toContain('    po: "0007"\n');
  });
});
