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

const failure = (message: string, phase = "query"): QueryResult =>
  ({
    columns: [],
    rows: [],
    errors: [
      {
        message,
        code: null,
        phase,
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

async function refusal(engineMessage: string, phase?: string) {
  queryLedgerFilesResultMock.mockResolvedValue(failure(engineMessage, phase));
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
    "Query execution error: type error: negation requires numeric value",
    "Query execution error: type error: Cannot negate non-numeric value",
  ])("names neg() for a minus it refuses: %s", async (engineMessage) => {
    const message = await refusal(engineMessage);
    expect(message).toContain(engineMessage);
    expect(message).toContain("write neg(cost_number) for -cost_number");
  });

  it("names the row per currency for a sum() of an inventory", async () => {
    const engineMessage =
      "Query execution error: type error: SUM requires numeric or position value";
    const message = await refusal(engineMessage);
    expect(message).toContain(engineMessage);
    expect(message).toContain(
      "select currency(weight) AS currency, sum(number(weight)) AS total and add currency to its GROUP BY",
    );
    expect(message).toContain("only('USD', sum(weight)) AS total");
  });

  it("names the unquoted date and the number of an amount for values of two types", async () => {
    const engineMessage =
      "Query execution error: type error: cannot compare values";
    const message = await refusal(engineMessage);
    expect(message).toContain(engineMessage);
    expect(message).toContain(
      "without quotes (date >= 2026-06-01, year = 2026)",
    );
    expect(message).toContain("number(units(position)) > 50");
    // Quotes are not the only cause: a BETWEEN over a NULL says the same.
    expect(message).toContain("write x >= low AND x <= high");
  });

  it("leaves any other refusal as the engine wrote it", async () => {
    expect(await refusal("syntax error at SELEKT")).toBe(
      "Invalid BQL query: syntax error at SELEKT",
    );
  });

  it("does not call a ledger no query can read an invalid query", async () => {
    const message = "BQL cannot read this ledger: no matching lot";
    expect(await refusal(message, "validate")).toBe(message);
  });
});
