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
    // First pass hands parseable text with `{{ foo USD }}` unrewritten; second
    // pass blanks the directive stock drops. Neither rewrites it to `0 #`.
    expect(handed[0]).toContain("{{ foo USD }}");
    expect(handed.some((text) => text.includes("0 #"))).toBe(false);
  });
});
