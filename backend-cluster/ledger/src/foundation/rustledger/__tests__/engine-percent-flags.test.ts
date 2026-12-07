import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/192): the engine is handed a stand-in for each `%` flag,
 * and the snapshot and BQL's flag columns read `%` back. The live check
 * against stock bean-check and bean-query is `verify:rustledger`; here the
 * loader is stubbed, records what it is handed, and reads the flags it finds
 * on the header and first posting the way the engine does.
 */
const builtFrom: Record<string, string>[] = [];

/** The transaction the engine reads from `source`, with the flags written there. */
const transactionIn = (source: string): DirectiveJson => {
  const [, header, posting] =
    /^2026-03-02 (\S) "y"\n {2}(\S) /mu.exec(source) ?? [];
  return {
    type: "transaction",
    date: "2026-03-02",
    flag: header ?? "*",
    narration: "y",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Cash",
        units: { number: "1", currency: "USD" },
        ...(posting === undefined ? {} : { flag: posting }),
      },
    ],
  };
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        builtFrom.push(files);
        const read = () => [transactionIn(files[entryPoint]!)];
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: read,
          expandPads: () => ({
            directives: read(),
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 1,
          query: () => {
            const [directive] = read();
            if (directive?.type !== "transaction") throw new Error("stub");
            return {
              columns: ["flag", "posting_flag", "narration"],
              rows: [[directive.flag, directive.postings[0]!.flag, "&"]],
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
  parseLedgerFilesInProcess,
  queryLedgerFilesResultInProcess,
} from "@/foundation/rustledger/engine";

const ledger = (flag: string) =>
  `2026-01-01 open Assets:Cash\n2026-03-02 ${flag} "y"\n  ${flag} Assets:Cash 1 USD\n`;

describe("% flags through the engine", () => {
  beforeEach(() => {
    builtFrom.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  it("hands the engine a stand-in and reads % back on the transaction and posting", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": ledger("%") },
      "main.bean",
    );
    expect(builtFrom[0]!["main.bean"]).toBe(ledger("&"));
    const [transaction] = snapshot.directives;
    expect(
      transaction?.type === "transaction" && [
        transaction.flag,
        transaction.postings[0]!.flag,
      ],
    ).toEqual(["%", "%"]);
  });

  it("keeps a real & flag as written", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": ledger("&") },
      "main.bean",
    );
    expect(builtFrom[0]!["main.bean"]).toBe(ledger("&"));
    const [transaction] = snapshot.directives;
    expect(transaction?.type === "transaction" && transaction.flag).toBe("&");
  });

  it("reads % back in BQL's flag columns, not in others", async () => {
    const result = await queryLedgerFilesResultInProcess(
      { "main.bean": ledger("%") },
      "main.bean",
      "SELECT flag, posting_flag, narration",
    );
    expect(result.rows).toEqual([["%", "%", "&"]]);
  });
});
