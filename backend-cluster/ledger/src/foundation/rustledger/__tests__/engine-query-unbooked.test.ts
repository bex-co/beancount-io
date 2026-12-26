import type {
  BeancountError,
  DirectiveJson,
  FileMap,
  LedgerOptions,
} from "@rustledger/wasm";

/**
 * BQL lists a transaction the engine could not book as its header, without
 * postings, and leaves out one with two blank amounts, as Beancount does. Only
 * a ledger with such a transaction is written out for that. The engine is
 * stubbed (WASM-free); the counts on the real one are in
 * `scripts/kept-behaviour.ts`.
 */
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

const leg = (account: string, number?: string) => ({
  account,
  ...(number !== undefined && { units: { number, currency: "USD" } }),
});
const entry = (
  narration: string,
  postings: Transaction["postings"],
): Transaction => ({
  type: "transaction",
  date: "2026-11-05",
  flag: "!",
  payee: "Broker",
  narration,
  tags: ["tag"],
  links: ["link"],
  meta: { ref: "a" },
  postings,
});
const FULL = [leg("Assets:Cash", "250.00"), leg("Income:Gains", "-250.00")];
const error = (code: string, message: string, line: number | null = null) =>
  ({
    code,
    phase: "validate",
    message,
    file: line === null ? null : "main.bean",
    line,
    severity: "error",
  }) as BeancountError;
const refusal = (narration: string) =>
  error("E4002", `Not enough units (2026-11-05, "${narration}")`);

let mockDirectives: DirectiveJson[] = [];
let mockErrors: BeancountError[] = [];
const mockRuns: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: FileMap) => {
        mockRuns.push(Object.values(files).join("\n").trim());
        // The stream written out has none of the ledger's errors.
        const errors = mockRuns.length < 3 ? mockErrors : [];
        return {
          isValid: () => errors.length === 0,
          getErrors: () => errors,
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          expandPads: () => ({
            directives: mockDirectives,
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => mockDirectives.length,
          query: () => ({ columns: ["n"], rows: [[1]], errors: [] }),
          free: () => undefined,
        };
      },
    },
  }),
}));

import {
  clearLedgerSnapshotCache,
  clearQueryLedgerCache,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

const SOURCE = '2026-11-05 ! "Broker" "x"\n  Assets:Cash';

/** What the engine was given: the ledger, and the stream if one was written. */
async function query(
  directives: DirectiveJson[],
  errors: BeancountError[],
): Promise<string[]> {
  clearLedgerSnapshotCache();
  clearQueryLedgerCache();
  mockRuns.length = 0;
  mockDirectives = directives;
  mockErrors = errors;
  const { rows } = await queryLedgerFilesResultInProcess(
    { "main.bean": SOURCE },
    "main.bean",
    "SELECT count(*) AS n FROM #entries",
  );
  expect(rows).toEqual([[1]]);
  return [...mockRuns];
}

/** The option every stream starts with: its entries are booked. */
const NONE = 'option "booking_method" "NONE"';
const header = (narration: string) =>
  `${NONE}\n\n2026-11-05 ! "Broker" "${narration}" #tag ^link\n  ref: "a"`;

describe("a query over a ledger with a transaction that is not booked", () => {
  it("reads its header, without postings", async () => {
    const runs = await query([entry("sell", FULL)], [refusal("sell")]);
    expect(runs).toEqual([SOURCE, SOURCE, header("sell")]);
  });

  it("finds it by a narration an error quotes as it is", async () => {
    const narration = 'a "b"\n\tc\\d';
    const [, , stream = ""] = await query(
      [entry("booked", FULL), entry(narration, FULL)],
      [refusal(narration)],
    );
    expect(stream).toContain("Assets:Cash");
    expect(stream.endsWith(`c\\\\d" #tag ^link\n  ref: "a"`)).toBe(true);
  });

  it("leaves out one with two blank amounts, filled in or not", async () => {
    const twoBlank = error(
      "E3002",
      "Transaction has 2 postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in",
      2,
    );
    expect((await query([entry("x", FULL)], [twoBlank]))[2]).toBe(NONE);
    const blanks = [...FULL, leg("Assets:A"), leg("Assets:B")];
    expect((await query([entry("x", blanks)], [refusal("x")]))[2]).toBe(NONE);
    expect(
      (await query([entry("x", blanks.slice(0, 3))], [refusal("x")]))[2],
    ).toBe(header("x"));
  });

  it("costs no other ledger a second run", async () => {
    expect(await query([entry("sell", FULL)], [])).toEqual([SOURCE]);
    const unopened = error("E1001", "Account Assets:Cash was never opened", 2);
    expect(await query([entry("sell", FULL)], [unopened])).toEqual([SOURCE]);
  });
});
