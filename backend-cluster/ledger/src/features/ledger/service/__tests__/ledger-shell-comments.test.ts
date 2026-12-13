import type { QueryResult } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import { LedgerShellService } from "../ledger-shell-service";

const queryLedgerFilesResult = jest.fn();

jest.mock("@/foundation/rustledger", () => ({
  // Only the engine call is stubbed; the mappers' real helpers must stay real
  // so this exercises the actual queryShell/queryShellText response paths.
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
  columns: ["account"],
  rows: [["Assets:US:BofA"]],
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

const COMMENTED = "/* qa comment */ SELECT account FROM accounts";
const PLAIN = "                 SELECT account FROM accounts";

describe("LedgerShellService block-comment normalization", () => {
  beforeEach(() => {
    queryLedgerFilesResult.mockReset();
    queryLedgerFilesResult.mockResolvedValue(SUCCESS);
  });

  // Both shell modes reach the same engine, so both must normalize — the
  // dashboard uses the structured mode and REST `text/plain` uses the text one.
  it("normalizes the query in queryShell", async () => {
    await makeService().queryShell({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: COMMENTED,
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      PLAIN,
      { repoPaths: undefined },
    );
  });

  it("normalizes the query in queryShellText", async () => {
    await makeService().queryShellText({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: COMMENTED,
    });
    expect(queryLedgerFilesResult).toHaveBeenCalledWith(
      expect.anything(),
      "main.beancount",
      PLAIN,
      { repoPaths: undefined },
    );
  });

  it("passes an uncommented query through untouched", async () => {
    const query = "SELECT account FROM accounts";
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
  });

  it("still rejects a query the engine reports as invalid", async () => {
    queryLedgerFilesResult.mockResolvedValue({
      columns: [],
      rows: [],
      errors: [{ severity: "error", message: "syntax error" }],
    } as unknown as QueryResult);

    await expect(
      makeService().queryShell({
        ledgerId: "open_ledger/example",
        userId: undefined,
        query: "/* c */ SELEKT account",
      }),
    ).rejects.toThrow();
  });

  it.each([
    ['SELECT date, narration WHERE payee = "ACME', "0022", 37, false],
    ["SELECT date, narration WHERE payee = 'ACME", "0027", 37, false],
    ['SELECT "unclosed', "0022", 7, false],
    ["SELECT date, narration WHERE payee = ‘Chichipotle’", "2018", 37, true],
    ["SELECT date WHERE narration ~ “Lunch” LIMIT 1", "201C", 30, true],
    ['SELECT "日本", \'unclosed', "0027", 17, false],
  ])(
    "reports the quote in %s before either shell mode runs",
    async (query, code, byte, typographic) => {
      const message = typographic
        ? `BQL uses a typographic quote (U+${code}) at byte ${byte}. Use straight quotes.`
        : `BQL string has no closing quote (U+${code}) at byte ${byte}.`;
      const service = makeService();
      const params = {
        ledgerId: "open_ledger/example",
        userId: undefined,
        query,
      };

      for (const method of ["queryShell", "queryShellText"] as const) {
        const result = service[method](params);
        await expect(result).rejects.toBeInstanceOf(BadUserInputError);
        await expect(result).rejects.toThrow(message);
      }
      expect(queryLedgerFilesResult).not.toHaveBeenCalled();
    },
  );

  it.each([
    `SELECT 'Trader Joe’s "market"' LIMIT 1`,
    `/* ' and “ are comment text */ SELECT account`,
    `SELECT account; -- today's “query”`,
    `SELECT 'backslash\\' LIMIT 1`,
  ])(
    "runs correctly quoted BQL and ignores comment punctuation in %s",
    async (query) => {
      await expect(
        makeService().queryShell({
          ledgerId: "open_ledger/example",
          userId: undefined,
          query,
        }),
      ).resolves.toBeDefined();
      expect(queryLedgerFilesResult).toHaveBeenCalledTimes(1);
    },
  );

  it("maps unsupported integer query results to BadUserInputError in both shell modes", async () => {
    const integerLimitResult = {
      columns: [],
      rows: [],
      errors: [
        {
          severity: "error",
          message:
            "can't be represented as a JavaScript number; use a decimal literal instead",
        },
      ],
    } as unknown as QueryResult;
    queryLedgerFilesResult.mockResolvedValue(integerLimitResult);
    const service = makeService();
    const params = {
      ledgerId: "open_ledger/example",
      userId: undefined as undefined,
      query: "SELECT 9007199254740993 AS value LIMIT 1",
    };

    await expect(service.queryShell(params)).rejects.toBeInstanceOf(
      BadUserInputError,
    );
    await expect(service.queryShellText(params)).rejects.toBeInstanceOf(
      BadUserInputError,
    );
  });
});
