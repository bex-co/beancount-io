import type { DirectiveJson } from "@rustledger/wasm";
import { OperationNotAllowedError } from "@/shared/errors";
import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { findEntrySliceAsync } from "@/foundation/rustledger/source-slice-worker";
import {
  buildEntryIdMap,
  inheritDirectiveSourceId,
  markGeneratedDirective,
  parseLedgerFiles,
  seedDirectiveSourceIds,
  sliceSha256,
} from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";

/**
 * w5/m15: a document an `option "documents"` folder supplies has no line in
 * any ledger file. Its Entry Context answered NOT_FOUND, as for a stale hash,
 * and so did an edit or delete of it. It opens with its file instead, and a
 * write is refused naming that file.
 */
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

const findMock = findEntrySliceAsync as jest.Mock;
const commitMock = commitLedgerFiles as jest.Mock;

const FILE = "docs/Expenses/Food/Coffee/2026-08-05.receipt.txt";
const WRITTEN =
  '2026-08-04 document Expenses:Food:Coffee "docs/manual receipt.txt"';

function ledger() {
  const open = {
    type: "open",
    date: "2026-01-01",
    account: "Expenses:Food:Coffee",
    currencies: [],
  } as unknown as DirectiveJson;
  const written = {
    type: "document",
    date: "2026-08-04",
    account: "Expenses:Food:Coffee",
    path: "docs/manual receipt.txt",
  } as DirectiveJson;
  seedDirectiveSourceIds([open, written]);
  // As discovery makes one: after the source is seeded, with no source ID.
  const discovered = {
    type: "document",
    date: "2026-08-05",
    account: "Expenses:Food:Coffee",
    path: FILE,
  } as DirectiveJson;
  markGeneratedDirective(discovered);
  const directives = [open, written, discovered];
  const ids = buildEntryIdMap(directives);
  return {
    directives,
    writtenHash: ids.get(written)!,
    discoveredHash: ids.get(discovered)!,
  };
}

function serviceFor(directives: DirectiveJson[]) {
  (loadCachedFileMapForRepo as jest.Mock).mockResolvedValue({
    files: {
      "main.bean": `option "documents" "docs"\n2026-01-01 open Expenses:Food:Coffee\n${WRITTEN}\n`,
    },
    entryPoint: "main.bean",
    repoPaths: ["main.bean", "docs/manual receipt.txt", FILE],
    sourceFiles: ["main.bean"],
    managedPrices: [],
    managedPricePaths: [],
  });
  (parseLedgerFiles as jest.Mock).mockResolvedValue({ directives, errors: [] });
  findMock.mockReset();
  findMock.mockImplementation(async () => ({
    file: "main.bean",
    slice: WRITTEN,
    sha256: sliceSha256(WRITTEN),
    startLine: 2,
    endLine: 3,
    localOccurrence: 0,
  }));
  commitMock.mockReset();
  return new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
  );
}

const ledgerId = "alice/main";
const REFUSAL = `Operation 'edit discovered document' not allowed: ${FILE} is a document the ledger's "documents" folder supplies, with no line in any ledger file; rename, move or delete that file instead`;

describe("entry context for a document the documents folder supplies", () => {
  it("opens with its file and no source text", async () => {
    const { directives, discoveredHash } = ledger();
    const context = await serviceFor(directives).getContext({
      ledgerId,
      userId: undefined,
      entryHash: discoveredHash,
    });
    expect(context).toMatchObject({
      entry: {
        directive_type: "Document",
        date: "2026-08-05",
        account: "Expenses:Food:Coffee",
        entry_hash: discoveredHash,
      },
      slice: "",
      sha256sum: "",
      managed_source: null,
      generated_from: null,
      document_file: FILE,
    });
    // No ledger line is claimed for it.
    expect(
      (context.entry.meta as { lineno?: unknown } | undefined)?.lineno,
    ).toBeUndefined();
    expect(findMock).not.toHaveBeenCalled();
  });

  it("leaves a document line written in the ledger as it was", async () => {
    const { directives, writtenHash } = ledger();
    const context = await serviceFor(directives).getContext({
      ledgerId,
      userId: undefined,
      entryHash: writtenHash,
    });
    expect(context).toMatchObject({
      slice: WRITTEN,
      sha256sum: sliceSha256(WRITTEN),
      generated_from: null,
      document_file: null,
      entry: { meta: { filename: "main.bean", lineno: 3 } },
    });
  });

  it("is null on a plugin copy, which still names its source", async () => {
    const { directives } = ledger();
    const source = directives[1];
    const copy = { ...source, tags: ["copy"] } as DirectiveJson;
    inheritDirectiveSourceId(source, copy);
    markGeneratedDirective(copy);
    const stream = [...directives, copy];
    const ids = buildEntryIdMap(stream);
    const context = await serviceFor(stream).getContext({
      ledgerId,
      userId: undefined,
      entryHash: ids.get(copy)!,
    });
    expect(context.document_file).toBeNull();
    expect(context.generated_from).toBe(ids.get(source));
    expect(context.slice).toBe(WRITTEN);
  });
});

describe("a source write to a document the documents folder supplies", () => {
  const sha256sum = sliceSha256(WRITTEN);
  const writes: [
    string,
    (service: LedgerJournalService, entryHash: string) => Promise<unknown>,
  ][] = [
    [
      "update",
      (service, entryHash) =>
        service.updateSourceSlice({
          ledgerId,
          userId: "user-1",
          entryHash,
          sha256sum,
          newContent: '2026-08-05 document Expenses:Food:Coffee "other.txt"',
        }),
    ],
    [
      "delete",
      (service, entryHash) =>
        service.deleteSourceSlice({
          ledgerId,
          userId: "user-1",
          entryHash,
          sha256sum,
        }),
    ],
    [
      "batch delete",
      (service, entryHash) =>
        service.deleteMultiSourceSlices({
          ledgerId,
          userId: "user-1",
          entries: [{ entryHash, sha256sum }],
        }),
    ],
    [
      "move",
      (service, entryHash) =>
        service.moveSourceSlices({
          ledgerId,
          userId: "user-1",
          entries: [{ entryHash, sha256sum }],
          toPath: "documents.bean",
          includeFrom: "main.bean",
        }),
    ],
  ];

  it.each(writes)(
    "refuses to %s it by name, before looking for its text, and writes nothing",
    async (_label, write) => {
      const { directives, discoveredHash } = ledger();
      const attempt = write(serviceFor(directives), discoveredHash);
      await expect(attempt).rejects.toBeInstanceOf(OperationNotAllowedError);
      await expect(attempt).rejects.toThrow(REFUSAL);
      expect(findMock).not.toHaveBeenCalled();
      expect(commitMock).not.toHaveBeenCalled();
    },
  );

  it("refuses a batch that names it beside a written entry, all or nothing", async () => {
    const { directives, discoveredHash, writtenHash } = ledger();
    const attempt = serviceFor(directives).deleteMultiSourceSlices({
      ledgerId,
      userId: "user-1",
      entries: [
        { entryHash: writtenHash, sha256sum },
        { entryHash: discoveredHash, sha256sum },
      ],
    });
    await expect(attempt).rejects.toThrow(REFUSAL);
    expect(commitMock).not.toHaveBeenCalled();
  });
});
