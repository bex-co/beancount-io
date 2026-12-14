import type { LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/581): total-cost expressions with whitespace after
 * `(` or unary signs (`{{ ( 500 ) USD }}`, `{{ ( 250 * 2 ) USD }}`,
 * `{{ + ( 500 ) USD }}`) reach the engine rewritten to `{ 0 # ... }` across
 * both `parseLedgerFilesInProcess` and `queryLedgerFilesResultInProcess`, while
 * date-only (`{{ 2026-01-02 }}`) and syntax-invalid (`{{ foo USD }}`) specs
 * stay unrewritten. The live WASM booking and BQL check against stock 3.2.3
 * runs in `scripts/verify-rustledger.ts`.
 */
const handed: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>) => {
        handed.push(...Object.values(files));
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => [],
          expandPads: () => ({
            directives: [],
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 0,
          query: () => ({ columns: ["value"], rows: [["1"]], errors: [] }),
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

describe("spaced parenthesized total costs through the engine (w31-routine/581)", () => {
  beforeEach(() => {
    handed.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  const SHORT_COVER = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    '2026-01-02 * "short"',
    "  Assets:Broker  -5 VTI {100 USD}",
    "  Assets:Cash  500 USD",
    '2026-01-03 * "cover"',
    "  Assets:Broker  5 VTI {{ ( 500 ) USD }}",
    "  Assets:Cash  -500 USD",
    "",
  ].join("\n");

  const LONG_SALE_AND_VARIANTS = [
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash",
    '2026-01-02 * "buy"',
    '  Assets:Broker  20 VTI {100 USD, "lot1"}',
    "  Assets:Cash  -2000 USD",
    '2026-01-03 * "sell"',
    "  Assets:Broker  -5 VTI {{ ( 250 * 2 ) USD }}",
    "  Assets:Broker  -5 VTI {{ + ( 500 ) USD }}",
    '  Assets:Broker  -5 VTI {{ ( 500 ) USD, 2026-01-02, "lot1" }}',
    "  Assets:Broker  -5 VTI {{ 2026-01-02 }}",
    "  Assets:Cash  2000 USD",
    "",
  ].join("\n");

  it("hands the engine `{ 0 # ( 500 ) USD }` for short cover across parse and BQL query", async () => {
    await parseLedgerFilesInProcess({ "main.bean": SHORT_COVER }, "main.bean");
    expect(handed.length).toBeGreaterThan(0);
    expect(
      handed.every(
        (text) =>
          text.includes("5 VTI { 0 # ( 500 ) USD }") &&
          !text.includes("{{ ( 500 ) USD }}"),
      ),
    ).toBe(true);

    handed.length = 0;
    await queryLedgerFilesResultInProcess(
      { "main.bean": SHORT_COVER },
      "main.bean",
      "SELECT account, units(sum(position)) GROUP BY account",
    );
    expect(handed.length).toBeGreaterThan(0);
    expect(
      handed.every(
        (text) =>
          text.includes("5 VTI { 0 # ( 500 ) USD }") &&
          !text.includes("{{ ( 500 ) USD }}"),
      ),
    ).toBe(true);
  });

  it("rewrites long-sale expression, unary sign, and dated+labelled forms while leaving date-only and invalid totals unrewritten", async () => {
    await parseLedgerFilesInProcess(
      { "main.bean": LONG_SALE_AND_VARIANTS },
      "main.bean",
    );
    expect(handed.length).toBeGreaterThan(0);
    for (const text of handed) {
      expect(text).toContain("-5 VTI { 0 # ( 250 * 2 ) USD }");
      // withCollapsedSigns collapses `+ (` to ` +(` before withCompoundTotalCosts
      expect(text).toContain("-5 VTI {  0 # +( 500 ) USD }");
      expect(text).toContain('-5 VTI { 0 # ( 500 ) USD, 2026-01-02, "lot1" }');
      // withCostCurrencies fills USD into date-only `{{ 2026-01-02 }}`, and
      // withCompoundTotalCosts leaves the numberless total spec unrewritten.
      expect(text).toContain("-5 VTI {{USD,  2026-01-02 }}");
    }

    handed.length = 0;
    const dateOnlyNoCurrency = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash",
      '2026-01-03 * "date only"',
      "  Assets:Broker  -5 VTI {{ 2026-01-02 }}",
      "  Assets:Cash",
      "",
    ].join("\n");
    await parseLedgerFilesInProcess(
      { "main.bean": dateOnlyNoCurrency },
      "main.bean",
    );
    expect(handed.length).toBeGreaterThan(0);
    expect(handed.every((text) => text.includes("{{ 2026-01-02 }}"))).toBe(
      true,
    );

    handed.length = 0;
    const invalid = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash",
      '2026-01-03 * "invalid"',
      "  Assets:Broker  -5 VTI {{ foo USD }}",
      "  Assets:Cash  500 USD",
      "",
    ].join("\n");
    await parseLedgerFilesInProcess({ "main.bean": invalid }, "main.bean");
    expect(handed.length).toBeGreaterThan(0);
    // Refused raw `{{...}}` directives are blanked before `Ledger.fromFiles`
    // sees them, never rewritten to `0 #` (w31-routine/581, w31-routine/592).
    expect(handed.every((text) => !text.includes("{{ foo USD }}"))).toBe(true);
    expect(handed.some((text) => text.includes("0 #"))).toBe(false);
  });

  it("rewrites multiline lot labels and duplicate total costs across parse and BQL, and reports Duplicate cost (w31-routine/592)", async () => {
    const shortMultiline = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash USD",
      '2026-01-02 * "Short"',
      '  Assets:Broker  -5 VTI {100 USD, "a',
      'b"}',
      "  Assets:Cash  500 USD",
      '2026-01-03 * "Cover"',
      '  Assets:Broker  5 VTI {{500 USD, "a',
      'b"}}',
      "  Assets:Cash  -500 USD",
      "",
    ].join("\n");
    const parsedShort = await parseLedgerFilesInProcess(
      { "main.bean": shortMultiline },
      "main.bean",
    );
    expect(parsedShort.errors).toEqual([]);
    expect(handed.length).toBeGreaterThan(0);
    expect(
      handed.every(
        (text) =>
          text.includes('5 VTI {0 # 500 USD, "a\nb"}') &&
          !text.includes("{{") &&
          text.split("\n").length === shortMultiline.split("\n").length,
      ),
    ).toBe(true);

    handed.length = 0;
    await queryLedgerFilesResultInProcess(
      { "main.bean": shortMultiline },
      "main.bean",
      "SELECT account, units(sum(position)) GROUP BY account",
    );
    expect(handed.length).toBeGreaterThan(0);
    expect(
      handed.every(
        (text) =>
          text.includes('5 VTI {0 # 500 USD, "a\nb"}') && !text.includes("{{"),
      ),
    ).toBe(true);

    handed.length = 0;
    const longMultiline = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash USD",
      '2026-01-02 * "Buy"',
      '  Assets:Broker  5 VTI {100 USD, "lot',
      '1"}',
      "  Assets:Cash  -500 USD",
      '2026-01-03 * "Sell"',
      '  Assets:Broker  -5 VTI {{500 USD, "lot',
      '1"}}',
      "  Assets:Cash  500 USD",
      "",
    ].join("\n");
    const parsedLong = await parseLedgerFilesInProcess(
      { "main.bean": longMultiline },
      "main.bean",
    );
    expect(parsedLong.errors).toEqual([]);
    expect(
      handed.every(
        (text) =>
          text.includes('-5 VTI {0 # 500 USD, "lot\n1"}') &&
          !text.includes("{{") &&
          text.split("\n").length === longMultiline.split("\n").length,
      ),
    ).toBe(true);

    handed.length = 0;
    const duplicateCover = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash USD",
      '2026-01-02 * "Short"',
      "  Assets:Broker  -5 VTI {100 USD}",
      "  Assets:Cash  500 USD",
      '2026-01-03 * "Cover"',
      "  Assets:Broker  5 VTI {{500 USD, 500 USD}}",
      "  Assets:Cash  -500 USD",
      "",
    ].join("\n");
    const parsedDup = await parseLedgerFilesInProcess(
      { "main.bean": duplicateCover },
      "main.bean",
    );
    expect(
      handed.every(
        (text) => text.includes("5 VTI {0 # 500 USD}") && !text.includes("{{"),
      ),
    ).toBe(true);
    expect(parsedDup.errors).toEqual([
      expect.objectContaining({
        code: "DUPLICATE_COST_COMPONENT",
        line: 7,
        message:
          "Duplicate cost: 'CompoundAmount(number_per=Decimal('500'), number_total=None, currency='USD')'.",
      }),
    ]);

    handed.length = 0;
    const duplicateMultiline = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash USD",
      '2026-01-02 * "Short"',
      '  Assets:Broker  -5 VTI {100 USD, "a',
      'b"}',
      "  Assets:Cash  500 USD",
      '2026-01-03 * "Cover"',
      '  Assets:Broker  5 VTI {{500 USD, "a',
      'b", 600 USD}}',
      "  Assets:Cash  -500 USD",
      "",
    ].join("\n");
    const parsedDupMl = await parseLedgerFilesInProcess(
      { "main.bean": duplicateMultiline },
      "main.bean",
    );
    expect(
      handed.every(
        (text) =>
          text.includes('5 VTI {0 # 500 USD, "a\nb"}') && !text.includes("{{"),
      ),
    ).toBe(true);
    expect(parsedDupMl.errors).toEqual([
      expect.objectContaining({
        code: "DUPLICATE_COST_COMPONENT",
        line: 8,
        message:
          "Duplicate cost: 'CompoundAmount(number_per=Decimal('600'), number_total=None, currency='USD')'.",
      }),
    ]);

    handed.length = 0;
    const malformedMultilineKeyword = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash USD",
      '2026-01-02 * "Short"',
      '  Assets:Broker  -5 VTI {100 USD, "a',
      'b"}',
      "  Assets:Cash  500 USD",
      '2026-01-03 * "Cover"',
      '  Assets:Broker  5 VTI {{500 USD, "a',
      'b", TRUE}}',
      "  Assets:Cash  -500 USD",
      "",
    ].join("\n");
    const parsedMalformedMl = await parseLedgerFilesInProcess(
      { "main.bean": malformedMultilineKeyword },
      "main.bean",
    );
    expect(handed.every((text) => !text.includes("{{"))).toBe(true);
    expect(parsedMalformedMl.errors).toEqual([
      expect.objectContaining({
        code: "P0012",
        line: 9,
        message: expect.stringContaining("unexpected BOOL"),
      }),
    ]);
  });
});
