import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/209): the engine runs the query with `cost_label` read as
 * stock reads it, while the guards still read the user's spelling. The live
 * answers are pinned against stock beanquery by the BQL oracle in
 * `verify:rustledger`; here the loader is stubbed and records what it runs.
 */
const ran: string[] = [];

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => [] as DirectiveJson[],
        expandPads: () => ({
          directives: [] as DirectiveJson[],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => 0,
        query: (text: string) => {
          ran.push(text);
          return { columns: ["n"], rows: [[1], [2]], errors: [] };
        },
        free: () => undefined,
      }),
    },
    // The column names of the query as written, on an empty ledger.
    query: () => ({ columns: ["n"], rows: [], errors: [] }),
  }),
}));

import {
  clearQueryLedgerCache,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { STOCK_COST_LABEL } from "@/foundation/rustledger/cost-label-column";

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Cash USD\n",
};

describe("query cost_label", () => {
  beforeEach(() => {
    ran.length = 0;
    clearQueryLedgerCache();
  });

  it("runs the stock reading of cost_label", async () => {
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT account WHERE cost_label IS NULL",
    );
    expect(ran).toEqual([`SELECT account WHERE ${STOCK_COST_LABEL} IS NULL`]);
  });

  it("rewrites cost_label under FROM filters starting with accounts while leaving table queries alone (w31-routine/590)", async () => {
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT count(*) FROM accounts AND flag = '*' WHERE cost_label = ''",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT count(*) FROM accounts OR year = 2026 WHERE cost_label = ''",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT count(*) FROM accounts WHERE cost_label = ''",
    );
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT count(*) FROM #accounts WHERE cost_label = ''",
    );
    expect(ran).toEqual([
      `SELECT count(*) FROM accounts AND flag = '*' WHERE ${STOCK_COST_LABEL} = ''`,
      `SELECT count(*) FROM accounts OR year = 2026 WHERE ${STOCK_COST_LABEL} = ''`,
      "SELECT count(*) FROM accounts WHERE cost_label = ''",
      "SELECT count(*) FROM #accounts WHERE cost_label = ''",
    ]);
  });

  it("leaves a query without the column as written", async () => {
    await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT account WHERE cost_number IS NULL",
    );
    expect(ran).toEqual(["SELECT account WHERE cost_number IS NULL"]);
  });

  it("refuses at a guard that reads the user's spelling first", async () => {
    const result = await queryLedgerFilesResult(
      FILES,
      "main.beancount",
      "SELECT count(*) AS n WHERE cost_label = 1",
    );
    expect(ran).toEqual([]);
    expect(result.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("Mixed-type comparison"),
    });
  });
});
