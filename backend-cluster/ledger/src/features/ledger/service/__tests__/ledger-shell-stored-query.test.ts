import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import { MAX_OPERATOR_CHAIN } from "../bql-complexity";
import { LedgerShellService } from "../ledger-shell-service";

const parseLedgerFiles = jest.fn();
const queryLedgerFilesResult = jest.fn();
const getPublicApiClient = jest.fn();

jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  parseLedgerFiles: (...args: unknown[]) => parseLedgerFiles(...args),
  queryLedgerFilesResult: (...args: unknown[]) =>
    queryLedgerFilesResult(...args),
}));

jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(async () => ({
    files: { "main.bean": "" },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
  })),
}));

const bql = "SELECT account FROM postings WHERE account ~ 'Cash'";
const nameWithQuotes = String.raw`a "quoted" \ name`;
const params = { ledgerId: "synthetic/queries", userId: "reader" };
const stored = (name: string, query_string = bql): DirectiveJson => ({
  type: "query",
  date: "2026-01-05",
  name,
  query_string,
});

const service = new LedgerShellService(
  { getPublicApiClient } as never,
  {} as never,
);
const run = (query: string) => service.queryShell({ ...params, query });

describe("running stored BQL", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getPublicApiClient.mockResolvedValue({});
    parseLedgerFiles.mockResolvedValue({
      directives: [
        stored("qa-cash"),
        stored("cash accounts"),
        stored(nameWithQuotes),
      ],
    });
    queryLedgerFilesResult.mockResolvedValue({
      columns: ["account"],
      rows: [["Assets:Cash"]],
      errors: [],
    });
  });

  it.each([
    "run qa-cash",
    'RUN "cash accounts"',
    ".run qa-cash;",
    "run 'cash accounts'",
    String.raw`run cash\ accounts`,
    String.raw`run "a \"quoted\" \\ name"`,
  ])(
    "passes the text of %s through the ordinary BQL pipeline",
    async (command) => {
      const result = await run(bql);
      const direct = queryLedgerFilesResult.mock.calls[0];
      queryLedgerFilesResult.mockClear();

      await expect(run(command)).resolves.toEqual(result);
      expect(result.table?.rows).toEqual([["Assets:Cash"]]);
      expect(queryLedgerFilesResult).toHaveBeenCalledTimes(1);
      expect(queryLedgerFilesResult).toHaveBeenCalledWith(...direct);
    },
  );

  it.each(["run", ".RUN;"])("lists the names for %s", async (command) => {
    const result = run(command);
    await expect(result).rejects.toBeInstanceOf(BadUserInputError);
    await expect(result).rejects.toThrow(
      /stored query name:.*qa-cash.*cash accounts/,
    );
    expect(queryLedgerFilesResult).not.toHaveBeenCalled();
  });

  it("reports an empty ledger and an unknown name", async () => {
    parseLedgerFiles.mockResolvedValue({ directives: [] });
    await expect(run("run")).rejects.toThrow(
      "This ledger has no stored queries.",
    );
    const result = run("run nope");
    await expect(result).rejects.toBeInstanceOf(BadUserInputError);
    await expect(result).rejects.toThrow("Query 'nope' not found.");
    expect(queryLedgerFilesResult).not.toHaveBeenCalled();
  });

  it.each([
    ["run a b", "run accepts one stored query name."],
    ['run "unclosed', "Close the quote in the stored query name."],
    ["run trailing\\", "Complete the escape in the stored query name."],
  ])("explains the invalid command %s", async (command, message) => {
    await expect(run(command)).rejects.toThrow(message);
    expect(queryLedgerFilesResult).not.toHaveBeenCalled();
  });

  it("checks access before reading stored queries", async () => {
    const failure = new Error("access denied");
    getPublicApiClient.mockRejectedValue(failure);
    await expect(run("run qa-cash")).rejects.toBe(failure);
    expect(getPublicApiClient).toHaveBeenCalledWith(
      params.ledgerId,
      params.userId,
    );
    expect(parseLedgerFiles).not.toHaveBeenCalled();
    expect(queryLedgerFilesResult).not.toHaveBeenCalled();
  });

  it("reports quote offsets from the stored BQL rather than the run command", async () => {
    parseLedgerFiles.mockResolvedValue({
      directives: [stored("malformed", `SELECT "日本", 'unclosed`)],
    });

    await expect(run("run malformed")).rejects.toThrow(
      "BQL string has no closing quote (U+0027) at byte 17.",
    );
    expect(queryLedgerFilesResult).not.toHaveBeenCalled();
  });

  it("applies the complexity check to a stored query body", async () => {
    const expensive = `SELECT 1${" + 1".repeat(MAX_OPERATOR_CHAIN + 1)}`;
    parseLedgerFiles.mockResolvedValue({
      directives: [stored("costly", expensive)],
    });
    const direct = run(expensive);
    await expect(direct).rejects.toBeInstanceOf(BadUserInputError);
    await expect(run("run costly")).rejects.toEqual(
      await direct.catch((error: unknown) => error),
    );
    expect(queryLedgerFilesResult).not.toHaveBeenCalled();
  });
});
