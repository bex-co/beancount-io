import type { QueryResult } from "@rustledger/wasm";
import { idColumnError } from "@/foundation/rustledger/id-column-guard";
import { starAliasError } from "@/foundation/rustledger/star-alias-guard";
import {
  LedgerShellService,
  normalizeBqlQueryForEngine,
} from "../ledger-shell-service";

const queryLedgerFilesResult = jest.fn();

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  queryLedgerFilesResult: (...args: unknown[]) =>
    queryLedgerFilesResult(...args),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(async () => ({
    files: { "main.beancount": "" },
    entryPoint: "main.beancount",
  })),
}));

const SUCCESS: QueryResult = {
  columns: ["count(*)"],
  rows: [[2]],
  errors: [],
} as unknown as QueryResult;

function makeService() {
  const giteaClientFactory = { getPublicApiClient: jest.fn(async () => ({})) };
  const cacheHelper = {} as never;
  return new LedgerShellService(giteaClientFactory as never, cacheHelper) as {
    queryShell(p: {
      ledgerId: string;
      userId: undefined;
      query: string;
    }): Promise<unknown>;
    queryShellText(p: {
      ledgerId: string;
      userId: undefined;
      query: string;
    }): Promise<unknown>;
  };
}

// w23-routine/116, w31-routine/516, w31-routine/526: the full normalizer
// pipeline runs comments → unquote → terminator → inner-table rescue → fold,
// in that order. Bare `FROM <col>` strips a trailing `;` first and then
// parenthesizes into `FROM (<col>)`, while quoted `FROM "<col>"` is sigilled
// to `FROM #<col>` during unquote so it stays on the unknown-table path
// instead of folding as a postings entry filter.
describe("LedgerShellService column-fold normalization", () => {
  beforeEach(() => {
    queryLedgerFilesResult.mockReset();
    queryLedgerFilesResult.mockResolvedValue(SUCCESS);
  });

  it("strips then parenthesizes a bare fold column in queryShell", async () => {
    await makeService().queryShell({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: "SELECT count(*) FROM payee LIMIT 1;",
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      "SELECT count(*) FROM (payee) LIMIT 1 ",
      { repoPaths: undefined },
    );
  });

  it("strips then parenthesizes a bare fold column in queryShellText", async () => {
    await makeService().queryShellText({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: "SELECT count(*) FROM payee LIMIT 1;",
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      "SELECT count(*) FROM (payee) LIMIT 1 ",
      { repoPaths: undefined },
    );
  });

  it.each([
    ['SELECT count(*) FROM "payee"', "SELECT count(*) FROM #payee "],
    ['SELECT count(*) FROM "date"', "SELECT count(*) FROM #date "],
    ['SELECT count(*) FROM "year"', "SELECT count(*) FROM #year "],
    ['SELECT * FROM "payee" LIMIT 2', "SELECT * FROM #payee  LIMIT 2"],
    [
      'SELECT count(*) FROM "payee" LIMIT 1;',
      "SELECT count(*) FROM #payee  LIMIT 1 ",
    ],
    [
      'SELECT count(*) FROM (SELECT * FROM "payee")',
      "SELECT count(*) FROM (SELECT * FROM #payee WHERE true )",
    ],
    [
      'SELECT count(*) FROM (SELECT * FROM "date")',
      "SELECT count(*) FROM (SELECT * FROM #date WHERE true )",
    ],
  ])(
    "keeps quoted FOLD_COLUMNS table name %s on the #-sigilled table path in queryShell and queryShellText (w31-routine/526)",
    async (query, expected) => {
      expect(normalizeBqlQueryForEngine(query)).toBe(expected);
      await makeService().queryShell({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      });
      expect(queryLedgerFilesResult).toHaveBeenLastCalledWith(
        expect.anything(),
        "main.beancount",
        expected,
        { repoPaths: undefined },
      );
      await makeService().queryShellText({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      });
      expect(queryLedgerFilesResult).toHaveBeenLastCalledWith(
        expect.anything(),
        "main.beancount",
        expected,
        { repoPaths: undefined },
      );
    },
  );

  it.each([
    ['SELECT count(*) FROM "postings"', "SELECT count(*) FROM  postings "],
    ['SELECT count(*) FROM "entries"', "SELECT count(*) FROM  entries "],
    ['SELECT count(*) FROM "accounts"', "SELECT count(*) FROM  accounts "],
    ["SELECT count(*) FROM payee", "SELECT count(*) FROM (payee)"],
    // A quoted column name in any case names no table: 0.25 folds a bare
    // PAYEE into the column, so it is sigilled to table-error as stock does.
    ['SELECT count(*) FROM "PAYEE"', "SELECT count(*) FROM #PAYEE "],
  ])(
    "keeps tables and the bare fold, and sigils a quoted column, for %s (w31-routine/526, w6/m14)",
    (query, expected) => {
      expect(normalizeBqlQueryForEngine(query)).toBe(expected);
    },
  );

  it("keeps a SELECT FROM entry-filter expression quoted, which the engine reads as the column (w31-routine/524, w31-routine/526, w6/m14)", () => {
    const query = 'SELECT date, payee FROM "payee" = payee';
    expect(normalizeBqlQueryForEngine(query)).toBe(query);
  });

  it("parenthesizes a trailing-terminator bare column after stripping ;", async () => {
    await makeService().queryShell({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: "SELECT count(*) FROM payee;",
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      "SELECT count(*) FROM (payee) ",
      { repoPaths: undefined },
    );
  });

  it("leaves the dual accounts on the table path", async () => {
    await makeService().queryShell({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: "SELECT account FROM accounts ORDER BY account LIMIT 2",
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      "SELECT account FROM accounts ORDER BY account LIMIT 2",
      { repoPaths: undefined },
    );
  });

  it.each([
    "SELECT DISTINCT * FROM payee LIMIT 1",
    "SELECT distinct * FROM payee LIMIT 1",
    "SELECT Distinct * FROM payee LIMIT 1",
    "select distinct * from payee limit 1",
    "SELECT * FROM payee WHERE year = 2026 LIMIT 1",
    "SELECT * FROM payee ORDER BY year LIMIT 1",
    "SELECT *, date FROM payee LIMIT 1",
    "SELECT date, * FROM payee LIMIT 1",
    "SELECT *, balance FROM payee LIMIT 1",
    "SELECT *, weight FROM payee LIMIT 1",
    "SELECT DISTINCT *, date FROM payee LIMIT 1",
  ])(
    "parenthesizes %s through the full pipeline without tripping idColumnError (w31-routine/496, w31-routine/516)",
    async (query) => {
      const expected = query.replace(/\bpayee\b/, "(payee)");
      await makeService().queryShell({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      });
      expect(queryLedgerFilesResult).toHaveBeenLastCalledWith(
        expect.anything(),
        "main.beancount",
        expected,
        { repoPaths: undefined },
      );
      await makeService().queryShellText({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      });
      expect(queryLedgerFilesResult).toHaveBeenLastCalledWith(
        expect.anything(),
        "main.beancount",
        expected,
        { repoPaths: undefined },
      );
      expect(idColumnError(normalizeBqlQueryForEngine(query))).toBeUndefined();
    },
  );

  it.each([
    "SELECT *, date FROM payee LIMIT 1",
    "SELECT date, * FROM payee LIMIT 1",
    "SELECT *, balance FROM payee LIMIT 1",
    "SELECT *, weight FROM payee LIMIT 1",
    "SELECT DISTINCT *, date FROM payee LIMIT 1",
  ])("does not trip idColumnError for %s (w31-routine/516)", (query) => {
    expect(idColumnError(normalizeBqlQueryForEngine(query))).toBeUndefined();
  });

  it.each([
    ["SELECT date FROM TRUE LIMIT 2", "SELECT date FROM (TRUE) LIMIT 2"],
    ["SELECT date FROM FALSE", "SELECT date FROM (FALSE)"],
    ["SELECT date FROM NULL", "SELECT date FROM (NULL)"],
    ["SELECT date FROM true LIMIT 2", "SELECT date FROM (true) LIMIT 2"],
    ["SELECT date FROM false", "SELECT date FROM (false)"],
    ["SELECT date FROM null", "SELECT date FROM (null)"],
    ["SELECT date FROM TRUE;", "SELECT date FROM (TRUE) "],
    [
      "SELECT date FROM (SELECT date FROM TRUE) LIMIT 2",
      "SELECT date FROM (SELECT date FROM (TRUE)) LIMIT 2",
    ],
    [
      "SELECT date FROM (SELECT date FROM FALSE)",
      "SELECT date FROM (SELECT date FROM (FALSE))",
    ],
    [
      "SELECT date FROM (SELECT date FROM NULL)",
      "SELECT date FROM (SELECT date FROM (NULL))",
    ],
    [
      "SELECT date FROM (SELECT date FROM true) LIMIT 2",
      "SELECT date FROM (SELECT date FROM (true)) LIMIT 2",
    ],
    [
      "SELECT date FROM TRUE AND year = 2026",
      "SELECT date FROM TRUE AND year = 2026",
    ],
    ['SELECT date FROM "true"', "SELECT date FROM #true "],
    [
      'SELECT date FROM (SELECT date FROM "true")',
      "SELECT date FROM (SELECT date FROM #true WHERE true )",
    ],
    ["SELECT date FROM #true", "SELECT date FROM #true"],
    [
      "SELECT date FROM (SELECT date FROM #true)",
      "SELECT date FROM (SELECT date FROM #true WHERE true)",
    ],
  ])(
    "normalizes bare, inner, quoted, and sigilled literal FROM %s (w31-routine/523)",
    async (query, expected) => {
      expect(normalizeBqlQueryForEngine(query)).toBe(expected);
      await makeService().queryShell({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      });
      expect(queryLedgerFilesResult).toHaveBeenLastCalledWith(
        expect.anything(),
        "main.beancount",
        expected,
        { repoPaths: undefined },
      );
    },
  );

  it("still refuses explicit id and aliased star over fold columns (w31-routine/516)", () => {
    expect(
      idColumnError(
        normalizeBqlQueryForEngine("SELECT *, id FROM payee LIMIT 1"),
      ),
    ).toBeDefined();
    expect(
      starAliasError(
        normalizeBqlQueryForEngine("SELECT * AS x FROM payee LIMIT 1"),
      ),
    ).toBeDefined();
  });
});
