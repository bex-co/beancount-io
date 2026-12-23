import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * Wiring test for `parseLedgerFiles`' fava-plugin handling. The live WASM parse
 * needs `--experimental-vm-modules` (unavailable under the default jest run — see
 * `loader.ts`), so the real end-to-end path is covered by
 * `scripts/verify-rustledger.ts`. Here we stub the WASM loader to a fake ledger
 * whose `getDirectives()` returns canned "parsed" directives, and assert the
 * orchestration: the `fava.plugins.*` line is stripped before parse, the TS
 * plugin transform runs on the parsed stream, unsupported plugins produce a
 * `TS_PLUGIN_SKIPPED` error, and `directiveCount` reflects the transformed
 * stream.
 */

let parsedDirectives: DirectiveJson[] = [];
let filesSeenByWasm: Record<string, string> = {};
let rawFilesSeenByWasm: Record<string, string> = {};
let rawErrors: BeancountError[] = [];
let transformedErrors: BeancountError[] = [];
let rawPaddingTransactions: DirectiveJson[] = [];
let transformedPaddingTransactions: DirectiveJson[] = [];
let queryCalls = 0;
let locatedParseErrors: BeancountError[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => locatedParseErrors,
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        filesSeenByWasm = files;
        const materialized = "__plugin_transformed__.bean" in files;
        const sourceProbe = Object.values(files).some((source) =>
          source.includes("bcio_source_probe"),
        );
        const probeKey = /\b(bcio_source_probe\w*):/u.exec(
          Object.values(files).join("\n"),
        )?.[1];
        if (!materialized) rawFilesSeenByWasm = files;
        const currentDirectives = () =>
          sourceProbe && probeKey
            ? parsedDirectives.map((directive, index) => ({
                ...directive,
                meta: {
                  ...(directive.meta ?? {}),
                  [probeKey]: String(index),
                },
              }))
            : parsedDirectives;
        return {
          isValid: () =>
            !(materialized ? transformedErrors : rawErrors).some(
              (error) => error.severity === "error",
            ),
          getErrors: () => (materialized ? transformedErrors : rawErrors),
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: currentDirectives,
          expandPads: () => ({
            directives: currentDirectives(),
            padding_transactions: materialized
              ? transformedPaddingTransactions
              : rawPaddingTransactions,
            errors: [],
          }),
          directiveCount: () => parsedDirectives.length,
          query: () => {
            queryCalls += 1;
            return {
              columns: ["source"],
              rows: [[Object.values(files).join("\n")]],
              errors: [],
            };
          },
          free: () => undefined,
        };
      },
    },
  }),
}));

// Imported AFTER the mock so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { filterUsesSourceLocations } from "@/foundation/rustledger/directive-filter";
import * as sourceSlice from "@/foundation/rustledger/source-slice";

const amortizeTxn: DirectiveJson = {
  type: "transaction",
  date: "2017-06-01",
  flag: "*",
  narration: "Amortize car insurance",
  tags: [],
  links: [],
  meta: { amortize_months: "3" },
  postings: [
    {
      account: "Assets:Prepaid-Expenses",
      units: { number: "-600.00", currency: "USD" },
    },
    { account: "Expenses:Insurance:Auto" },
  ],
} as DirectiveJson;

const forecastTxn: Extract<DirectiveJson, { type: "transaction" }> = {
  type: "transaction",
  date: "2014-03-08",
  flag: "#",
  narration: "Electricity bill [MONTHLY REPEAT 3 TIMES]",
  tags: [],
  links: [],
  postings: [
    {
      account: "Expenses:Electricity",
      units: { number: "50.10", currency: "USD" },
    },
    {
      account: "Assets:Checking",
      units: { number: "-50.10", currency: "USD" },
    },
  ],
};

const openCash: DirectiveJson = {
  type: "open",
  date: "2017-01-01",
  account: "Assets:Cash",
  currencies: [],
} as DirectiveJson;

const openEquity: DirectiveJson = {
  type: "open",
  date: "2017-01-01",
  account: "Equity:Opening",
  currencies: [],
} as DirectiveJson;

const padCash: DirectiveJson = {
  type: "pad",
  date: "2017-01-02",
  account: "Assets:Cash",
  source_account: "Equity:Opening",
} as DirectiveJson;

const balanceCash: DirectiveJson = {
  type: "balance",
  date: "2017-01-03",
  account: "Assets:Cash",
  amount: { number: "100", currency: "USD" },
} as DirectiveJson;

const paddingCash: DirectiveJson = {
  type: "transaction",
  date: "2017-01-02",
  flag: "P",
  narration: "(Padding inserted for Balance of 100 USD for difference 100 USD)",
  tags: [],
  links: [],
  postings: [
    {
      account: "Assets:Cash",
      units: { number: "100", currency: "USD" },
    },
    {
      account: "Equity:Opening",
      units: { number: "-100", currency: "USD" },
    },
  ],
} as DirectiveJson;

beforeEach(() => {
  parsedDirectives = [];
  filesSeenByWasm = {};
  rawFilesSeenByWasm = {};
  rawErrors = [];
  transformedErrors = [];
  rawPaddingTransactions = [];
  transformedPaddingTransactions = [];
  queryCalls = 0;
  locatedParseErrors = [];
  // Tests reuse identical file content with DIFFERENT stubbed parse results —
  // the content-addressed snapshot cache would otherwise serve test A's
  // snapshot to test B.
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

describe("parseLedgerFiles — plugin orchestration (stubbed WASM)", () => {
  it("skips the source probe unless a filter looks up a source key", async () => {
    parsedDirectives = [openCash];
    const files = { "main.bean": "2017-01-01 open Assets:Cash" };
    const probe = jest.spyOn(sourceSlice, "buildSourceDetailsProbe");
    try {
      for (const filter of [
        "#trip",
        'payee:"filename:payments"',
        'narration:"lineno:10"',
        "any(meta:filename)",
        "lineno>5",
      ]) {
        await parseLedgerFiles(files, "main.bean", {
          includeSourceDetails: filterUsesSourceLocations(filter),
        });
      }
      expect(probe).not.toHaveBeenCalled();
      await parseLedgerFiles(files, "main.bean", {
        includeSourceDetails: filterUsesSourceLocations('-(any(lineno:"^7$"))'),
      });
      expect(probe).toHaveBeenCalledTimes(1);
    } finally {
      probe.mockRestore();
    }
  });

  it("merges generated padding transactions into the parsed stream", async () => {
    parsedDirectives = [openCash, openEquity, padCash, balanceCash];
    rawPaddingTransactions = [paddingCash];

    const snapshot = await parseLedgerFiles(
      { "main.bean": "2017-01-02 pad Assets:Cash Equity:Opening" },
      "main.bean",
    );

    expect(snapshot.directives).toEqual([
      openCash,
      openEquity,
      padCash,
      paddingCash,
      balanceCash,
    ]);
    expect(snapshot.directiveCount).toBe(5);
  });

  // w21/443: a padding transaction answers with its pad's text, so it is a copy.
  it("marks the padding transaction as generated, not its pad", async () => {
    const { isGeneratedDirective } = await import("../plugins/provenance");
    parsedDirectives = [openCash, openEquity, padCash, balanceCash];
    rawPaddingTransactions = [paddingCash];

    const snapshot = await parseLedgerFiles(
      { "main.bean": "2017-01-02 pad Assets:Cash Equity:Opening" },
      "main.bean",
    );

    expect(isGeneratedDirective(paddingCash)).toBe(true);
    expect(isGeneratedDirective(padCash)).toBe(false);
    expect(snapshot.directives).toContain(paddingCash);
  });

  it("walks a same-day transaction written before a pad first (w21/134)", async () => {
    const deposit: DirectiveJson = {
      type: "transaction",
      date: padCash.date,
      flag: "*",
      narration: "Deposit",
      tags: [],
      links: [],
      postings: [
        { account: "Assets:Cash", units: { number: "1.00", currency: "USD" } },
        { account: "Equity:Opening" },
      ],
    } as DirectiveJson;
    // The engine groups the day by kind: pad before the transaction.
    parsedDirectives = [padCash, deposit];
    rawPaddingTransactions = [paddingCash];

    const snapshot = await parseLedgerFiles(
      {
        "main.bean": `${padCash.date} * "Deposit"\n  Assets:Cash  1.00 USD\n  Equity:Opening\n${padCash.date} pad Assets:Cash Equity:Opening\n`,
      },
      "main.bean",
    );

    expect(snapshot.directives).toEqual([deposit, padCash, paddingCash]);
  });

  it("leaves padding inside the balance tolerance out and reports the pad (w21/135)", async () => {
    const tolerant = {
      ...balanceCash,
      tolerance: "1000",
    } as DirectiveJson;
    parsedDirectives = [openCash, openEquity, padCash, tolerant];
    rawPaddingTransactions = [paddingCash];

    const snapshot = await parseLedgerFiles(
      { "main.bean": "2017-01-02 pad Assets:Cash Equity:Opening" },
      "main.bean",
    );

    expect(snapshot.directives).toEqual([
      openCash,
      openEquity,
      padCash,
      tolerant,
    ]);
    expect(snapshot.errors.map((error) => [error.code, error.line])).toEqual([
      ["E2003", 1],
    ]);
    expect(snapshot.valid).toBe(false);
  });

  it("locates the syntax errors the engine summarizes per file (w21/187)", async () => {
    rawErrors = [
      {
        message: "parse errors in main.bean",
        code: "LOAD",
        phase: "load",
        hint: null,
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ];
    locatedParseErrors = [
      {
        message: "main.bean: parse error: unexpected input",
        code: "P0012",
        phase: "parse",
        hint: null,
        file: "main.bean",
        line: 5,
        column: 16,
        end_line: 5,
        end_column: 19,
        severity: "error",
      },
    ];

    const snapshot = await parseLedgerFiles(
      // An indented line, which the engine refuses itself (a column-0 line
      // of text is stock's syntax error, w31-routine/270).
      { "main.bean": "2026-01-01 open Assets:Cash\n  broken" },
      "main.bean",
    );

    expect(
      snapshot.errors.map((error) => [error.message, error.file, error.line]),
    ).toEqual([["parse error: unexpected input", "main.bean", 5]]);
  });

  it("strips the fava plugin before parse and applies the amortize transform", async () => {
    parsedDirectives = [amortizeTxn];
    const source = [
      'plugin "fava.plugins.amortize_over"',
      '2017-06-01 * "x"',
    ].join("\n");

    const snapshot = await parseLedgerFiles(
      { "main.bean": source },
      "main.bean",
      {
        today: "2099-01-01",
      },
    );

    // The plugin line was stripped from what the WASM parsed.
    expect(rawFilesSeenByWasm["main.bean"]).not.toMatch(
      /fava\.plugins\.amortize_over/,
    );
    // The parsed txn was split into 3 monthly copies.
    const amortized = snapshot.directives.filter(
      (d) => d.type === "transaction" && (d.narration ?? "").includes("("),
    );
    expect(amortized).toHaveLength(3);
    expect(snapshot.directiveCount).toBe(3); // recomputed from the transformed stream
    expect(snapshot.valid).toBe(true);
    expect(
      snapshot.errors.find((e) => e.code === "TS_PLUGIN_SKIPPED"),
    ).toBeUndefined();
  });

  it("refuses a stripped-but-unhandled fava plugin with a TS_PLUGIN_SKIPPED error", async () => {
    parsedDirectives = [openCash];
    const source = [
      'plugin "fava.plugins.some_unsupported"',
      "2017-01-01 open Assets:Cash",
    ].join("\n");

    const snapshot = await parseLedgerFiles(
      { "main.bean": source },
      "main.bean",
    );

    expect(rawFilesSeenByWasm["main.bean"]).not.toMatch(/fava\.plugins/);
    const skipped = snapshot.errors.find((e) => e.code === "TS_PLUGIN_SKIPPED");
    expect(skipped?.severity).toBe("error");
    expect(skipped?.file).toBe("main.bean");
    expect(skipped?.line).toBe(1);
    // Stock bean-check cannot import the module and exits 1.
    expect(snapshot.valid).toBe(false);
  });

  it("takes the fast path (no strip) when only native plugins are declared", async () => {
    parsedDirectives = [openCash];
    const source = [
      'plugin "beancount.plugins.auto_accounts"',
      "2017-01-01 open Assets:Cash",
    ].join("\n");

    const snapshot = await parseLedgerFiles(
      { "main.bean": source },
      "main.bean",
    );

    // Native plugin left intact for the WASM to run.
    expect(filesSeenByWasm["main.bean"]).toBe(source);
    expect(snapshot.directives).toEqual([openCash]);
  });

  it("skips the TS plugin layer entirely when applyTsPlugins is false", async () => {
    parsedDirectives = [amortizeTxn];
    const source = [
      'plugin "fava.plugins.amortize_over"',
      '2017-06-01 * "x"',
    ].join("\n");

    const snapshot = await parseLedgerFiles(
      { "main.bean": source },
      "main.bean",
      {
        applyTsPlugins: false,
      },
    );

    // Raw parse: the fava plugin line is NOT stripped and the txn is NOT split.
    expect(filesSeenByWasm["main.bean"]).toBe(source);
    expect(snapshot.directives).toEqual([amortizeTxn]);
  });

  it("replaces pre-plugin validation errors with transformed-stream validation", async () => {
    parsedDirectives = [amortizeTxn];
    rawErrors = [
      {
        message: "pre-transform balance failed",
        code: "E2001",
        phase: "validate",
        hint: null,
        file: "main.bean",
        line: 3,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ];
    transformedErrors = [];

    const snapshot = await parseLedgerFiles(
      {
        "main.bean": [
          'plugin "fava.plugins.amortize_over"',
          '2017-06-01 * "x"',
        ].join("\n"),
      },
      "main.bean",
      { today: "2099-01-01" },
    );

    expect(snapshot.valid).toBe(true);
    expect(snapshot.errors).toEqual([]);
  });

  it("remaps plugin-validation errors to the original file and line", async () => {
    parsedDirectives = [amortizeTxn];
    transformedErrors = [
      {
        message: "post-transform balance failed",
        code: "E2001",
        phase: "validate",
        hint: null,
        file: "__plugin_transformed__.bean",
        line: 4,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ];

    const snapshot = await parseLedgerFiles(
      {
        "main.bean": [
          'plugin "fava.plugins.amortize_over"',
          '2017-06-01 * "x"',
        ].join("\n"),
      },
      "main.bean",
      { today: "2099-01-01" },
    );

    expect(snapshot.errors).toEqual([
      expect.objectContaining({
        message: "post-transform balance failed",
        file: "main.bean",
        line: 2,
      }),
    ]);
  });

  it("runs BQL over the TS-plugin-transformed stream", async () => {
    parsedDirectives = [amortizeTxn];
    const files = {
      "main.bean": [
        'plugin "fava.plugins.amortize_over"',
        '2017-06-01 * "x"',
      ].join("\n"),
    };

    const result = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT narration",
    );

    const materializedSource = String(result.rows[0][0]);
    expect(materializedSource).toContain("Amortize car insurance (1/3)");
    expect(materializedSource).toContain("Amortize car insurance (3/3)");
    expect(materializedSource).not.toContain("fava.plugins.amortize_over");
  });

  it("materializes transformed padding exactly once for BQL", async () => {
    parsedDirectives = [
      openCash,
      openEquity,
      forecastTxn,
      padCash,
      balanceCash,
    ];
    transformedPaddingTransactions = [paddingCash];
    const files = {
      "main.bean": [
        'plugin "fava.plugins.forecast"',
        '2014-03-08 # "Electricity bill [MONTHLY REPEAT 3 TIMES]"',
        "2017-01-02 pad Assets:Cash Equity:Opening",
        "2017-01-03 balance Assets:Cash 100 USD",
      ].join("\n"),
    };

    const snapshot = await parseLedgerFiles(files, "main.bean");
    expect(
      snapshot.directives.filter(
        (directive) =>
          directive.type === "transaction" && directive.flag === "P",
      ),
    ).toEqual([paddingCash]);

    const result = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT account",
    );
    const materializedSource = String(result.rows[0][0]);
    expect(
      materializedSource.split("Padding inserted for Balance"),
    ).toHaveLength(2);
    // The pad line stays beside its padding, as stock lists it (w6/m14).
    expect(
      materializedSource.split("pad Assets:Cash Equity:Opening"),
    ).toHaveLength(2);
  });

  it("does not execute BQL over a materialized stream with parse errors", async () => {
    parsedDirectives = [amortizeTxn];
    transformedErrors = [
      {
        message: "renderer emitted invalid syntax",
        code: "E1000",
        phase: "parse",
        hint: null,
        file: "__plugin_transformed__.bean",
        line: 2,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ];
    const result = await queryLedgerFilesResult(
      {
        "main.bean": [
          'plugin "fava.plugins.amortize_over"',
          '2017-06-01 * "x"',
        ].join("\n"),
      },
      "main.bean",
      "SELECT narration",
    );

    expect(queryCalls).toBe(0);
    expect(result.columns).toEqual([]);
    expect(result.rows).toEqual([]);
    expect(result.errors).toEqual([
      expect.objectContaining({
        message: "renderer emitted invalid syntax",
        file: "main.bean",
        line: 2,
      }),
    ]);
  });

  it("applies forecast and materializes its generated transactions for BQL", async () => {
    parsedDirectives = [forecastTxn];
    const files = {
      "main.bean": [
        'plugin "fava.plugins.forecast"',
        '2014-03-08 # "Electricity bill [MONTHLY REPEAT 3 TIMES]"',
      ].join("\n"),
    };

    const snapshot = await parseLedgerFiles(files, "main.bean");
    const generated = snapshot.directives.filter(
      (directive) => directive.type === "transaction",
    );
    expect(snapshot.valid).toBe(true);
    expect(generated.map((directive) => directive.date)).toEqual([
      "2014-03-08",
      "2014-04-08",
      "2014-05-08",
    ]);
    expect(
      snapshot.errors.find((error) => error.code === "TS_PLUGIN_SKIPPED"),
    ).toBeUndefined();

    const result = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT narration",
    );
    const materializedSource = String(result.rows[0][0]);
    expect(materializedSource.match(/Electricity bill/g)).toHaveLength(3);
    expect(materializedSource).not.toContain("REPEAT 3 TIMES");
    expect(materializedSource).not.toContain("fava.plugins.forecast");
  });

  it("fails the ledger closed when forecast input is invalid", async () => {
    parsedDirectives = [
      {
        ...forecastTxn,
        narration: "Electricity bill [MONTHLY UNTIL 2014-99-99]",
      },
    ];

    const snapshot = await parseLedgerFiles(
      {
        "main.bean": [
          'plugin "fava.plugins.forecast"',
          '2014-03-08 # "Electricity bill [MONTHLY UNTIL 2014-99-99]"',
        ].join("\n"),
      },
      "main.bean",
    );

    expect(snapshot.valid).toBe(false);
    expect(snapshot.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "TS_FORECAST_TEMPLATE_FAILED",
          severity: "error",
          message: expect.stringContaining("Invalid forecast UNTIL date"),
          // At the template, not unplaced (w31-routine/319).
          file: "main.bean",
          line: 2,
        }),
      ]),
    );
  });

  it("places a refused amortize_months at its own transaction (w31-routine/319)", async () => {
    parsedDirectives = [
      { ...amortizeTxn, meta: { amortize_months: "0" } } as DirectiveJson,
    ];

    const snapshot = await parseLedgerFiles(
      {
        "main.bean": [
          'plugin "fava.plugins.amortize_over"',
          "",
          '2017-06-01 * "x"',
          "  amortize_months: 0",
        ].join("\n"),
      },
      "main.bean",
      { today: "2099-01-01" },
    );

    expect(snapshot.valid).toBe(false);
    expect(snapshot.errors).toEqual([
      expect.objectContaining({
        message: "amortize_months must be a positive integer.",
        code: "TS_AMORTIZE_TRANSACTION_FAILED",
        severity: "error",
        file: "main.bean",
        line: 3,
      }),
    ]);
  });

  // w31-routine/558: materialized streams must derive options through
  // scanDirectives instead of raw line filtering with OPTION_LINE_RE.
  it("omits swallowed options and preserves multiline and escaped options in materialized streams", async () => {
    parsedDirectives = [forecastTxn];
    const files = {
      "main.bean": [
        'plugin "fava.plugins.forecast"',
        'option "title" "Line 1',
        'Line 2"',
        'option "na\\me_expenses" "Depenses"',
        '#NOTE bought a 27" monitor',
        'option "name_assets" "Activos"',
        '2014-03-08 # "Electricity bill [MONTHLY REPEAT 3 TIMES]"',
        "",
      ].join("\n"),
    };

    await parseLedgerFiles(files, "main.bean");
    const materializedAfterParse =
      filesSeenByWasm["__plugin_transformed__.bean"];
    expect(materializedAfterParse).toBeDefined();
    expect(materializedAfterParse).not.toContain('option "name_assets"');
    expect(materializedAfterParse).toContain(
      'option "title" "Line 1\\nLine 2"',
    );
    expect(materializedAfterParse).toContain(
      'option "name_expenses" "Depenses"',
    );

    const result = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT narration",
    );
    const materializedForBql = String(result.rows[0][0]);
    expect(materializedForBql).not.toContain('option "name_assets"');
    expect(materializedForBql).toContain('option "title" "Line 1\\nLine 2"');
    expect(materializedForBql).toContain('option "name_expenses" "Depenses"');
  });
});
