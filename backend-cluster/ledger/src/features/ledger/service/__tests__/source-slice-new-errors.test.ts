import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { findEntrySliceAsync } from "@/foundation/rustledger/source-slice-worker";
import { sliceSha256 } from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import {
  ConflictError,
  NewLedgerErrorsError,
  UnbalancedTransactionError,
} from "@/shared/errors";

// Source-slice edits and deletes are refused when they would add a bean-check
// error, as structured adds are (w0/m2, w21/m1). The WASM engine cannot boot
// under jest, so a stub "engine" derives the errors from the file text: the
// 2026-08-29 Cash assertion fails unless FARMERS MARKET is dated before it,
// and a second `open` for Assets:Cash is an error wherever it sits.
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
    // A batch resolves each entry as the single lookup does (w1/237).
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

const FARMERS = [
  '2026-08-28 * "FARMERS MARKET"',
  "  Assets:Cash  -23.50 USD",
  "  Expenses:Food",
].join("\n");
const FARMERS_LATE = FARMERS.replace("2026-08-28", "2026-08-30");
const FARMERS_UNBALANCED = FARMERS.replace(
  "  Expenses:Food",
  "  Expenses:Food  23.00 USD",
);
const COFFEE = [
  '2026-08-31 * "COFFEE"',
  "  Assets:Cash  -3.00 USD",
  "  Expenses:Food",
].join("\n");
const DUPLICATE_OPEN = "2026-09-01 open Assets:Cash USD";

const BLOCKS: Record<string, string> = {
  farmers: FARMERS,
  "farmers-late": FARMERS_LATE,
  coffee: COFFEE,
};

function ledger(...blocks: string[]): string {
  return [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food USD",
    "",
    ...blocks.flatMap((block) => [block, ""]),
  ].join("\n");
}

const BALANCE = "2026-08-29 balance Assets:Cash 49.75 USD";

/** 1-based line of `text` in `content`, the way the engine reports it. */
function lineOf(content: string, text: string, occurrence = 0): number {
  const lines = content.split("\n");
  let seen = -1;
  return lines.findIndex((line) => line === text && ++seen === occurrence) + 1;
}

function fakeErrors(content: string) {
  const errors: { message: string; file: string; line: number }[] = [];
  if (!content.includes(FARMERS) && content.includes(BALANCE)) {
    errors.push({
      message:
        "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD",
      file: "main.bean",
      line: lineOf(content, BALANCE),
    });
  }
  if (content.includes(DUPLICATE_OPEN)) {
    errors.push({
      message: "Duplicate open directive for Assets:Cash",
      file: "main.bean",
      line: lineOf(content, DUPLICATE_OPEN),
    });
  }
  content.split("\n").forEach((line, index) => {
    if (line.includes("Expenses:Nope")) {
      errors.push({
        message: "Account Expenses:Nope was never opened",
        file: "main.bean",
        line: index + 1,
      });
    }
  });
  if (content.includes(FARMERS_UNBALANCED)) {
    errors.push({
      message: "Transaction does not balance: residual -0.50 USD",
      file: "main.bean",
      line: lineOf(content, FARMERS_UNBALANCED.split("\n")[0]),
    });
  }
  return errors;
}

let files: Record<string, string>;

function service() {
  return new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  );
}

beforeEach(() => {
  loadMock.mockReset();
  commitMock.mockReset();
  parseMock.mockReset();
  findMock.mockReset();
  loadMock.mockImplementation(async () => ({
    files: { ...files },
    entryPoint: "main.bean",
    repoPaths: ["main.bean"],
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
      for (const [path, apply] of transforms) {
        files[path] = await apply(files[path] ?? null);
      }
    },
  );
  findMock.mockImplementation(
    async (fileMap: Record<string, string>, _entry: string, hash: string) => {
      const block = BLOCKS[hash];
      const content = fileMap["main.bean"];
      if (!block || !content.includes(block)) return null;
      const startLine = lineOf(content, block.split("\n")[0]) - 1;
      return {
        file: "main.bean",
        slice: block,
        sha256: sliceSha256(block),
        startLine,
        endLine: startLine + block.split("\n").length,
        localOccurrence: 0,
      };
    },
  );
  parseMock.mockImplementation(async (fileMap: Record<string, string>) => ({
    directives: [],
    errors: fakeErrors(fileMap["main.bean"]),
    sourceDetails: {},
  }));
});

const LEDGER_ID = "alice/main";

const deleteFarmers = (allowInvalid?: boolean) =>
  service().deleteSourceSlice({
    ledgerId: LEDGER_ID,
    userId: "user-1",
    entryHash: "farmers",
    sha256sum: sliceSha256(FARMERS),
    allowInvalid,
  });

const redateFarmers = (allowInvalid?: boolean) =>
  service().updateSourceSlice({
    ledgerId: LEDGER_ID,
    userId: "user-1",
    entryHash: "farmers",
    sha256sum: sliceSha256(FARMERS),
    newContent: FARMERS_LATE,
    allowInvalid,
  });

describe("source-slice writes that would break the ledger", () => {
  beforeEach(() => {
    files = { "main.bean": ledger(FARMERS, BALANCE) };
  });

  it("refuses a delete the balance assertion depends on, committing nothing", async () => {
    const before = files["main.bean"];

    await expect(deleteFarmers()).rejects.toMatchObject({
      constructor: NewLedgerErrorsError,
      message: expect.stringMatching(
        new RegExp(
          `^this deletion would introduce 1 new bean-check error: Balance failed for Assets:Cash: expected 49\\.75 USD, got 73\\.25 USD \\(main\\.bean:${lineOf(before, BALANCE)}\\)$`,
        ),
      ),
      metadata: { code: "NEW_LEDGER_ERRORS", details: { action: "delete" } },
    });
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(before);
  });

  it("refuses re-dating the entry past the assertion", async () => {
    await expect(redateFarmers()).rejects.toMatchObject({
      message: expect.stringMatching(
        /^this edit would introduce 1 new bean-check error: Balance failed for Assets:Cash/,
      ),
    });
    expect(commitMock).not.toHaveBeenCalled();
  });

  // w23-routine/087: an edit whose only new error is imbalance reads UNBALANCED
  // like an add, not VALIDATION_FAILED.
  it("refuses an edit that unbalances the entry as UNBALANCED", async () => {
    files = { "main.bean": ledger(FARMERS) };
    const before = files["main.bean"];
    await expect(
      service().updateSourceSlice({
        ledgerId: LEDGER_ID,
        userId: "user-1",
        entryHash: "farmers",
        sha256sum: sliceSha256(FARMERS),
        newContent: FARMERS_UNBALANCED,
      }),
    ).rejects.toMatchObject({
      constructor: UnbalancedTransactionError,
      metadata: { code: "UNBALANCED", details: { residual: "-0.50 USD" } },
    });
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(before);
  });

  it("refuses a multi-delete that removes the entry", async () => {
    await expect(
      service().deleteMultiSourceSlices({
        ledgerId: LEDGER_ID,
        userId: "user-1",
        entries: [{ entryHash: "farmers", sha256sum: sliceSha256(FARMERS) }],
      }),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("commits the delete and the edit when allowInvalid asks for it", async () => {
    await redateFarmers(true);
    expect(files["main.bean"]).toContain(FARMERS_LATE);

    files = { "main.bean": ledger(FARMERS, BALANCE) };
    await deleteFarmers(true);
    expect(files["main.bean"]).not.toContain("FARMERS MARKET");
  });

  // w23-routine/161: allowInvalid suppresses only the refusal. The forced write
  // reports the projection it overrode.
  it("reports the projection on a forced breaking edit", async () => {
    const updated = await redateFarmers(true);
    expect(updated.validation.errorsBefore).toBe(0);
    expect(updated.validation.errorsAfter).toBe(1);
    expect(updated.validation.newErrors).toEqual([
      expect.objectContaining({
        message:
          "Balance failed for Assets:Cash: expected 49.75 USD, got 73.25 USD",
        source: { filename: "main.bean", lineno: expect.any(Number) },
      }),
    ]);
  });

  it("reports the projection on a forced breaking delete", async () => {
    const deleted = await deleteFarmers(true);
    expect(deleted.validation.errorsBefore).toBe(0);
    expect(deleted.validation.errorsAfter).toBe(1);
    expect(deleted.validation.newErrors).toHaveLength(1);
  });

  it("reports the projection on a forced breaking multi-delete", async () => {
    const deleted = await service().deleteMultiSourceSlices({
      ledgerId: LEDGER_ID,
      userId: "user-1",
      entries: [{ entryHash: "farmers", sha256sum: sliceSha256(FARMERS) }],
      allowInvalid: true,
    });
    expect(deleted.validation.errorsBefore).toBe(0);
    expect(deleted.validation.errorsAfter).toBe(1);
    expect(deleted.validation.newErrors).toHaveLength(1);
  });

  it("checks the entry's checksum before projecting anything", async () => {
    await expect(
      service().deleteSourceSlice({
        ledgerId: LEDGER_ID,
        userId: "user-1",
        entryHash: "farmers",
        sha256sum: sliceSha256("stale"),
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(parseMock).toHaveBeenCalledTimes(1);
    expect(commitMock).not.toHaveBeenCalled();
  });
});

// A preview runs the same projection check as a commit (w23-routine/m7/t008): the
// refusal happens before the commit is skipped, so a breaking preview
// refuses and allowInvalid previews the breaking change instead.
describe("source-slice previews that would break the ledger", () => {
  beforeEach(() => {
    files = { "main.bean": ledger(FARMERS, BALANCE) };
  });

  it("refuses a breaking update on a preview, committing nothing", async () => {
    const before = files["main.bean"];
    await expect(
      service().updateSourceSlice({
        ledgerId: LEDGER_ID,
        userId: "user-1",
        entryHash: "farmers",
        sha256sum: sliceSha256(FARMERS),
        newContent: FARMERS_LATE,
        dryRun: true,
      }),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(before);
  });

  it("refuses a breaking delete on a preview, committing nothing", async () => {
    const before = files["main.bean"];
    await expect(
      service().deleteSourceSlice({
        ledgerId: LEDGER_ID,
        userId: "user-1",
        entryHash: "farmers",
        sha256sum: sliceSha256(FARMERS),
        dryRun: true,
      }),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(before);
  });

  it("refuses a breaking multi-delete on a preview, committing nothing", async () => {
    const before = files["main.bean"];
    await expect(
      service().deleteMultiSourceSlices({
        ledgerId: LEDGER_ID,
        userId: "user-1",
        entries: [{ entryHash: "farmers", sha256sum: sliceSha256(FARMERS) }],
        dryRun: true,
      }),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(before);
  });

  it("previews the breaking change when allowInvalid asks for it", async () => {
    const before = files["main.bean"];
    const updated = await service().updateSourceSlice({
      ledgerId: LEDGER_ID,
      userId: "user-1",
      entryHash: "farmers",
      sha256sum: sliceSha256(FARMERS),
      newContent: FARMERS_LATE,
      allowInvalid: true,
      dryRun: true,
    });
    expect(updated.message).toBe("Would update the entry");
    expect(updated.preview).toEqual([
      { path: "main.bean", text: expect.stringContaining("2026-08-30") },
    ]);
    // w23-routine/161: the breaking preview names what it would add.
    expect(updated.validation.errorsBefore).toBe(0);
    expect(updated.validation.errorsAfter).toBe(1);
    expect(updated.validation.newErrors).toHaveLength(1);
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(before);
  });
});

/** The `file:line`s a refused write names in its message. */
async function refusedAt(refused: Promise<unknown>): Promise<string[]> {
  const error = await refused.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(NewLedgerErrorsError);
  return (error as Error).message.match(/main\.bean:\d+/g) ?? [];
}

/** The `file:line` of each new error a write reports. */
const reportedAt = (validation: {
  newErrors: { source?: { filename: string; lineno: number } | null }[];
}) =>
  validation.newErrors.map(
    ({ source }) => source && `${source.filename}:${source.lineno}`,
  );

// w31-routine/101: a delete that commits nothing names each new error where the
// reader finds it, in the file as it stands, so the preview an agent runs
// first agrees with the refusal of the same call (w5/1202). A committed
// delete names the line the error has after the cut.
describe("where a delete's new errors are reported", () => {
  // COFFEE sits between FARMERS and the assertion, so a multi-delete cuts two
  // blocks above the error, each with the blank line that separated it.
  beforeEach(() => {
    files = { "main.bean": ledger(FARMERS, COFFEE, BALANCE) };
  });

  const deleteOne = (opts: { allowInvalid?: boolean; dryRun?: boolean }) =>
    service().deleteSourceSlice({
      ledgerId: LEDGER_ID,
      userId: "user-1",
      entryHash: "farmers",
      sha256sum: sliceSha256(FARMERS),
      ...opts,
    });

  const deleteBoth = (opts: { allowInvalid?: boolean; dryRun?: boolean }) =>
    service().deleteMultiSourceSlices({
      ledgerId: LEDGER_ID,
      userId: "user-1",
      entries: [
        { entryHash: "farmers", sha256sum: sliceSha256(FARMERS) },
        { entryHash: "coffee", sha256sum: sliceSha256(COFFEE) },
      ],
      ...opts,
    });

  it.each([
    ["deleteSourceSlice", deleteOne],
    ["deleteMultiSourceSlices", deleteBoth],
  ])(
    "%s previews the line the refusal names, in the file as it stands",
    async (_name, remove) => {
      const before = files["main.bean"];
      const current = `main.bean:${lineOf(before, BALANCE)}`;

      expect(await refusedAt(remove({}))).toEqual([current]);
      // backend-v2 sends every preview with allowInvalid (w23-routine/m7/t008).
      const preview = await remove({ allowInvalid: true, dryRun: true });

      expect(reportedAt(preview.validation)).toEqual([current]);
      expect(commitMock).not.toHaveBeenCalled();
      expect(files["main.bean"]).toBe(before);
    },
  );

  it.each([
    ["deleteSourceSlice", deleteOne],
    ["deleteMultiSourceSlices", deleteBoth],
  ])(
    "%s reports the line after the cut once a forced delete commits",
    async (_name, remove) => {
      const before = files["main.bean"];

      const deleted = await remove({ allowInvalid: true });

      const after = files["main.bean"];
      expect(after).not.toBe(before);
      expect(lineOf(after, BALANCE)).toBeLessThan(lineOf(before, BALANCE));
      expect(reportedAt(deleted.validation)).toEqual([
        `main.bean:${lineOf(after, BALANCE)}`,
      ]);
    },
  );
});

// w31-routine/116: an edit that makes an entry longer or shorter moves every line
// below it, so the projection reported the assertion under the edit one line
// off. A preview and a refusal name it where the reader finds it; a forced
// commit names the line it has after the edit, and an error inside the new
// text keeps its line there.
describe("where an edit's new errors are reported", () => {
  beforeEach(() => {
    files = { "main.bean": ledger(FARMERS, COFFEE, BALANCE) };
  });

  // The note's edit: one posting longer, so the assertion no longer holds.
  const LONGER = [
    '2026-08-28 * "FARMERS MARKET"',
    "  Assets:Cash  -24.50 USD",
    "  Expenses:Food  23.50 USD",
    "  Expenses:Food  1.00 USD",
  ].join("\n");
  const SHORTER = '2026-08-28 * "FARMERS MARKET"\n  Assets:Cash  -23.50 USD';
  const UNOPENED = `${LONGER}\n  Expenses:Nope  0.00 USD`;

  const edit = (
    newContent: string,
    opts: { allowInvalid?: boolean; dryRun?: boolean },
  ) =>
    service().updateSourceSlice({
      ledgerId: LEDGER_ID,
      userId: "user-1",
      entryHash: "farmers",
      sha256sum: sliceSha256(FARMERS),
      newContent,
      ...opts,
    });

  it.each([
    ["one line longer", LONGER],
    ["one line shorter", SHORTER],
  ])(
    "previews and refuses an entry made %s at the assertion's current line",
    async (_name, newContent) => {
      const before = files["main.bean"];
      const current = `main.bean:${lineOf(before, BALANCE)}`;

      expect(await refusedAt(edit(newContent, {}))).toEqual([current]);
      // backend-v2 sends every preview with allowInvalid (w23-routine/m7/t008).
      const preview = await edit(newContent, {
        allowInvalid: true,
        dryRun: true,
      });

      expect(reportedAt(preview.validation)).toEqual([current]);
      expect(commitMock).not.toHaveBeenCalled();
      expect(files["main.bean"]).toBe(before);
    },
  );

  it("keeps the edited text's own line for an error inside it", async () => {
    const before = files["main.bean"];
    const preview = await edit(UNOPENED, { allowInvalid: true, dryRun: true });
    const written = before.replace(FARMERS, UNOPENED);
    const expected = [
      `main.bean:${lineOf(before, BALANCE)}`,
      `main.bean:${lineOf(written, "  Expenses:Nope  0.00 USD")}`,
    ].sort();

    expect(reportedAt(preview.validation).sort()).toEqual(expected);
    // The refusal cites the same lines: the rewritten entry's line counts
    // from where the entry starts, which an editor maps onto its own
    // (w23-routine/431 names only an added entry instead).
    expect((await refusedAt(edit(UNOPENED, {}))).sort()).toEqual(expected);
  });

  it("reports the line after the edit once a forced edit commits", async () => {
    const before = files["main.bean"];

    const updated = await edit(LONGER, { allowInvalid: true });

    const after = files["main.bean"];
    expect(lineOf(after, BALANCE)).toBe(lineOf(before, BALANCE) + 1);
    expect(reportedAt(updated.validation)).toEqual([
      `main.bean:${lineOf(after, BALANCE)}`,
    ]);
  });
});

describe("source-slice writes on a ledger that already has errors", () => {
  it("does not count an existing error that the write only moved", async () => {
    // Deleting COFFEE shifts the duplicate open three lines up.
    files = { "main.bean": ledger(FARMERS, BALANCE, COFFEE, DUPLICATE_OPEN) };

    const deleted = await service().deleteSourceSlice({
      ledgerId: LEDGER_ID,
      userId: "user-1",
      entryHash: "coffee",
      sha256sum: sliceSha256(COFFEE),
    });

    expect(files["main.bean"]).not.toContain("COFFEE");
    // w23-routine/042: the file the delete rewrote, for MCP's `wrote`.
    expect(deleted.files).toEqual(["main.bean"]);
  });

  it("commits an edit that fixes the existing error", async () => {
    files = { "main.bean": ledger(FARMERS_LATE, BALANCE) };

    await service().updateSourceSlice({
      ledgerId: LEDGER_ID,
      userId: "user-1",
      entryHash: "farmers-late",
      sha256sum: sliceSha256(FARMERS_LATE),
      newContent: FARMERS,
    });

    expect(files["main.bean"]).toContain(FARMERS);
  });
});
