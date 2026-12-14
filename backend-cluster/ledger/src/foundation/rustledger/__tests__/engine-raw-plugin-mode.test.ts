/**
 * Wiring test (w21/656, w31-routine/371): `option "plugin_processing_mode" "raw"` runs
 * only the plugins a ledger declares, Beancount's own documents, pad and
 * balance steps (`beancount.ops.*`) among them, but the engine accepts the
 * option and runs all three. The live WASM parse needs
 * `--experimental-vm-modules` (see `loader.ts`), so the loader is stubbed with
 * what rustledger 0.24 returns for the source it is handed: with the pad, its
 * padding, the failed balance it leaves and a pad error; with the pad
 * blanked, the two balances that fail without it; and a document file it
 * cannot find. The live
 * run, against stock bean-check 3.2.3, is `scripts/raw-plugin-steps.ts`.
 */
const wasmError = (code: string, message: string, line: number) => ({
  message,
  code,
  phase: "validate",
  hint: null,
  file: "main.bean",
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const PAD_LINE = /^2020-01-01 pad /mu;
const DOCUMENT_LINE = /^2020-01-05 document /mu;
const OPEN = {
  type: "open",
  date: "2020-01-01",
  account: "Assets:Bank",
  currencies: [],
  booking: null,
  meta: {},
};
const PAD = {
  type: "pad",
  date: "2020-01-01",
  account: "Assets:Bank",
  source_account: "Equity:Open",
  meta: {},
};
const DOCUMENT = {
  type: "document",
  date: "2020-01-05",
  account: "Assets:Bank",
  path: "missing.pdf",
  meta: {},
};
const PADDING = {
  type: "transaction",
  date: "2020-01-01",
  flag: "P",
  payee: null,
  narration: "(Padding inserted for Balance of 100 USD)",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Bank", units: { number: "100", currency: "USD" } },
    { account: "Equity:Open", units: { number: "-100", currency: "USD" } },
  ],
  meta: {},
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        const source = Object.values(files).join("\n");
        const padded = PAD_LINE.test(source);
        const documented = DOCUMENT_LINE.test(source);
        const errors = [
          ...(padded
            ? [
                wasmError(
                  "E2001",
                  "Balance failed for Assets:Bank: expected 90 USD, got 88 USD",
                  21,
                ),
                wasmError("E2004", "Multiple pad directives", 4),
              ]
            : [
                wasmError(
                  "E2001",
                  "Balance failed for Assets:Bank: expected 100 USD, got 0 USD",
                  20,
                ),
                wasmError(
                  "E2001",
                  "Balance failed for Assets:Bank: expected 90 USD, got -12 USD",
                  21,
                ),
              ]),
          ...(documented
            ? [wasmError("E8001", "Document file not found: missing.pdf", 5)]
            : []),
          wasmError("E1001", "Account Assets:Nope was never opened", 22),
        ];
        const directives = [
          OPEN,
          ...(padded ? [PAD] : []),
          ...(documented ? [DOCUMENT] : []),
        ];
        return {
          isValid: () => false,
          getErrors: () => errors,
          getOptions: () => ({ title: null, operating_currencies: [] }),
          getDirectives: () => [],
          expandPads: () => ({
            directives,
            padding_transactions: padded ? [PADDING] : [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

const RAW = 'option "plugin_processing_mode" "raw"';
const plugins = (...names: string[]) =>
  names.map((name) => `plugin "beancount.ops.${name}"`);

/** A statement under `option "documents" "docs"`, which discovery finds. */
const STATEMENT = ["main.bean", "docs/Assets/Bank/2020-01-03.stmt.pdf"];

/** The pad line is line 4 in every ledger, so the stub's lines stay put. */
const parse = async (header: string[], repoPaths = STATEMENT) => {
  const lines = [...header, "", "", ""].slice(0, 3);
  const snapshot = await parseLedgerFilesInProcess(
    {
      "main.bean": [
        ...lines,
        "2020-01-01 pad Assets:Bank Equity:Open",
        '2020-01-05 document Assets:Bank "missing.pdf"',
        'option "documents" "docs"',
        "",
      ].join("\n"),
    },
    "main.bean",
    { repoPaths },
  );
  return {
    types: snapshot.directives.map((directive) => directive.type),
    errors: snapshot.errors.map(
      (error) => `${error.code}:${error.line} ${error.message}`,
    ),
  };
};

const PADDED_FAILURE =
  "E2001:21 Balance failed for Assets:Bank: expected 90 USD, got 88 USD";
const PAD_ERROR = "E2004:4 Multiple pad directives";
const FILE_NOT_FOUND = "E8001:5 Document file not found: missing.pdf";
const UNPADDED_FAILURES = [
  "E2001:20 Balance failed for Assets:Bank: expected 100 USD, got 0 USD",
  "E2001:21 Balance failed for Assets:Bank: expected 90 USD, got -12 USD",
];
const NEVER_OPENED = "E1001:22 Account Assets:Nope was never opened";

/** What every ledger reads in the default mode, the statement found. */
const DEFAULT = {
  types: ["open", "pad", "transaction", "document", "document"],
  errors: [PADDED_FAILURE, PAD_ERROR, FILE_NOT_FOUND, NEVER_OPENED],
};

describe("parseLedgerFilesInProcess with raw plugin processing", () => {
  beforeEach(() => clearLedgerSnapshotCache());

  it("inserts no padding and checks no balance, but still validates", async () => {
    expect(await parse([RAW])).toEqual({
      types: ["open", "pad", "document"],
      errors: [NEVER_OPENED],
    });
  });

  it("keeps every step in the default mode", async () => {
    expect(await parse([])).toEqual(DEFAULT);
  });

  // w31-routine/371: stock 3.2.3 imports and runs `beancount.ops.*`, so naming them
  // is how a raw-mode ledger turns its padding and balance checks back on.
  it("pads and checks balances again when the ledger names both steps", async () => {
    expect(await parse([RAW, ...plugins("pad", "balance")])).toEqual({
      types: ["open", "pad", "transaction", "document"],
      errors: [PADDED_FAILURE, PAD_ERROR, NEVER_OPENED],
    });
  });

  it("pads without checking a balance when only the pad step is named", async () => {
    expect(await parse([RAW, ...plugins("pad")])).toEqual({
      types: ["open", "pad", "transaction", "document"],
      errors: [PAD_ERROR, NEVER_OPENED],
    });
  });

  it("checks every balance with no padding when only the balance step is named", async () => {
    expect(await parse([RAW, ...plugins("balance")])).toEqual({
      types: ["open", "pad", "document"],
      errors: [NEVER_OPENED, ...UNPADDED_FAILURES],
    });
  });

  it("checks balances before padding when the balance step is named first", async () => {
    expect(await parse([RAW, ...plugins("balance", "pad")])).toEqual({
      types: ["open", "pad", "transaction", "document"],
      errors: [PAD_ERROR, NEVER_OPENED, ...UNPADDED_FAILURES],
    });
  });

  // Stock runs a named step a second time in the default mode; the parse
  // runs it once, and reads the line clean.
  it("reads a named step clean in the default mode", async () => {
    for (const named of [
      ["pad"],
      ["balance"],
      ["pad", "balance"],
      ["documents"],
    ]) {
      expect(await parse(plugins(...named))).toEqual(DEFAULT);
    }
  });

  it("finds no statement and checks no file without the documents step", async () => {
    expect(await parse([RAW, ...plugins("pad", "balance")])).toEqual({
      types: ["open", "pad", "transaction", "document"],
      errors: [PADDED_FAILURE, PAD_ERROR, NEVER_OPENED],
    });
  });

  it("finds statements and checks files when the ledger names the step", async () => {
    expect(await parse([RAW, ...plugins("documents")])).toEqual({
      types: ["open", "pad", "document", "document"],
      errors: [FILE_NOT_FOUND, NEVER_OPENED],
    });
  });

  it("reports a missing document root only when the step runs", async () => {
    const missingRoot = "E7006:6 Document root 'docs' does not exist";
    const errors = async (header: string[]) =>
      (await parse(header, ["main.bean"])).errors;
    expect(await errors([RAW])).not.toContain(missingRoot);
    expect(await errors([RAW, ...plugins("documents")])).toContain(missingRoot);
    expect(await errors([])).toContain(missingRoot);
  });

  // w31-routine/555: no-space and escaped option spellings enable raw mode;
  // an option swallowed by a stray-quote or tag-line string does not.
  it.each([
    ["no-space option", 'option"plugin_processing_mode""raw"'],
    ["escaped option name", 'option "plugin_\\processing_mode" "raw"'],
    ["escaped option value", 'option "plugin_processing_mode" "ra\\w"'],
  ])("enables raw mode for %s", async (_label, line) => {
    expect(await parse([line])).toEqual({
      types: ["open", "pad", "document"],
      errors: [NEVER_OPENED],
    });
  });

  it("keeps default steps when raw mode is swallowed by a stray-quote note", async () => {
    const result = await parse([
      '2020-01-01 note Assets:Bank "Start',
      RAW,
      'end"',
    ]);
    expect(result.types).toEqual(DEFAULT.types);
    expect(result.errors).toEqual(expect.arrayContaining(DEFAULT.errors));
  });

  it("keeps default steps when raw mode is swallowed by a tag-line runaway string", async () => {
    const result = await parse(['#NOTE bought a 27" monitor', RAW]);
    expect(result.types).toEqual(DEFAULT.types);
    expect(result.errors).toEqual(expect.arrayContaining(DEFAULT.errors));
  });
});
