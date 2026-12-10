import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { findEntrySliceAsync } from "@/foundation/rustledger/source-slice-worker";
import { sliceSha256 } from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { NewLedgerErrorsError } from "@/shared/errors";

// w31-routine/170: an entry edit or delete that dropped the only `open` a budget
// relies on committed as clean, since bean-check never reads a `custom
// "budget"` account. The engine cannot boot under jest, so the parse is a
// stub that reports no errors, as the live engine does for this write
// (scripts/orphaned-budget.ts); the check reads the files themselves.
jest.mock("@/foundation/clients/load-cached-ledger-file-map", () => ({
  loadCachedFileMapForRepo: jest.fn(),
}));

jest.mock("@/features/ledger/operations/commit-ledger-files", () => {
  const actual = jest.requireActual(
    "@/features/ledger/operations/commit-ledger-files",
  );
  return { ...actual, commitLedgerFiles: jest.fn() };
});

jest.mock("@/foundation/rustledger", () => {
  const actual = jest.requireActual("@/foundation/rustledger");
  return { ...actual, parseLedgerFiles: jest.fn() };
});

jest.mock("@/foundation/rustledger/source-slice-worker", () => {
  const findEntrySliceAsync = jest.fn();
  return {
    findEntrySliceAsync,
    findEntrySlicesAsync: (
      files: unknown,
      entryPoint: unknown,
      hashes: string[],
    ) =>
      Promise.all(
        hashes.map((hash) => findEntrySliceAsync(files, entryPoint, hash)),
      ),
  };
});

import { parseLedgerFiles } from "@/foundation/rustledger";

const loadMock = loadCachedFileMapForRepo as jest.Mock;
const commitMock = commitLedgerFiles as jest.Mock;
const parseMock = parseLedgerFiles as jest.Mock;
const findMock = findEntrySliceAsync as jest.Mock;

const GROCERIES = "2026-01-01 open Expenses:Food:Groceries USD";
const COFFEE = "2026-01-01 open Expenses:Food:Coffee USD";
const BUDGET =
  '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 500.00 USD';
const ORPHANED =
  "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee";
/** Each entry a test names, by the hash it passes. */
const BLOCKS: Record<string, string> = {
  groceries: GROCERIES,
  coffee: COFFEE,
  budget: BUDGET,
};

let files: Record<string, string>;

beforeEach(() => {
  for (const mock of [loadMock, commitMock, parseMock, findMock])
    mock.mockReset();
  // accounts.bean opens both accounts; budgets.bean:2 budgets groceries.
  files = {
    "main.bean": 'include "accounts.bean"\ninclude "budgets.bean"\n',
    "accounts.bean": `${GROCERIES}\n${COFFEE}\n`,
    "budgets.bean": `* Budgets\n${BUDGET}\n`,
  };
  loadMock.mockImplementation(async () => ({
    files: { ...files },
    entryPoint: "main.bean",
    repoPaths: Object.keys(files),
    managedPrices: [],
    managedPricePaths: [],
  }));
  commitMock.mockImplementation(
    async (
      _client: unknown,
      _owner: string,
      _repo: string,
      transforms: Map<string, (current: string | null) => Promise<string>>,
    ) => {
      for (const [path, apply] of transforms)
        files[path] = await apply(files[path] ?? null);
      return { commit: "c1" };
    },
  );
  findMock.mockImplementation(
    async (fileMap: Record<string, string>, _entry: string, hash: string) => {
      const block = BLOCKS[hash];
      for (const [file, content] of Object.entries(fileMap)) {
        const startLine = content.split("\n").indexOf(block ?? "");
        if (block === undefined || startLine < 0) continue;
        return {
          file,
          slice: block,
          sha256: sliceSha256(block),
          startLine,
          endLine: startLine + 1,
          localOccurrence: 0,
        };
      }
      return null;
    },
  );
  parseMock.mockResolvedValue({
    directives: [],
    errors: [],
    sourceDetails: {},
  });
});

const journal = () =>
  new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  );
const params = { ledgerId: "alice/main", userId: "user-1" };
const ref = (hash: string) => ({
  entryHash: hash,
  sha256sum: sliceSha256(BLOCKS[hash] ?? ""),
});
const atBudget = (filename = "budgets.bean", lineno = 2) => ({
  message: ORPHANED,
  source: { filename, lineno },
});

describe("an entry write that drops the only open a budget relies on", () => {
  it("refuses the delete, the multi-delete and an edit to another account, naming the budget at its line", async () => {
    const refused = {
      constructor: NewLedgerErrorsError,
      message: expect.stringContaining(`${ORPHANED} (budgets.bean:2)`),
      metadata: { code: "NEW_LEDGER_ERRORS" },
    };
    await expect(
      journal().deleteSourceSlice({ ...params, ...ref("groceries") }),
    ).rejects.toMatchObject(refused);
    await expect(
      journal().deleteMultiSourceSlices({
        ...params,
        entries: [ref("groceries")],
      }),
    ).rejects.toMatchObject(refused);
    await expect(
      journal().updateSourceSlice({
        ...params,
        ...ref("groceries"),
        newContent: GROCERIES.replace("Groceries", "Grocery"),
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(
        `${ORPHANED}, Expenses:Food:Grocery (budgets.bean:2)`,
      ),
    });
    expect(commitMock).not.toHaveBeenCalled();
  });

  // w31-routine/450: Fava 1.31 reads a quoted first value as the budget's
  // account, so a budget written that way is orphaned the same way.
  it("refuses and previews it for a budget whose account is quoted", async () => {
    files["budgets.bean"] =
      `* Budgets\n${BUDGET.replace('budget" Expenses:Food:Groceries', 'budget" "Expenses:Food:Groceries"')}\n`;
    await expect(
      journal().deleteSourceSlice({ ...params, ...ref("groceries") }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(`${ORPHANED} (budgets.bean:2)`),
    });
    const preview = await journal().deleteSourceSlice({
      ...params,
      ...ref("groceries"),
      dryRun: true,
      allowInvalid: true,
    });
    expect(preview.validation.newErrors).toEqual([atBudget()]);
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("previews it as a new error, counted in errorsAfter", async () => {
    // backend-v2 sends every preview with allowInvalid (w23-routine/m7/t008).
    const preview = await journal().deleteSourceSlice({
      ...params,
      ...ref("groceries"),
      dryRun: true,
      allowInvalid: true,
    });
    expect(preview.validation).toEqual({
      errorsBefore: 0,
      errorsAfter: 1,
      newErrors: [atBudget()],
    });
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("names a budget below the open in its file at its line as it stands, and a forced commit at its line after", async () => {
    files["accounts.bean"] = `${GROCERIES}\n${COFFEE}\n${BUDGET}\n`;
    files["budgets.bean"] = "* Budgets\n";
    await expect(
      journal().deleteSourceSlice({ ...params, ...ref("groceries") }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(`${ORPHANED} (accounts.bean:3)`),
    });
    const preview = await journal().deleteSourceSlice({
      ...params,
      ...ref("groceries"),
      dryRun: true,
      allowInvalid: true,
    });
    expect(preview.validation.newErrors).toEqual([
      atBudget("accounts.bean", 3),
    ]);
    const forced = await journal().deleteSourceSlice({
      ...params,
      ...ref("groceries"),
      allowInvalid: true,
    });
    expect(forced.validation.newErrors).toEqual([atBudget("accounts.bean", 2)]);
    expect(files["accounts.bean"]).toBe(`${COFFEE}\n${BUDGET}\n`);
  });

  it("commits an edit that keeps the open, the open deleted with its budget, and another account's open", async () => {
    const redated = await journal().updateSourceSlice({
      ...params,
      ...ref("groceries"),
      newContent: GROCERIES.replace("2026-01-01", "2025-12-01"),
    });
    expect(redated.validation.newErrors).toEqual([]);
    BLOCKS.groceries = GROCERIES.replace("2026-01-01", "2025-12-01");
    try {
      const both = await journal().deleteMultiSourceSlices({
        ...params,
        entries: [ref("groceries"), ref("budget")],
      });
      expect(both.validation.newErrors).toEqual([]);
    } finally {
      BLOCKS.groceries = GROCERIES;
    }
    const other = await journal().deleteSourceSlice({
      ...params,
      ...ref("coffee"),
    });
    expect(other.validation.newErrors).toEqual([]);
    expect(commitMock).toHaveBeenCalledTimes(3);
    expect(files["accounts.bean"]).toBe("");
    expect(files["budgets.bean"]).toBe("* Budgets\n");
  });
});
