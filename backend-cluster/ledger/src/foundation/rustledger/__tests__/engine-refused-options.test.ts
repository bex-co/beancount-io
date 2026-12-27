import type { BeancountError, FileMap } from "@rustledger/wasm";

/**
 * The parse reports a root option the reports refuse and the engine takes
 * (w23-routine/565), with no more engine runs and no more scans of the entry
 * file than before. The engine is stubbed (WASM-free) and reports
 * `mockErrors`; what the real one makes of such options is in
 * `scripts/kept-behaviour.ts`.
 */
let mockErrors: BeancountError[] = [];
const mockRuns: FileMap[] = [];
/** What each scan of the entry file gave: one asked for again gives the same. */
const mockScans = new Set<unknown>();

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: (files: FileMap) => {
        mockRuns.push(files);
        return {
          isValid: () => true,
          getErrors: () => mockErrors,
          getOptions: () => ({ title: null, operating_currencies: [] }),
          getDirectives: () => [],
          expandPads: () => ({
            directives: [],
            padding_transactions: [],
            errors: [],
          }),
          directiveCount: () => 0,
          free: () => undefined,
        };
      },
    },
  }),
}));
jest.mock("@/foundation/rustledger/plugins/collect-plugins", () => {
  const actual = jest.requireActual(
    "@/foundation/rustledger/plugins/collect-plugins",
  );
  return {
    ...actual,
    scanDirectives: (source: string) => {
      const scan = actual.scanDirectives(source);
      if (source.includes("include")) mockScans.add(scan);
      return scan;
    },
  };
});

// Imported AFTER the mocks so engine.ts picks up the stubbed loader.
import {
  clearLedgerSnapshotCache,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";

const parse = (main: string) =>
  parseLedgerFilesInProcess(
    {
      "main.bean": `${main}include "a.bean"\n`,
      "a.bean": "; nothing\n",
    },
    "main.bean",
  );

describe("parseLedgerFilesInProcess with a refused root option", () => {
  beforeEach(() => {
    clearLedgerSnapshotCache();
    mockErrors = [];
    mockRuns.length = 0;
    mockScans.clear();
  });

  it.each([
    ["a refused root", 'option "name_expenses" "支出"\n', [1]],
    ["a valid root", 'option "name_expenses" "Ausgaben"\n', []],
    ["no such option", 'option "title" "Home"\n', []],
  ])("reads the files once for %s", async (_, main, lines) => {
    const { errors, valid } = await parse(main);
    expect(errors.map(({ file, line }) => [file, line])).toEqual(
      lines.map((line) => ["main.bean", line]),
    );
    expect(valid).toBe(lines.length === 0);
    expect(mockRuns).toHaveLength(1);
    expect(mockScans.size).toBe(1);
  });
});
