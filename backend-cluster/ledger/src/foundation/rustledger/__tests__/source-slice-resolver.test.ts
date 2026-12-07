import type { FileMap } from "@rustledger/wasm";

const mockParseLedgerFilesInProcess = jest.fn();
const mockCreateBookedBlockParser = jest.fn();

jest.mock("../engine", () => ({
  parseLedgerFilesInProcess: (...args: unknown[]) =>
    mockParseLedgerFilesInProcess(...args),
}));
jest.mock("../booked-block-parser", () => ({
  createBookedBlockParser: () => mockCreateBookedBlockParser(),
}));

import { findEntrySliceWithFullLedger } from "../source-slice-resolver";

describe("findEntrySliceWithFullLedger", () => {
  it("uses full-ledger source details for an inventory-dependent entry ID", async () => {
    const sellSource =
      '2024-02-01 * "Sell"\n' +
      "  Assets:Broker  -5 HOOL {}\n" +
      "  Assets:Cash    600 USD\n" +
      "  Income:Gains\n";
    const files: FileMap = {
      "main.bean": 'include "buy.bean"\ninclude "sell.bean"\n',
      "buy.bean":
        '2024-01-02 * "Buy"\n' +
        "  Assets:Broker  10 HOOL {100 USD}\n" +
        "  Assets:Cash  -1000 USD\n",
      "sell.bean": sellSource,
    };
    mockParseLedgerFilesInProcess.mockResolvedValue({
      sourceDetails: {
        "booked-sell-id": { filename: "sell.bean", lineno: 1 },
      },
    });

    await expect(
      findEntrySliceWithFullLedger(files, "main.bean", "booked-sell-id"),
    ).resolves.toMatchObject({
      file: "sell.bean",
      slice: sellSource.trimEnd(),
      startLine: 0,
      localOccurrence: 0,
    });
    expect(mockParseLedgerFilesInProcess).toHaveBeenCalledWith(
      files,
      "main.bean",
      { includeSourceDetails: true },
    );
    expect(mockCreateBookedBlockParser).not.toHaveBeenCalled();
  });
});

// w31-routine/285: a directive stock's parser reads past an error on its line
// (`// 2026-02-01 * …`) is booked, but has no block of its own to write. The
// hash scan would find the byte-identical entry below it and write that one.
describe("an entry read past an error on its line", () => {
  it.each([
    '// 2024-02-01 * "Coffee"',
    '#review 2024-02-01 * "Coffee"',
    'old 2024-02-01 * "Coffee"',
  ])("resolves to no block, not to an identical entry's: %j", async (line) => {
    const coffee = ["  Assets:Cash  -5 USD", "  Expenses:Food"];
    const files: FileMap = {
      "main.bean": [
        line,
        ...coffee,
        "",
        '2024-02-01 * "Coffee"',
        ...coffee,
        "",
      ].join("\n"),
    };
    mockParseLedgerFilesInProcess.mockResolvedValue({
      sourceDetails: { "coffee-id": { filename: "main.bean", lineno: 1 } },
    });
    mockCreateBookedBlockParser.mockClear();

    await expect(
      findEntrySliceWithFullLedger(files, "main.bean", "coffee-id"),
    ).resolves.toBeNull();
    expect(mockCreateBookedBlockParser).not.toHaveBeenCalled();
  });

  it("still falls back to the hash scan for a dated line with no block", async () => {
    const files: FileMap = { "main.bean": '2024-02-01 * "Coffee"\n' };
    mockParseLedgerFilesInProcess.mockResolvedValue({
      sourceDetails: { "coffee-id": { filename: "other.bean", lineno: 1 } },
    });
    mockCreateBookedBlockParser.mockReset();
    mockCreateBookedBlockParser.mockResolvedValue(() => []);

    await expect(
      findEntrySliceWithFullLedger(files, "main.bean", "coffee-id"),
    ).resolves.toBeNull();
    expect(mockCreateBookedBlockParser).toHaveBeenCalled();
  });
});

// w31-routine/287: a dated line stock refuses partway books the entry later on it (a
// second date in front of the real one, two directives on one line). The
// line's block holds the text stock dropped too, so an edit of the entry
// would write over it: the entry resolves to no block.
describe("an entry read past a dated line's error", () => {
  it.each([
    '2024-01-31 2024-02-01 * "Coffee"',
    '2024-01-31 balance Assets:Cash 0 USD 2024-02-01 * "Coffee"',
  ])("resolves to no block: %j", async (line) => {
    const files: FileMap = {
      "main.bean": [line, "  Assets:Cash  -5 USD", "  Expenses:Food", ""].join(
        "\n",
      ),
    };
    mockParseLedgerFilesInProcess.mockResolvedValue({
      sourceDetails: { "coffee-id": { filename: "main.bean", lineno: 1 } },
    });
    mockCreateBookedBlockParser.mockClear();

    await expect(
      findEntrySliceWithFullLedger(files, "main.bean", "coffee-id"),
    ).resolves.toBeNull();
    expect(mockCreateBookedBlockParser).not.toHaveBeenCalled();
  });

  it("still resolves a dated line stock reads to its block", async () => {
    const files: FileMap = {
      "main.bean":
        '2024-02-01 * "Coffee" "paid 2024-01-31"\n  Assets:Cash  -5 USD\n  Expenses:Food\n',
    };
    mockParseLedgerFilesInProcess.mockResolvedValue({
      sourceDetails: { "coffee-id": { filename: "main.bean", lineno: 1 } },
    });

    await expect(
      findEntrySliceWithFullLedger(files, "main.bean", "coffee-id"),
    ).resolves.toMatchObject({ file: "main.bean", startLine: 0 });
  });

  // w31-routine/289: and one read from an indented line, a header run onto a
  // posting's line: its line's block is the transaction stock dropped.
  it("resolves an entry read from an indented line to no block", async () => {
    const files: FileMap = {
      "main.bean": [
        '2024-01-31 * "Bread"',
        '  Assets:Cash  -5 USD 2024-02-01 * "Coffee"',
        "  Assets:Cash  -5 USD",
        "  Expenses:Food",
        "",
      ].join("\n"),
    };
    mockParseLedgerFilesInProcess.mockResolvedValue({
      sourceDetails: { "coffee-id": { filename: "main.bean", lineno: 2 } },
    });
    mockCreateBookedBlockParser.mockClear();

    await expect(
      findEntrySliceWithFullLedger(files, "main.bean", "coffee-id"),
    ).resolves.toBeNull();
    expect(mockCreateBookedBlockParser).not.toHaveBeenCalled();
  });
});
