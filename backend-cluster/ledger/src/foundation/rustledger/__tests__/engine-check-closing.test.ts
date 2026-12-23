import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/191): the engine is handed each `closing` value as
 * written, since 0.25 reads a true one such as `"yes"` itself (w6/m14); the
 * parse takes the key off the marked posting, and BQL runs over
 * that stream rather than the files, where the engine keeps the key. The live
 * check against stock bean-check and bean-query is `verify:rustledger`; here
 * the loader is stubbed and records what it is handed.
 */
const builtFrom: { entryPoint: string; files: Record<string, string> }[] = [];
const queriedEntryPoints: string[] = [];

/** What the engine's check_closing leaves: the posting keeps `closing: TRUE`. */
const repayment = (): DirectiveJson =>
  ({
    type: "transaction",
    date: "2026-08-31",
    flag: "*",
    payee: null,
    narration: "repay part",
    tags: [],
    links: [],
    postings: [
      {
        account: "Liabilities:Loan",
        units: { number: "60.00", currency: "USD" },
        meta: { closing: true },
      },
      {
        account: "Assets:Cash",
        units: { number: "-60.00", currency: "USD" },
      },
    ],
  }) as unknown as DirectiveJson;

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    parseMultiFile: () => [],
    Ledger: {
      fromFiles: (files: Record<string, string>, entryPoint: string) => {
        builtFrom.push({ entryPoint, files });
        return {
          isValid: () => true,
          getErrors: () => [],
          getOptions: () =>
            ({ title: null, operating_currencies: [] }) as LedgerOptions,
          getDirectives: () => [repayment()],
          expandPads: () => ({
            directives: [repayment()],
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 1,
          query: () => {
            queriedEntryPoints.push(entryPoint);
            return { columns: ["value"], rows: [["1"]], errors: [] };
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

const ledger = (value: string, plugin = true) =>
  [
    ...(plugin ? ['plugin "beancount.plugins.check_closing"'] : []),
    '2026-08-31 * "repay part"',
    "  Liabilities:Loan    60.00 USD",
    `    closing: ${value}`,
    "  Assets:Cash        -60.00 USD",
    "",
  ].join("\n");

describe("check_closing markers through the engine", () => {
  beforeEach(() => {
    builtFrom.length = 0;
    queriedEntryPoints.length = 0;
    clearLedgerSnapshotCache();
    clearQueryLedgerCache();
  });

  it('hands the engine closing: "yes" as written and drops the key', async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": ledger('"yes"') },
      "main.bean",
    );
    expect(builtFrom[0]!.files["main.bean"]).toBe(ledger('"yes"'));
    const [transaction] = snapshot.directives;
    expect(transaction?.type === "transaction" && transaction.postings).toEqual(
      [
        {
          account: "Liabilities:Loan",
          units: { number: "60.00", currency: "USD" },
        },
        {
          account: "Assets:Cash",
          units: { number: "-60.00", currency: "USD" },
        },
      ],
    );
  });

  it("keeps the engine's key without check_closing", async () => {
    const snapshot = await parseLedgerFilesInProcess(
      { "main.bean": ledger("TRUE", false) },
      "main.bean",
    );
    const [transaction] = snapshot.directives;
    expect(
      transaction?.type === "transaction" && transaction.postings[0]!.meta,
    ).toEqual({ closing: true });
  });

  it.each(['"yes"', "TRUE"])(
    "queries the stream without the key for closing: %s",
    async (value) => {
      await queryLedgerFilesResultInProcess(
        { "main.bean": ledger(value) },
        "main.bean",
        "SELECT 1",
      );
      expect(queriedEntryPoints).toEqual(["__plugin_transformed__.bean"]);
      const stream = builtFrom.find(
        (build) => build.entryPoint === "__plugin_transformed__.bean",
      );
      expect(stream?.files["__plugin_transformed__.bean"]).not.toContain(
        "closing",
      );
    },
  );

  it.each([
    ["closing: FALSE", ledger("FALSE")],
    ["no check_closing", ledger('"yes"', false)],
  ])("queries the files as written for %s", async (_case, source) => {
    await queryLedgerFilesResultInProcess(
      { "main.bean": source },
      "main.bean",
      "SELECT 1",
    );
    expect(queriedEntryPoints).toEqual(["main.bean"]);
  });

  it.each([
    [
      "letter transaction flag A",
      '2026-08-31 A "repay part"',
      "  Liabilities:Loan    60.00 USD",
    ],
    [
      "letter posting flag A",
      '2026-08-31 * "repay part"',
      "  A Liabilities:Loan    60.00 USD",
    ],
    [
      "date-glued header 2026-08-31*",
      '2026-08-31* "repay part"',
      "  Liabilities:Loan    60.00 USD",
    ],
  ])(
    'hands closing: "yes" on as written and queries the stripped stream for %s (w31-routine/606)',
    async (_label, header, posting) => {
      const mk = (value: string) =>
        [
          'plugin "beancount.plugins.check_closing"',
          header,
          posting,
          `    closing: ${value}`,
          "  Assets:Cash        -60.00 USD",
          "",
        ].join("\n");
      await parseLedgerFilesInProcess(
        { "main.bean": mk('"yes"') },
        "main.bean",
      );
      // Since 0.25 the engine reads every true `closing` value itself (w6/m14).
      expect(builtFrom[0]!.files["main.bean"]).toBe(mk('"yes"'));

      await queryLedgerFilesResultInProcess(
        { "main.bean": mk('"yes"') },
        "main.bean",
        "SELECT 1",
      );
      expect(queriedEntryPoints).toEqual(["__plugin_transformed__.bean"]);
    },
  );
});
