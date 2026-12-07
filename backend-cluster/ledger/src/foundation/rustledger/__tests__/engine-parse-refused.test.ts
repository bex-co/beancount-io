import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/255): a load whose engine reports a syntax error is
 * located, and the engine is handed each dated directive it refused a line of
 * blank, so the snapshot and BQL read the ledger without it, as stock's parser
 * drops it. The snapshot keeps the engine's located error, with stock's words
 * standing in for it. So is a directive only stock's scan refuses, which the
 * engine reads clean (w31-routine/274). The live check against stock is
 * `verify:rustledger`; here the engine is stubbed: it refuses a `source: bank`
 * line and keeps the transaction, as rustledger 0.24.0 does, and books the
 * probe under any header.
 */
const built: string[] = [];
const located: string[] = [];

const transaction = (narration: string, amount: string): DirectiveJson =>
  ({
    type: "transaction",
    date: "2026-02-01",
    flag: "*",
    payee: null,
    narration,
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: amount, currency: "USD" } },
      {
        account: "Assets:Cash",
        units: { number: `-${amount}`, currency: "USD" },
      },
    ],
  }) as unknown as DirectiveJson;

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: (files: Record<string, string>) => {
      located.push(files["main.bean"]!);
      // A number after a posting's amount, which only the engine reports
      // (w31-routine/344).
      const trailing = files["main.bean"]!.split("\n").indexOf(
        "  Expenses:Food  10.00 USD 2.00",
      );
      if (trailing >= 0) {
        return [
          {
            message:
              "main.bean: parse error: unexpected trailing tokens after posting amount",
            code: "P0012",
            phase: "parse",
            hint: null,
            file: "main.bean",
            line: trailing + 1,
            column: 3,
            end_line: trailing + 1,
            end_column: 33,
            severity: "error",
          },
        ];
      }
      return files["main.bean"]!.includes("source: bank")
        ? [
            {
              message: "main.bean: parse error: unexpected input",
              code: "P0012",
              phase: "parse",
              hint: null,
              file: "main.bean",
              line: 5,
              column: 11,
              end_line: 5,
              end_column: 15,
              severity: "error",
            },
          ]
        : [];
    },
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        const text = files["main.bean"]!;
        built.push(text);
        const refused = text.includes("source: bank");
        // The probe books wherever it is handed over, as the engine reads
        // `**` (w31-routine/274).
        const directives = text.includes('"probe"')
          ? [transaction("fund", "1.00"), transaction("probe", "10.00")]
          : [transaction("fund", "1.00")];
        return {
          isValid: () => !refused,
          getErrors: () =>
            refused
              ? [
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
                ]
              : [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => directives,
          expandPads: () => ({
            directives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => directives.length,
          query: () => ({
            columns: ["narration"],
            rows: directives.map((directive) => [
              (directive as { narration: string }).narration,
            ]),
            errors: [],
          }),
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
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

const ledger = (meta: string) =>
  [
    '2026-01-02 * "fund"', // 1
    "  Expenses:Food  1.00 USD", // 2
    "  Assets:Cash", // 3
    '2026-02-01 * "probe"', // 4
    `  ${meta}`, // 5
    "  Expenses:Food  10.00 USD", // 6
    "  Assets:Cash  -10.00 USD", // 7
    "",
  ].join("\n");

beforeEach(() => {
  built.length = 0;
  located.length = 0;
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
});

describe("a directive the engine refuses a line of (w31-routine/255)", () => {
  it("is handed to the engine blank, and the snapshot keeps the error in stock's words", async () => {
    const source = ledger("source: bank");
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": source },
      "main.bean",
    );
    expect(
      snapshot.directives.map(
        (directive) => (directive as { narration: string }).narration,
      ),
    ).toEqual(["fund"]);
    expect(
      snapshot.errors.map((error) => [error.line, error.code, error.message]),
    ).toEqual([[5, "P0012", "Invalid token: 'bank'"]]);
    expect(snapshot.valid).toBe(false);
    const blanked = source
      .split("\n")
      .map((line, at) => (at >= 3 && at <= 6 ? "" : line))
      .join("\n");
    expect(built).toContain(blanked);
    // Located once for the source, however often the parse loads it.
    expect(located.filter((text) => text === source)).toHaveLength(1);
  });

  it("is not in what BQL reads", async () => {
    const result = await queryLedgerFilesResultInProcess(
      { "main.bean": ledger("source: bank") },
      "main.bean",
      "SELECT narration",
    );
    expect(result.rows).toEqual([["fund"]]);
  });

  it("is handed to the engine blank when only stock's scan refuses it, the engine reading it clean (w31-routine/274)", async () => {
    const source = ledger('source: "bank"').replace(
      '2026-02-01 * "probe"',
      '2026-02-01 ** "probe"',
    );
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": source },
      "main.bean",
    );
    expect(
      snapshot.directives.map(
        (directive) => (directive as { narration: string }).narration,
      ),
    ).toEqual(["fund"]);
    expect(
      snapshot.errors.map((error) => [error.line, error.column, error.message]),
    ).toEqual([
      [
        4,
        13,
        "syntax error, unexpected ASTERISK, expecting end of file or EOL or TAG or LINK: a transaction's header is its date, one flag (* or !) or txn, its payee and narration, then only tags and links",
      ],
    ]);
    expect(snapshot.valid).toBe(false);
    expect(built).toContain(
      source
        .split("\n")
        .map((line, at) => (at >= 3 && at <= 6 ? "" : line))
        .join("\n"),
    );
    // The engine raised nothing, so nothing was located.
    expect(located).toEqual([]);
    const result = await queryLedgerFilesResultInProcess(
      { "main.bean": source },
      "main.bean",
      "SELECT narration",
    );
    expect(result.rows).toEqual([["fund"]]);
  });

  it("keeps the error the engine raises reading a directive dropped for the line of text below it alone (w31-routine/344)", async () => {
    const lines = ledger("source: bank")
      .replace("10.00 USD", "10.00 USD 2.00")
      .replace("  source: bank\n", "")
      .split("\n");
    // The probe, then a line of text straight below it.
    lines.splice(6, 0, "remember to ask");
    const source = lines.join("\n");
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": source },
      "main.bean",
    );
    expect(
      snapshot.directives.map(
        (directive) => (directive as { narration: string }).narration,
      ),
    ).toEqual(["fund"]);
    expect(
      snapshot.errors.map((error) => [error.line, error.code, error.message]),
    ).toEqual([
      [
        5,
        "P0012",
        "parse error: unexpected trailing tokens after posting amount",
      ],
      [7, "P0012", "Invalid token: 'remember'"],
      [7, "P0012", "Invalid token: 'to'"],
      [7, "P0012", "Invalid token: 'ask'"],
    ]);
    expect(snapshot.valid).toBe(false);
    // Read alone, its lines where they are; loaded blank.
    expect(located).toEqual([
      lines.map((line, at) => (at >= 3 && at <= 5 ? line : "")).join("\n"),
    ]);
    expect(new Set(built)).toEqual(
      new Set([
        lines.map((line, at) => (at >= 3 && at <= 5 ? "" : line)).join("\n"),
      ]),
    );
  });

  it("leaves a ledger the engine parses whole as it was, located never", async () => {
    const source = ledger('source: "bank"');
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": source },
      "main.bean",
    );
    expect(snapshot.errors).toEqual([]);
    expect(located).toEqual([]);
    expect(new Set(built)).toEqual(new Set([source]));
  });
});
