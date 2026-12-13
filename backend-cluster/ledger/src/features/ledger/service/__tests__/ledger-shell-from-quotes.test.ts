import type { QueryResult } from "@rustledger/wasm";
import { quotedColumnError } from "@/foundation/rustledger/quoted-column-guard";
import { BadUserInputError } from "@/shared/errors";
import { LedgerShellService } from "../ledger-shell-service";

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
  rows: [[3]],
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

// w23-routine/115: the engine silently ignores a quoted FROM name and runs in default
// postings scope, so the shell service unquotes valid-identifier FROM names
// first — routing quoted names through the same table path as unquoted ones.
describe("LedgerShellService quoted-FROM normalization", () => {
  beforeEach(() => {
    queryLedgerFilesResult.mockReset();
    queryLedgerFilesResult.mockResolvedValue(SUCCESS);
  });

  it("unquotes the FROM name in queryShell", async () => {
    await makeService().queryShell({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: 'SELECT count(*) FROM "entries" LIMIT 1',
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      "SELECT count(*) FROM  entries  LIMIT 1",
      { repoPaths: undefined },
    );
  });

  it("unquotes the FROM name in queryShellText", async () => {
    await makeService().queryShellText({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: 'SELECT count(*) FROM "entries" LIMIT 1',
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      "SELECT count(*) FROM  entries  LIMIT 1",
      { repoPaths: undefined },
    );
  });

  it("unquotes and neutralizes the terminator together", async () => {
    await makeService().queryShell({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: 'SELECT count(*) FROM "entries";',
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      "SELECT count(*) FROM  entries  ",
      { repoPaths: undefined },
    );
  });

  it.each([
    'BALANCES FROM "NETFLIX" = payee',
    "JOURNAL 'Assets:Bank:Checking' FROM \"NETFLIX\" = payee",
    'BALANCES FROM "Groceries" = narration',
    "BALANCES FROM \"Payee\" = 'TRADER JOES'",
    'BALANCES FROM "work" IN tags',
  ])(
    "preserves double-quoted string literals after FROM in non-SELECT queries (w31-routine/517): %s",
    async (query) => {
      await makeService().queryShell({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      });
      expect(queryLedgerFilesResult).toHaveBeenCalledWith(
        expect.anything(),
        "main.beancount",
        query,
        { repoPaths: undefined },
      );
    },
  );

  it.each([
    'SELECT date, payee FROM "NETFLIX" = payee',
    'SELECT date FROM "work" IN tags',
    'SELECT * FROM (SELECT date FROM "payee" = payee)',
  ])(
    "preserves SELECT FROM entry-filter quotes through queryShell (w31-routine/524): %s",
    async (query) => {
      await makeService().queryShell({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      });
      expect(queryLedgerFilesResult).toHaveBeenCalledWith(
        expect.anything(),
        "main.beancount",
        query,
        { repoPaths: undefined },
      );
    },
  );

  it.each([
    ['SELECT date, payee FROM "payee" = payee', "payee"],
    ['SELECT date, payee FROM "year" = 2026', "year"],
    ["SELECT date, payee FROM \"flag\" = '*'", "flag"],
    ['SELECT date FROM "payee" IS NOT NULL', "payee"],
    ['SELECT date FROM "year" BETWEEN 2025 AND 2026', "year"],
  ])(
    "forwards quoted SELECT FROM entry-filter columns intact so quotedColumnError refuses them in queryShell (w31-routine/524): %s",
    async (query, column) => {
      queryLedgerFilesResult.mockImplementation(
        async (_files: unknown, _entryPoint: string, normalized: string) =>
          quotedColumnError(normalized) ?? SUCCESS,
      );
      await expect(
        makeService().queryShell({
          ledgerId: "open_ledger/example",
          userId: undefined,
          query,
        }),
      ).rejects.toThrow(
        new BadUserInputError(
          `Invalid BQL query: Quoted identifiers are not supported by this query engine outside FROM: "${column}" reads as the string literal '${column}' here, while stock beanquery resolves the ${column} column. Use the bare column name (${column}) instead of the quoted spelling.`,
          "query",
        ),
      );
      expect(queryLedgerFilesResult).toHaveBeenCalledWith(
        expect.anything(),
        "main.beancount",
        query,
        { repoPaths: undefined },
      );
    },
  );
});
