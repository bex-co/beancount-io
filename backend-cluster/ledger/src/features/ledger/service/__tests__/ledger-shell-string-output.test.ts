import type { QueryResult } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { stringOutputError } from "@/foundation/rustledger/string-output";
import { BadUserInputError } from "@/shared/errors";
import { LedgerShellService } from "../ledger-shell-service";

const queryLedgerFilesResultMock = jest.fn();

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  queryLedgerFilesResult: (...args: unknown[]) =>
    queryLedgerFilesResultMock(...args),
}));
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

const loadFiles = jest.mocked(loadCachedFileMapForRepo);

function makeService() {
  return new LedgerShellService(
    { getPublicApiClient: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
  );
}

const params = { ledgerId: "open_ledger/example", userId: undefined };

/** w31-routine/386: an 80 KB query that built 1.6 GB and trapped rustledger 0.24.0. */
const REPRO = `SELECT subst('', '${"x".repeat(40_000)}', '${"y".repeat(40_000)}') LIMIT 1`;

// REST, GraphQL and MCP all reach these two through backend-v2's one shell
// service, which reads a 400 from this route as BAD_USER_INPUT.
describe("a query whose call builds too long a string", () => {
  beforeEach(() => {
    loadFiles.mockReset();
    queryLedgerFilesResultMock.mockReset();
  });

  it.each(["queryShell", "queryShellText"] as const)(
    "%s refuses it as bad user input before the ledger is loaded",
    async (method) => {
      const refusal = makeService()[method]({ ...params, query: REPRO });
      await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
      await expect(refusal).rejects.toThrow(
        /^Query refused: its subst\(\) at position 7 can build a string of up to 1,600,080,000 bytes on each row, more than the limit of 16,777,216\./,
      );
      expect(loadFiles).not.toHaveBeenCalled();
      expect(queryLedgerFilesResultMock).not.toHaveBeenCalled();
    },
  );

  it("names the worker's refusal over the ledger's longest values as bad user input", async () => {
    loadFiles.mockResolvedValue({
      files: { "main.beancount": "2016-01-01 open Assets:Cash USD\n" },
      entryPoint: "main.beancount",
      sourceFiles: ["main.beancount"],
      repoPaths: ["main.beancount"],
      managedPrices: [],
      managedPricePaths: [],
      ref: "HEAD",
    } as never);
    const query = `SELECT subst('', '${"x".repeat(1000)}', narration)`;
    queryLedgerFilesResultMock.mockResolvedValue(
      stringOutputError(query, () => ({
        text: 100_000,
        held: 100_000,
      })) satisfies QueryResult | undefined,
    );
    const refusal = makeService().queryShell({ ...params, query });
    await expect(refusal).rejects.toBeInstanceOf(BadUserInputError);
    await expect(refusal).rejects.toThrow(
      /^Invalid BQL query: Query refused: its subst\(\) at position 7 can build a string of up to 100,101,000 bytes on each row/,
    );
  });
});
