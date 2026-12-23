import type { QueryResult } from "@rustledger/wasm";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { BadUserInputError } from "@/shared/errors";
import { LedgerShellService } from "../ledger-shell-service";

/**
 * w23-routine/016. Documented beanquery forms the pinned engine refuses came back as
 * its bare type error, which names no way forward. The engine is stubbed with
 * the messages rustledger 0.25.0 actually returns; `verify:rustledger` checks
 * the real engine still does, and that the named alternatives run.
 */
const queryLedgerFilesResultMock = jest.fn();
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  queryLedgerFilesResult: (...args: unknown[]) =>
    queryLedgerFilesResultMock(...args),
}));
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

const failure = (message: string): QueryResult =>
  ({
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase: "query",
        hint: null,
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  }) as QueryResult;

async function refusal(engineMessage: string): Promise<string> {
  queryLedgerFilesResultMock.mockResolvedValue(failure(engineMessage));
  const error = await new LedgerShellService(
    { getPublicApiClient: jest.fn().mockResolvedValue({}) } as never,
    {} as never,
  )
    .queryShellText({
      ledgerId: "open_ledger/example",
      userId: undefined,
      query: "SELECT 1",
    })
    .catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(BadUserInputError);
  return (error as Error).message;
}

beforeEach(() => {
  queryLedgerFilesResultMock.mockReset();
  jest.mocked(loadCachedFileMapForRepo).mockResolvedValue({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    sourceFiles: ["main.bean"],
    repoPaths: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  } as never);
});

describe("refusals for BQL forms this engine does not accept", () => {
  it.each([
    "Query execution error: type error: SUBSTR expects (string, int, [int])",
    "Query execution error: type error: ROUND second arg must be integer",
    "Query execution error: type error: ROOT second arg must be integer",
  ])(
    "names int(…) after the refusal of a decimal integer argument %p (w31-routine/641)",
    async (engineMessage) => {
      const message = await refusal(engineMessage);
      expect(message).toContain(engineMessage);
      expect(message).toContain("wrap any other");
      expect(message).toContain("in int(…)");
    },
  );

  it("names parent() after a negative root() count (w31-routine/641)", async () => {
    const message = await refusal(
      "Query execution error: type error: ROOT second arg must be a non-negative integer, got -1",
    );
    expect(message).toContain("got -1. Stock drops that many components");
    expect(message).toContain(
      "from -1 to -32 as stock does (root(account, -1))",
    );
    expect(message).toContain("nest parent() once for each component");
    expect(message).not.toContain("int(…)");
  });

  it("leaves any other refusal as the engine wrote it", async () => {
    expect(await refusal("syntax error at SELEKT")).toBe(
      "Invalid BQL query: syntax error at SELEKT",
    );
  });
});
