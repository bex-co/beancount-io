import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { findEntrySliceAsync } from "@/foundation/rustledger/source-slice-worker";
import {
  buildEntryIdMap,
  sliceSha256,
  splitIntoBlocks,
} from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { NewLedgerErrorsError } from "@/shared/errors";
import type { DirectiveJson } from "@rustledger/wasm";

/**
 * w1/m45/t002 — moving entries into another file: the real service logic
 * (slice location, the batch delete's re-locating transform, the append, the
 * include line, the projection gate) over a stubbed parse, as the other
 * source-slice tests run it; the WASM engine cannot boot under jest.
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

const txn = (day: string, narration: string) =>
  [
    `2026-08-${day} * "${narration}"`,
    "  Expenses:Food  4.00 USD",
    "  Assets:Cash",
  ].join("\n");
const TEA = txn("04", "Tea");
const CAKE = txn("09", "Cake");
const directive = (day: string, narration: string) =>
  ({
    type: "transaction",
    date: `2026-08-${day}`,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "4.00", currency: "USD" } },
      { account: "Assets:Cash" },
    ],
  }) as DirectiveJson;
const TEA_D = directive("04", "Tea");
const CAKE_D = directive("09", "Cake");
const IDS = buildEntryIdMap([TEA_D, CAKE_D]);
const TEA_ID = IDS.get(TEA_D)!;
const CAKE_ID = IDS.get(CAKE_D)!;

const MAIN = [
  "2026-01-01 open Expenses:Food USD",
  "2026-01-01 open Assets:Cash USD",
  'include "2026.bean"',
  "",
  CAKE,
  "",
  TEA,
  "",
].join("\n");

let files: Record<string, string>;
let sourceFiles: string[];
let breaking = false;

function service() {
  return new LedgerJournalService(
    { getPublicApiClient: jest.fn() } as never,
    {} as never,
    undefined,
  );
}

beforeEach(() => {
  files = { "main.bean": MAIN, "2026.bean": "; this year\n" };
  sourceFiles = ["main.bean", "2026.bean"];
  breaking = false;
  [loadMock, commitMock, parseMock, findMock].forEach((mock) =>
    mock.mockReset(),
  );
  loadMock.mockImplementation(async () => ({
    files,
    entryPoint: "main.bean",
    repoPaths: Object.keys(files),
    sourceFiles,
    managedPrices: [],
    managedPricePaths: [],
  }));
  commitMock.mockImplementation(
    async (
      _c: unknown,
      _o: string,
      _r: string,
      transforms: Map<string, (current: string | null) => string>,
    ) => {
      for (const [path, apply] of transforms)
        files[path] = await apply(files[path] ?? null);
      return { commit: "c0ffee" };
    },
  );
  findMock.mockImplementation(
    async (_f: unknown, _e: unknown, hash: string) => {
      const text = hash === TEA_ID ? TEA : hash === CAKE_ID ? CAKE : null;
      if (text === null) return null;
      const startLine = MAIN.split("\n").indexOf(text.split("\n")[0]);
      return {
        file: "main.bean",
        slice: text,
        sha256: sliceSha256(text),
        startLine,
        endLine: startLine + 3,
        localOccurrence: 0,
      };
    },
  );
  // The projection reports a new error only when `breaking` and the entries left main.bean.
  parseMock.mockImplementation(async (fileMap: Record<string, string>) => ({
    directives: [TEA_D, CAKE_D],
    errors:
      breaking && !String(fileMap["main.bean"]).includes("Tea")
        ? [
            {
              message: "Balance failed for 'Assets:Cash'",
              source: { filename: "main.bean", lineno: 1 },
            },
          ]
        : [],
    sourceDetails: {},
  }));
});

const move = (
  input: Partial<Parameters<LedgerJournalService["moveSourceSlices"]>[0]> = {},
) =>
  service().moveSourceSlices({
    ledgerId: "alice/main",
    userId: "user-1",
    entries: [
      { entryHash: TEA_ID, sha256sum: sliceSha256(TEA) },
      { entryHash: CAKE_ID, sha256sum: sliceSha256(CAKE) },
    ],
    toPath: "2026.bean",
    ...input,
  });

describe("moveSourceSlices (w1/m45)", () => {
  it("moves entries into an included file in one commit, in ledger order, byte for byte", async () => {
    const result = await move();
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(files["main.bean"]).not.toContain("Tea");
    expect(files["main.bean"]).not.toContain("Cake");
    expect(files["main.bean"]).toContain('include "2026.bean"');
    // Cake comes first in main.bean, so it comes first in the target.
    expect(files["2026.bean"]).toBe(`; this year\n\n${CAKE}\n\n${TEA}\n`);
    expect(result).toMatchObject({
      message: "Moved 2 entries to 2026.bean",
      movedHashes: [CAKE_ID, TEA_ID],
      includeAdded: false,
      commit: "c0ffee",
    });
    expect(result.files.sort()).toEqual(["2026.bean", "main.bean"]);
  });

  it("creates a new target and adds its include in the same commit", async () => {
    const result = await move({
      toPath: "2026/08.bean",
      includeFrom: "main.bean",
    });
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(files["2026/08.bean"]).toBe(`${CAKE}\n\n${TEA}\n`);
    expect(
      files["main.bean"].trimEnd().endsWith('include "2026/08.bean"'),
    ).toBe(true);
    expect(files["main.bean"]).not.toContain("Tea");
    expect(result.includeAdded).toBe(true);
    expect(result.message).toBe(
      "Moved 2 entries to 2026/08.bean; main.bean now includes it",
    );
  });

  it("writes the include relative to includeFrom's folder", async () => {
    files["2026.bean"] = "; this year\n";
    await move({ toPath: "2026/08.bean", includeFrom: "2026.bean" });
    expect(
      files["2026.bean"].trimEnd().endsWith('include "2026/08.bean"'),
    ).toBe(true);
    files = { "main.bean": MAIN, "years/2026.bean": "" };
    sourceFiles = ["main.bean", "years/2026.bean"];
    await move({ toPath: "years/08.bean", includeFrom: "years/2026.bean" });
    expect(files["years/2026.bean"].trimEnd()).toBe('include "08.bean"');
  });

  it("appends in the target's own line ending, and places the include after the last one (w1/m45/t007)", async () => {
    files["2026.bean"] = "; this year\r\n; second line\r\n";
    await move();
    expect(files["2026.bean"]).toBe(
      `; this year\r\n; second line\r\n\r\n${CAKE.replace(/\n/g, "\r\n")}\r\n\r\n${TEA.replace(/\n/g, "\r\n")}\r\n`,
    );
    files = { "main.bean": `${MAIN}; footer\n`, "2026.bean": "" };
    await move({ toPath: "2026/09.bean", includeFrom: "main.bean" });
    const lines = files["main.bean"].split("\n");
    // Beside main.bean's other include, not after its footer.
    expect(lines[lines.indexOf('include "2026.bean"') + 1]).toBe(
      'include "2026/09.bean"',
    );
    expect(lines.at(-2)).toBe("; footer");
  });

  it("refuses a new target name that is not portable, as file creation does", async () => {
    await expect(
      move({ toPath: 'a "b".bean', includeFrom: "main.bean" }),
    ).rejects.toThrow(/Windows cannot store/);
    expect(commitMock).not.toHaveBeenCalled();
  });

  // w31-routine/093: a bracketed path is portable on disk, but writing `include` for
  // it expands as a glob on load.
  it.each([false, true])(
    "refuses adding an include for a bracketed toPath (dryRun=%s)",
    async (dryRun) => {
      await expect(
        move({ toPath: "books/q[1].bean", includeFrom: "main.bean", dryRun }),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringMatching(/toPath.*glob metacharacter/),
      });
      // Even when the relative target omits the bracketed folder, the resolved
      // path still contains `[` and is treated as a glob by the loader.
      files["dir[1]/index.bean"] = "";
      sourceFiles = ["main.bean", "2026.bean", "dir[1]/index.bean"];
      await expect(
        move({
          toPath: "dir[1]/target.bean",
          includeFrom: "dir[1]/index.bean",
          dryRun,
        }),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringMatching(/toPath.*glob metacharacter/),
      });
      expect(commitMock).not.toHaveBeenCalled();
    },
  );

  it("still allows moving into a bracketed file already loaded by the ledger", async () => {
    files["books/q[1].bean"] = "; loaded by glob\n";
    sourceFiles = ["main.bean", "2026.bean", "books/q[1].bean"];
    const result = await move({ toPath: "books/q[1].bean" });
    expect(result.includeAdded).toBe(false);
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(files["books/q[1].bean"]).toContain("Tea");
  });

  it("previews without committing", async () => {
    const result = await move({
      dryRun: true,
      toPath: "2026/08.bean",
      includeFrom: "main.bean",
    });
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(MAIN);
    expect(result.message).toBe(
      "Would move 2 entries to 2026/08.bean; main.bean would include it",
    );
    expect(result.preview).toEqual([
      { path: "main.bean", text: CAKE },
      { path: "main.bean", text: TEA },
    ]);
  });

  // w31-routine/332: reach was read on the files loaded before the move, where a file
  // it creates never is, so a glob include that covers it did not count.
  describe("into a new file under a glob include", () => {
    beforeEach(() => {
      files = {
        "main.bean": MAIN.replace(
          'include "2026.bean"',
          'include "txns/*.bean"',
        ),
        "txns/2025.bean": "; last year\n",
      };
      sourceFiles = ["main.bean", "txns/2025.bean"];
    });

    it.each([undefined, "main.bean"])(
      "adds no include, includeFrom %s",
      async (includeFrom) => {
        const preview = await move({
          toPath: "txns/2026.bean",
          includeFrom,
          dryRun: true,
        });
        expect(preview).toMatchObject({
          includeAdded: false,
          message: "Would move 2 entries to txns/2026.bean",
        });
        expect(preview.files.sort()).toEqual(["main.bean", "txns/2026.bean"]);
        const result = await move({ toPath: "txns/2026.bean", includeFrom });
        expect(result.includeAdded).toBe(false);
        expect(files["txns/2026.bean"]).toBe(`${CAKE}\n\n${TEA}\n`);
        expect(files["main.bean"].match(/^include .*$/gmu)).toEqual([
          'include "txns/*.bean"',
        ]);
        expect(files["main.bean"]).not.toContain("Tea");
      },
    );

    // Beancount's glob reads `*` within one path part and skips hidden names.
    it.each(["txns/2026/q1.bean", "txns/.draft.bean", "other/c.bean"])(
      "still needs includeFrom for %s, which it does not cover",
      async (toPath) => {
        await expect(move({ toPath, dryRun: true })).rejects.toThrow(
          /pass includeFrom/,
        );
        const result = await move({ toPath, includeFrom: "main.bean" });
        expect(result.includeAdded).toBe(true);
        expect(files["main.bean"]).toContain(`include "${toPath}"`);
      },
    );
  });

  it("refuses an unreached target without includeFrom, naming the fix", async () => {
    await expect(move({ toPath: "2026/08.bean" })).rejects.toThrow(
      /pass includeFrom/,
    );
    await expect(
      move({ toPath: "2026/08.bean", includeFrom: "nowhere.bean" }),
    ).rejects.toThrow(/not a file the ledger loads/);
    expect(commitMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ entries: [] }, /at least one entry/],
    [{ toPath: "notes.txt" }, /not a ledger file/],
    [{ toPath: "main.bean" }, /already lives in main.bean/],
  ])("refuses %j", async (input, message) => {
    await expect(move(input as never)).rejects.toThrow(message);
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("refuses a stale checksum as a conflict", async () => {
    await expect(
      move({ entries: [{ entryHash: TEA_ID, sha256sum: "0".repeat(64) }] }),
    ).rejects.toMatchObject({ category: "CONFLICT" });
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("refuses a move that adds a bean-check error unless allowInvalid", async () => {
    breaking = true;
    // The ledger's refusal; backend-v2 answers it as VALIDATION_FAILED.
    await expect(move()).rejects.toBeInstanceOf(NewLedgerErrorsError);
    await expect(move()).rejects.toThrow(/moving these entries/);
    expect(commitMock).not.toHaveBeenCalled();
    const forced = await move({ allowInvalid: true });
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(forced.validation.newErrors).toHaveLength(1);
  });

  // w31-routine/097: adding an include for a new move target must not splice inside a multiline string.
  it("inserts includeFrom outside a multiline narration containing an include line", async () => {
    const multilineEntry = [
      '2026-08-30 * "Landlord" "Monthly rent',
      "include qa-sub.bean",
      'end of memo"',
      "  Expenses:Food  1.00 USD",
      "  Assets:Cash",
    ].join("\n");
    const mainWithMultiline = [
      "2026-01-01 open Expenses:Food USD",
      "2026-01-01 open Assets:Cash USD",
      "",
      TEA,
      "",
      multilineEntry,
      "",
    ].join("\n");
    files = { "main.bean": mainWithMultiline };
    sourceFiles = ["main.bean"];
    findMock.mockImplementation(async () => {
      const startLine = mainWithMultiline
        .split("\n")
        .indexOf(TEA.split("\n")[0]);
      return {
        file: "main.bean",
        slice: TEA,
        sha256: sliceSha256(TEA),
        startLine,
        endLine: startLine + 3,
        localOccurrence: 0,
      };
    });

    const result = await move({
      entries: [{ entryHash: TEA_ID, sha256sum: sliceSha256(TEA) }],
      toPath: "qa-moved.bean",
      includeFrom: "main.bean",
    });
    expect(result.includeAdded).toBe(true);
    expect(files["main.bean"]).toContain(multilineEntry);
    expect(
      files["main.bean"].trimEnd().endsWith('include "qa-moved.bean"'),
    ).toBe(true);
  });
});

// w31-routine/016: Beancount applies pushtag/pushmeta by position within their own
// file, so an entry moved out of a scope as bare text lost the scope's tag or
// metadata, and the hash reported for a tagged one no longer existed.
describe("moveSourceSlices out of a pushtag/pushmeta scope (w31-routine/016)", () => {
  const PAYEE_A = [
    '2026-09-02 * "PAYEE-A" "tagged by the scope"',
    "  Expenses:Food:Coffee   3.00 USD",
    "  Assets:Cash",
  ].join("\n");
  const PAYEE_B = [
    '2026-09-03 * "PAYEE-B" "inline tag" #qa-r7-inline',
    "  Expenses:Food:Coffee   4.00 USD",
    "  Assets:Cash",
  ].join("\n");
  const PAYEE_C = [
    '2026-09-04 * "PAYEE-C" "meta from the scope"',
    "  Expenses:Food:Coffee   5.00 USD",
    "  Assets:Cash",
  ].join("\n");
  const FIXTURE = [
    "2026-01-01 open Expenses:Food:Coffee USD",
    "2026-01-01 open Assets:Cash USD",
    "",
    "pushtag #qa-r7-trip",
    PAYEE_A,
    "poptag #qa-r7-trip",
    "",
    PAYEE_B,
    "",
    'pushmeta qa-r7-meta: "pm"',
    PAYEE_C,
    "popmeta qa-r7-meta:",
    "",
  ].join("\n");
  const scoped = (day: string, payee: string, tags: string[], units: string) =>
    ({
      type: "transaction",
      date: `2026-09-${day}`,
      flag: "*",
      payee,
      narration: "n",
      tags,
      links: [],
      postings: [
        {
          account: "Expenses:Food:Coffee",
          units: { number: units, currency: "USD" },
        },
        { account: "Assets:Cash" },
      ],
    }) as DirectiveJson;
  const A_D = scoped("02", "PAYEE-A", ["qa-r7-trip"], "3.00");
  const B_D = scoped("03", "PAYEE-B", ["qa-r7-inline"], "4.00");
  const C_D = scoped("04", "PAYEE-C", [], "5.00");
  const ids = buildEntryIdMap([A_D, B_D, C_D]);
  const TEXT = new Map([
    [ids.get(A_D)!, PAYEE_A],
    [ids.get(B_D)!, PAYEE_B],
    [ids.get(C_D)!, PAYEE_C],
  ]);
  const entry = (directive: DirectiveJson, text: string) => ({
    entryHash: ids.get(directive)!,
    sha256sum: sliceSha256(text),
  });

  beforeEach(() => {
    files = { "main.bean": FIXTURE };
    sourceFiles = ["main.bean"];
    findMock.mockImplementation(
      async (fileMap: Record<string, string>, _e: unknown, hash: string) => {
        const text = TEXT.get(hash);
        const block = splitIntoBlocks(fileMap["main.bean"]).find(
          (candidate) => candidate.text === text,
        );
        if (!block) return null;
        return {
          file: "main.bean",
          slice: block.text,
          sha256: sliceSha256(block.text),
          startLine: block.startLine,
          endLine: block.endLine,
          localOccurrence: 0,
        };
      },
    );
    parseMock.mockImplementation(async () => ({
      directives: [A_D, B_D, C_D],
      errors: [],
      sourceDetails: {},
    }));
  });

  const moveScoped = (dryRun: boolean) =>
    service().moveSourceSlices({
      ledgerId: "alice/main",
      userId: "user-1",
      entries: [entry(A_D, PAYEE_A), entry(C_D, PAYEE_C), entry(B_D, PAYEE_B)],
      toPath: "qa-moved.bean",
      includeFrom: "main.bean",
      dryRun,
    });

  const TAGGED_A = [
    '2026-09-02 * "PAYEE-A" "tagged by the scope" #qa-r7-trip',
    "  Expenses:Food:Coffee   3.00 USD",
    "  Assets:Cash",
  ].join("\n");
  const META_C = [
    '2026-09-04 * "PAYEE-C" "meta from the scope"',
    '  qa-r7-meta: "pm"',
    "  Expenses:Food:Coffee   5.00 USD",
    "  Assets:Cash",
  ].join("\n");

  it("previews each scoped entry with its scope's tag or metadata written on, and an unscoped one byte for byte", async () => {
    const result = await moveScoped(true);
    expect(commitMock).not.toHaveBeenCalled();
    expect(result.preview).toEqual([
      { path: "main.bean", text: TAGGED_A },
      { path: "main.bean", text: PAYEE_B },
      { path: "main.bean", text: META_C },
    ]);
  });

  it("commits the text the preview showed, and reports the hashes the moved entries keep", async () => {
    const result = await moveScoped(false);
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(files["qa-moved.bean"]).toBe(
      `${TAGGED_A}\n\n${PAYEE_B}\n\n${META_C}\n`,
    );
    // The scopes stay behind, now around nothing.
    expect(files["main.bean"]).not.toContain("PAYEE-");
    expect(files["main.bean"]).toContain("pushtag #qa-r7-trip");
    expect(
      files["main.bean"].trimEnd().endsWith('include "qa-moved.bean"'),
    ).toBe(true);
    // A pushed tag is part of an entry's hash and pushed metadata is not, so
    // with both written on, each moved entry keeps the hash it had.
    expect(result.movedHashes).toEqual([
      ids.get(A_D),
      ids.get(B_D),
      ids.get(C_D),
    ]);
  });
});

// w31-routine/116: a move cuts entries out of their file and can add an include line
// to `includeFrom`; both move every line below them. A preview and a refusal
// name the new error where the reader finds it in the file as it stands, and
// a forced move names the line it has afterwards.
describe("where a move's new errors are reported (w31-routine/116)", () => {
  const BALANCE = "2026-09-01 balance Assets:Cash -8.00 USD";

  beforeEach(() => {
    // Located in the file as it stands, wherever the fixture put them.
    findMock.mockImplementation(
      async (fileMap: Record<string, string>, _e: unknown, hash: string) => {
        const text = hash === TEA_ID ? TEA : hash === CAKE_ID ? CAKE : null;
        if (text === null) return null;
        const startLine = fileMap["main.bean"]
          .split("\n")
          .indexOf(text.split("\n")[0]);
        return {
          file: "main.bean",
          slice: text,
          sha256: sliceSha256(text),
          startLine,
          endLine: startLine + 3,
          localOccurrence: 0,
        };
      },
    );
    // Moving Tea out of main.bean breaks the assertion, wherever it sits.
    parseMock.mockImplementation(async (fileMap: Record<string, string>) => {
      const main = String(fileMap["main.bean"]);
      return {
        directives: [TEA_D, CAKE_D],
        errors: main.includes("Tea")
          ? []
          : [
              {
                message: "Balance failed for Assets:Cash",
                file: "main.bean",
                line: main.split("\n").indexOf(BALANCE) + 1,
              },
            ],
        sourceDetails: {},
      };
    });
  });

  const opens = MAIN.split("\n").slice(0, 3);
  const at = (content: string) =>
    `main.bean:${content.split("\n").indexOf(BALANCE) + 1}`;
  const refusedAt = async (refused: Promise<unknown>) => {
    const error = await refused.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(NewLedgerErrorsError);
    return (error as Error).message.match(/main\.bean:\d+/g);
  };
  const reportedAt = (result: Awaited<ReturnType<typeof move>>) =>
    result.validation.newErrors.map(
      ({ source }) => source && `${source.filename}:${source.lineno}`,
    );

  it.each([
    [
      "an include line goes in above it",
      [...opens, "", BALANCE, "", CAKE, "", TEA, ""],
      [{ entryHash: TEA_ID, sha256sum: sliceSha256(TEA) }],
    ],
    [
      "entries leave above it and an include line goes in",
      [...opens, "", CAKE, "", TEA, "", BALANCE, ""],
      [
        { entryHash: TEA_ID, sha256sum: sliceSha256(TEA) },
        { entryHash: CAKE_ID, sha256sum: sliceSha256(CAKE) },
      ],
    ],
  ])("names the current line when %s", async (_name, lines, entries) => {
    files["main.bean"] = lines.join("\n");
    const before = files["main.bean"];
    const input = { entries, toPath: "2026/08.bean", includeFrom: "main.bean" };

    expect(await refusedAt(move(input))).toEqual([at(before)]);
    // backend-v2 sends every preview with allowInvalid (w23-routine/m7/t008).
    const preview = await move({ ...input, allowInvalid: true, dryRun: true });
    expect(reportedAt(preview)).toEqual([at(before)]);
    expect(commitMock).not.toHaveBeenCalled();

    const forced = await move({ ...input, allowInvalid: true });
    expect(at(files["main.bean"])).not.toBe(at(before));
    expect(reportedAt(forced)).toEqual([at(files["main.bean"])]);
  });
});

// w31-routine/126: an entry that already has an error carries it to toPath. Matched
// on message and file, the same error read as new there, so the preview said
// `valid: false` with the error count unchanged and the commit was refused.
describe("an error the moved entry already has (w31-routine/126)", () => {
  const UNOPENED = "Account Expenses:Qa:Unopened was never opened";
  const BALANCE = "2026-09-01 balance Assets:Cash -8.00 USD";
  /** Cake, too, carries the error once it sits in the target. */
  let cakeBreaksInTarget: boolean;

  beforeEach(() => {
    cakeBreaksInTarget = false;
    findMock.mockImplementation(
      async (fileMap: Record<string, string>, _e: unknown, hash: string) => {
        const text = hash === TEA_ID ? TEA : hash === CAKE_ID ? CAKE : null;
        if (text === null) return null;
        const startLine = fileMap["main.bean"]
          .split("\n")
          .indexOf(text.split("\n")[0]);
        return {
          file: "main.bean",
          slice: text,
          sha256: sliceSha256(text),
          startLine,
          endLine: startLine + 3,
          localOccurrence: 0,
        };
      },
    );
    // Tea posts to an account the ledger never opens: the error sits at its
    // first line, in whichever file holds it. With a balance assertion in
    // main.bean, moving Tea out of it breaks the assertion as well.
    parseMock.mockImplementation(async (fileMap: Record<string, string>) => {
      const errors: { message: string; file: string; line: number }[] = [];
      for (const [file, text] of Object.entries(fileMap)) {
        const lines = String(text).split("\n");
        lines.forEach((line, index) => {
          if (
            line === TEA.split("\n")[0] ||
            (cakeBreaksInTarget &&
              file !== "main.bean" &&
              line === CAKE.split("\n")[0])
          )
            errors.push({ message: UNOPENED, file, line: index + 1 });
        });
      }
      const main = String(fileMap["main.bean"]);
      if (main.includes(BALANCE) && !main.includes("Tea"))
        errors.push({
          message: "Balance failed for Assets:Cash",
          file: "main.bean",
          line: main.split("\n").indexOf(BALANCE) + 1,
        });
      return { directives: [TEA_D, CAKE_D], errors, sourceDetails: {} };
    });
  });

  const MOVE_TEA = {
    entries: [{ entryHash: TEA_ID, sha256sum: sliceSha256(TEA) }],
    toPath: "qa-move.bean",
    includeFrom: "main.bean",
  };
  const BOTH = {
    ...MOVE_TEA,
    entries: [
      { entryHash: TEA_ID, sha256sum: sliceSha256(TEA) },
      { entryHash: CAKE_ID, sha256sum: sliceSha256(CAKE) },
    ],
  };

  it("previews the move as adding no error, and commits it without allowInvalid", async () => {
    // backend-v2 sends every preview with allowInvalid (w23-routine/m7/t008).
    const preview = await move({
      ...MOVE_TEA,
      dryRun: true,
      allowInvalid: true,
    });
    expect(preview.validation).toEqual({
      errorsBefore: 1,
      errorsAfter: 1,
      newErrors: [],
    });
    expect(commitMock).not.toHaveBeenCalled();

    const committed = await move(MOVE_TEA);
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(committed.validation.newErrors).toEqual([]);
    expect(files["qa-move.bean"]).toBe(`${TEA}\n`);
    expect(files["main.bean"]).not.toContain("Tea");
  });

  it("keeps the error known when it moves with other entries, wherever it lands in the target", async () => {
    // Cake comes first in main.bean, so Tea's error is at qa-move.bean:5.
    const preview = await move({ ...BOTH, dryRun: true, allowInvalid: true });
    expect(preview.validation.newErrors).toEqual([]);
    await expect(move(BOTH)).resolves.toMatchObject({
      validation: { errorsBefore: 1, errorsAfter: 1, newErrors: [] },
    });
  });

  it("still refuses a second broken entry with the same message", async () => {
    cakeBreaksInTarget = true;
    // qa-move.bean does not exist yet, so the refusal names the entry being
    // moved, not a line of the file (w23-routine/431).
    await expect(move(BOTH)).rejects.toMatchObject({
      constructor: NewLedgerErrorsError,
      message: `moving these entries would introduce 1 new bean-check error: ${UNOPENED} (in an entry being moved to qa-move.bean)`,
    });
    const preview = await move({ ...BOTH, dryRun: true, allowInvalid: true });
    expect(preview.validation.errorsAfter).toBe(2);
    expect(preview.validation.newErrors).toHaveLength(1);
    expect(preview.validation.newErrors[0]).toMatchObject({
      message: UNOPENED,
      source: { filename: "qa-move.bean" },
    });
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("names a broken entry it moves to the end of a file by the entry", async () => {
    cakeBreaksInTarget = true;
    await expect(
      move({
        entries: [{ entryHash: CAKE_ID, sha256sum: sliceSha256(CAKE) }],
        toPath: "2026.bean",
      }),
    ).rejects.toMatchObject({
      constructor: NewLedgerErrorsError,
      message: `moving these entries would introduce 1 new bean-check error: ${UNOPENED} (in the entry being moved to 2026.bean)`,
    });
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("still refuses a balance assertion the move breaks elsewhere", async () => {
    files["main.bean"] = `${MAIN}${BALANCE}\n`;
    await expect(move(MOVE_TEA)).rejects.toThrow(/Balance failed/);
    const preview = await move({
      ...MOVE_TEA,
      dryRun: true,
      allowInvalid: true,
    });
    expect(preview.validation.newErrors.map(({ message }) => message)).toEqual([
      "Balance failed for Assets:Cash",
    ]);
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("does not excuse an error in the target by a known one outside the moved entries", async () => {
    // Tea's error stays in main.bean; moving Cake makes the same error appear
    // in the target. The known one never left, so this one is new.
    cakeBreaksInTarget = true;
    await expect(
      move({
        ...MOVE_TEA,
        entries: [{ entryHash: CAKE_ID, sha256sum: sliceSha256(CAKE) }],
      }),
    ).rejects.toBeInstanceOf(NewLedgerErrorsError);
    expect(commitMock).not.toHaveBeenCalled();
  });
});

// w31-routine/133: Beancount resolves a relative `document` filename against the
// folder of the file that declares it, so a document entry moved to another
// folder as it stood named a file that is not there, and the move was refused
// for the error it would add. Its filename is now written for toPath's
// folder, and since the filename is part of its hash, the hash it reports is
// the one the moved entry has.
describe("moving a document entry to another folder (w31-routine/133)", () => {
  const RECEIPT = '2026-08-30 document Assets:Cash "receipt.txt" #trip';
  const SCAN = '2026/9/1 document Assets:Cash "./scans/s.pdf" ; scanned';
  const document = (date: string, path: string, tags: string[] = []) =>
    ({
      type: "document",
      date,
      account: "Assets:Cash",
      path,
      tags,
      links: [],
    }) as DirectiveJson;
  const RECEIPT_D = document("2026-08-30", "receipt.txt", ["trip"]);
  const SCAN_D = document("2026-09-01", "./scans/s.pdf");
  const OLD = buildEntryIdMap([RECEIPT_D, TEA_D, SCAN_D]);
  const RECEIPT_NEW_D = document("2026-08-30", "qa-books/receipt.txt", [
    "trip",
  ]);
  const SCAN_NEW_D = document("2026-09-01", "./qa-books/scans/s.pdf");
  const NEW = buildEntryIdMap([RECEIPT_NEW_D, SCAN_NEW_D]);
  const TEXT = new Map([
    [OLD.get(RECEIPT_D)!, RECEIPT],
    [OLD.get(TEA_D)!, TEA],
    [OLD.get(SCAN_D)!, SCAN],
  ]);
  const MAIN_DOCS = [
    "2026-01-01 open Assets:Cash USD",
    'include "qa-books/docs.bean"',
    "",
  ].join("\n");
  const DOCS = [RECEIPT, "", TEA, "", SCAN, ""].join("\n");
  /** Where the projected parse finds each entry in main.bean, 1-based. */
  let landed: Map<string, number>;

  beforeEach(() => {
    files = {
      "main.bean": MAIN_DOCS,
      "qa-books/docs.bean": DOCS,
      "qa-books/receipt.txt": "receipt\n",
      "qa-books/scans/s.pdf": "%PDF\n",
    };
    sourceFiles = ["main.bean", "qa-books/docs.bean"];
    landed = new Map([
      [NEW.get(RECEIPT_NEW_D)!, 4],
      [OLD.get(TEA_D)!, 6],
      [NEW.get(SCAN_NEW_D)!, 10],
    ]);
    findMock.mockImplementation(
      async (fileMap: Record<string, string>, _e: unknown, hash: string) => {
        const text = TEXT.get(hash);
        const block = splitIntoBlocks(fileMap["qa-books/docs.bean"]).find(
          (candidate) => candidate.text === text,
        );
        if (!block) return null;
        return {
          file: "qa-books/docs.bean",
          slice: block.text,
          sha256: sliceSha256(block.text),
          startLine: block.startLine,
          endLine: block.endLine,
          localOccurrence: 0,
        };
      },
    );
    parseMock.mockImplementation(
      async (
        _fileMap: Record<string, string>,
        _entryPoint: string,
        options?: { includeSourceDetails?: boolean },
      ) =>
        options?.includeSourceDetails
          ? {
              directives: [RECEIPT_NEW_D, TEA_D, SCAN_NEW_D],
              errors: [],
              sourceDetails: Object.fromEntries(
                [...landed].map(([id, lineno]) => [
                  id,
                  { filename: "main.bean", lineno },
                ]),
              ),
            }
          : {
              directives: [RECEIPT_D, TEA_D, SCAN_D],
              errors: [],
              sourceDetails: {},
            },
    );
  });

  const ref = (directive: DirectiveJson, text: string) => ({
    entryHash: OLD.get(directive)!,
    sha256sum: sliceSha256(text),
  });
  const moveDocs = (
    input: Partial<Parameters<LedgerJournalService["moveSourceSlices"]>[0]>,
  ) =>
    service().moveSourceSlices({
      ledgerId: "alice/main",
      userId: "user-1",
      entries: [ref(SCAN_D, SCAN), ref(TEA_D, TEA), ref(RECEIPT_D, RECEIPT)],
      toPath: "main.bean",
      ...input,
    });

  const MOVED_RECEIPT =
    '2026-08-30 document Assets:Cash "qa-books/receipt.txt" #trip';
  const MOVED_SCAN =
    '2026/9/1 document Assets:Cash "./qa-books/scans/s.pdf" ; scanned';

  it("previews each document with its filename written for toPath, and its new hash", async () => {
    const result = await moveDocs({ dryRun: true });
    expect(commitMock).not.toHaveBeenCalled();
    expect(result.preview).toEqual([
      { path: "qa-books/docs.bean", text: MOVED_RECEIPT },
      { path: "qa-books/docs.bean", text: TEA },
      { path: "qa-books/docs.bean", text: MOVED_SCAN },
    ]);
    expect(result.movedHashes).toEqual([
      NEW.get(RECEIPT_NEW_D),
      OLD.get(TEA_D),
      NEW.get(SCAN_NEW_D),
    ]);
  });

  it("commits the rewritten filenames and reports the hashes the moved entries have", async () => {
    const result = await moveDocs({});
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(files["main.bean"]).toBe(
      `${MAIN_DOCS.trimEnd()}\n\n${MOVED_RECEIPT}\n\n${TEA}\n\n${MOVED_SCAN}\n`,
    );
    expect(files["qa-books/docs.bean"]).not.toContain("document");
    // Each hash is the one the projected parse finds where the entry landed.
    expect(result.movedHashes).toEqual([
      NEW.get(RECEIPT_NEW_D),
      OLD.get(TEA_D),
      NEW.get(SCAN_NEW_D),
    ]);
    expect(parseMock.mock.calls.at(-1)?.[2]).toEqual(
      expect.objectContaining({ includeSourceDetails: true }),
    );
  });

  it("keeps the request's hash when the new one cannot be found", async () => {
    landed = new Map();
    const result = await moveDocs({ dryRun: true });
    expect(result.movedHashes).toEqual([
      OLD.get(RECEIPT_D),
      OLD.get(TEA_D),
      OLD.get(SCAN_D),
    ]);
  });

  it("moves the text byte for byte within its folder", async () => {
    files["qa-books/2026.bean"] = "; this year\n";
    sourceFiles = [...sourceFiles, "qa-books/2026.bean"];
    const result = await moveDocs({ toPath: "qa-books/2026.bean" });
    expect(files["qa-books/2026.bean"]).toBe(
      `; this year\n\n${RECEIPT}\n\n${TEA}\n\n${SCAN}\n`,
    );
    expect(result.movedHashes).toEqual([
      OLD.get(RECEIPT_D),
      OLD.get(TEA_D),
      OLD.get(SCAN_D),
    ]);
  });

  it.each([
    ["a root-anchored filename", '"/qa-books/receipt.txt"'],
    ["a filename that names no file", '"missing.txt"'],
    ["a URL", '"https://example.com/r.txt"'],
  ])("leaves %s as written", async (_label, filename) => {
    const text = `2026-08-30 document Assets:Cash ${filename} #trip`;
    files["qa-books/docs.bean"] = DOCS.replace(RECEIPT, text);
    TEXT.set(OLD.get(RECEIPT_D)!, text);
    // Unchanged entry keeps its own hash where it lands at main.bean:4.
    landed = new Map([[OLD.get(RECEIPT_D)!, 4]]);
    try {
      const result = await moveDocs({
        entries: [ref(RECEIPT_D, text)],
        dryRun: true,
      });
      expect(result.preview).toEqual([{ path: "qa-books/docs.bean", text }]);
      expect(result.movedHashes).toEqual([OLD.get(RECEIPT_D)]);
    } finally {
      TEXT.set(OLD.get(RECEIPT_D)!, RECEIPT);
    }
  });

  // w31-routine/571: date-glued, tight-quoted, extended-date, and
  // escape-bearing `document` slices moved across folders have their relative
  // paths rewritten and control characters cleanly escaped.
  it.each([
    [
      "date-glued",
      '2026-08-30document Assets:Cash "receipt.txt" #trip',
      '2026-08-30document Assets:Cash "qa-books/receipt.txt" #trip',
      "qa-books/receipt.txt",
    ],
    [
      "date-glued tight-quoted",
      '2026-08-30document Assets:Cash"receipt.txt" #trip',
      '2026-08-30document Assets:Cash"qa-books/receipt.txt" #trip',
      "qa-books/receipt.txt",
    ],
    [
      "extended-date date-glued",
      '02026-08-030document Assets:Cash "receipt.txt" #trip',
      '02026-08-030document Assets:Cash "qa-books/receipt.txt" #trip',
      "qa-books/receipt.txt",
    ],
    [
      "tab-escaped",
      '2026-08-30document Assets:Cash "a\\tb.txt" #trip',
      '2026-08-30document Assets:Cash "qa-books/a\\tb.txt" #trip',
      "qa-books/a\tb.txt",
    ],
    [
      "newline-escaped",
      '2026-08-30document Assets:Cash "a\\nb.txt" #trip',
      '2026-08-30document Assets:Cash "qa-books/a\\nb.txt" #trip',
      "qa-books/a\nb.txt",
    ],
  ])(
    "rewrites a %s document slice when moved across folders (w31-routine/571)",
    async (_label, sliceText, movedText, repoFile) => {
      files["qa-books/docs.bean"] = `${sliceText}\n`;
      files[repoFile] = "doc\n";
      findMock.mockImplementation(async () => ({
        file: "qa-books/docs.bean",
        slice: sliceText,
        sha256: sliceSha256(sliceText),
        startLine: 0,
        endLine: 1,
        localOccurrence: 0,
      }));
      landed = new Map([[NEW.get(RECEIPT_NEW_D)!, 4]]);
      const preview = await moveDocs({
        entries: [ref(RECEIPT_D, sliceText)],
        dryRun: true,
      });
      expect(preview.preview).toEqual([
        { path: "qa-books/docs.bean", text: movedText },
      ]);
      expect(preview.movedHashes).toEqual([NEW.get(RECEIPT_NEW_D)]);

      const committed = await moveDocs({
        entries: [ref(RECEIPT_D, sliceText)],
      });
      expect(committed.movedHashes).toEqual([NEW.get(RECEIPT_NEW_D)]);
      expect(files["main.bean"]).toBe(
        `${MAIN_DOCS.trimEnd()}\n\n${movedText}\n`,
      );
      expect(files["qa-books/docs.bean"]).not.toContain("document");
    },
  );
});

// w31-routine/493: moving into a target file that ends inside open
// pushtag/pushmeta scopes must isolate the moved entries from those scopes
// without masking the target's unpopped-scope errors, and movedHashes must
// always be resolved at the moved entries' destination lines (catching
// duplicate-twin occurrence swaps even when the entry text is unchanged).
describe("target open push scopes and post-move movedHashes (w31-routine/493)", () => {
  const CRLF = `${String.fromCharCode(13)}\n`;
  const BOM = String.fromCharCode(0xfeff);
  const LUNCH = [
    '2026-01-02 * "qa-lunch"',
    "  Expenses:Food:Coffee 1.00 USD",
    "  Assets:Cash -1.00 USD",
  ].join("\n");
  const WORK_DINNER = [
    '2026-01-03 * "qa-workdinner"',
    "  Expenses:Food:Coffee 3.00 USD",
    "  Assets:Cash -3.00 USD",
  ].join("\n");
  const TWIN = [
    '2026-01-02 * "qa-twin"',
    "  Expenses:Food:Coffee 1.00 USD",
    "  Assets:Bank:Checking -1.00 USD",
  ].join("\n");
  const LUNCH_D = {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    narration: "qa-lunch",
    tags: [],
    links: [],
    postings: [
      {
        account: "Expenses:Food:Coffee",
        units: { number: "1.00", currency: "USD" },
      },
      { account: "Assets:Cash", units: { number: "-1.00", currency: "USD" } },
    ],
  } as DirectiveJson;
  const TWIN_D1 = {
    type: "transaction",
    date: "2026-01-02",
    flag: "*",
    narration: "qa-twin",
    tags: [],
    links: [],
    postings: [
      {
        account: "Expenses:Food:Coffee",
        units: { number: "1.00", currency: "USD" },
      },
      {
        account: "Assets:Bank:Checking",
        units: { number: "-1.00", currency: "USD" },
      },
    ],
  } as DirectiveJson;
  const TWIN_D2 = { ...TWIN_D1 } as DirectiveJson;
  const LUNCH_ID = buildEntryIdMap([LUNCH_D]).get(LUNCH_D)!;
  const TWIN_IDS = buildEntryIdMap([TWIN_D1, TWIN_D2]);
  const TWIN_0 = TWIN_IDS.get(TWIN_D1)!;
  const TWIN_1 = TWIN_IDS.get(TWIN_D2)!;

  it("pops open pushtag/pushmeta in toPath before moved entries, re-pushes after, and resolves hashes past the pop lines", async () => {
    const targetBefore = [
      "pushtag #work",
      'pushmeta project: "alpha"',
      "",
      WORK_DINNER,
      "",
    ].join("\n");
    files = {
      "main.bean":
        '2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food:Coffee USD\ninclude "a.bean"\ninclude "b.bean"\n',
      "a.bean": `${LUNCH}\n`,
      "b.bean": targetBefore,
    };
    sourceFiles = ["main.bean", "a.bean", "b.bean"];
    findMock.mockImplementation(async () => ({
      file: "a.bean",
      slice: LUNCH,
      sha256: sliceSha256(LUNCH),
      startLine: 0,
      endLine: 3,
      localOccurrence: 0,
    }));
    const RESOLVED_AT_LINE_10 = `${LUNCH_ID}:resolved`;
    parseMock.mockImplementation(
      async (
        fileMap: Record<string, string>,
        _entryPoint: string,
        options?: { includeSourceDetails?: boolean },
      ) => {
        const bLines = String(fileMap["b.bean"] ?? "").split("\n");
        const lunchLine = bLines.indexOf('2026-01-02 * "qa-lunch"') + 1;
        return {
          directives: [LUNCH_D],
          errors: [
            {
              message: "pushtag 'work' was never popped",
              file: "b.bean",
              line: bLines.lastIndexOf("pushtag #work") + 1,
            },
            {
              message: "pushmeta 'project' was never popped",
              file: "b.bean",
              line: bLines.lastIndexOf('pushmeta project: "alpha"') + 1,
            },
          ],
          sourceDetails:
            options?.includeSourceDetails && lunchLine > 0
              ? {
                  [RESOLVED_AT_LINE_10]: {
                    filename: "b.bean",
                    lineno: lunchLine,
                  },
                }
              : {},
        };
      },
    );

    const request = {
      ledgerId: "alice/main",
      userId: "user-1",
      entries: [{ entryHash: LUNCH_ID, sha256sum: sliceSha256(LUNCH) }],
      toPath: "b.bean",
    };

    const preview = await service().moveSourceSlices({
      ...request,
      dryRun: true,
    });
    expect(commitMock).not.toHaveBeenCalled();
    expect(preview.validation).toEqual({
      errorsBefore: 2,
      errorsAfter: 2,
      newErrors: [],
    });
    // Line 10 (0-based 9) sits right after the 2 inserted pop lines.
    expect(preview.movedHashes).toEqual([RESOLVED_AT_LINE_10]);

    const committed = await service().moveSourceSlices(request);
    expect(commitMock).toHaveBeenCalledTimes(1);
    expect(committed.movedHashes).toEqual([RESOLVED_AT_LINE_10]);
    expect(committed.validation).toEqual({
      errorsBefore: 2,
      errorsAfter: 2,
      newErrors: [],
    });
    expect(files["b.bean"]).toBe(
      [
        "pushtag #work",
        'pushmeta project: "alpha"',
        "",
        WORK_DINNER,
        "",
        "popmeta project:",
        "poptag #work",
        LUNCH,
        "pushtag #work",
        'pushmeta project: "alpha"',
        "",
      ].join("\n"),
    );
  });

  // w23-routine/431: b.bean has no line for the moved entry yet, between the
  // pops and pushes the move writes at its end.
  it("names a new error in an entry moved between the target's pops and pushes by the entry", async () => {
    files = {
      "main.bean":
        '2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food:Coffee USD\ninclude "a.bean"\ninclude "b.bean"\n',
      "a.bean": `${LUNCH}\n`,
      "b.bean": ["pushtag #work", "", WORK_DINNER, ""].join("\n"),
    };
    sourceFiles = ["main.bean", "a.bean", "b.bean"];
    findMock.mockImplementation(async () => ({
      file: "a.bean",
      slice: LUNCH,
      sha256: sliceSha256(LUNCH),
      startLine: 0,
      endLine: 3,
      localOccurrence: 0,
    }));
    parseMock.mockImplementation(async (fileMap: Record<string, string>) => {
      const bLines = String(fileMap["b.bean"]).split("\n");
      const lunchLine = bLines.indexOf('2026-01-02 * "qa-lunch"') + 1;
      return {
        directives: [LUNCH_D],
        errors:
          lunchLine > 0
            ? [
                {
                  message: "Posting to inactive account Assets:Cash",
                  file: "b.bean",
                  line: lunchLine,
                },
              ]
            : [],
        sourceDetails: {},
      };
    });

    await expect(
      service().moveSourceSlices({
        ledgerId: "alice/main",
        userId: "user-1",
        entries: [{ entryHash: LUNCH_ID, sha256sum: sliceSha256(LUNCH) }],
        toPath: "b.bean",
      }),
    ).rejects.toMatchObject({
      constructor: NewLedgerErrorsError,
      message:
        "moving these entries would introduce 1 new bean-check error: Posting to inactive account Assets:Cash (in the entry being moved to b.bean)",
    });
    expect(commitMock).not.toHaveBeenCalled();
  });

  it("preserves CRLF and leading BOM when isolating open scopes and stepping above trailing pushes", async () => {
    const crlfTarget = [
      `${BOM}pushtag #work`,
      WORK_DINNER.replace(/\n/g, CRLF),
      "",
    ].join(CRLF);
    files = {
      "main.bean": 'include "a.bean"\ninclude "b.bean"\n',
      "a.bean": `${LUNCH}\n`,
      "b.bean": crlfTarget,
    };
    sourceFiles = ["main.bean", "a.bean", "b.bean"];
    findMock.mockImplementation(async () => ({
      file: "a.bean",
      slice: LUNCH,
      sha256: sliceSha256(LUNCH),
      startLine: 0,
      endLine: 3,
      localOccurrence: 0,
    }));
    parseMock.mockImplementation(async () => ({
      directives: [LUNCH_D],
      errors: [],
      sourceDetails: {},
    }));

    await service().moveSourceSlices({
      ledgerId: "alice/main",
      userId: "user-1",
      entries: [{ entryHash: LUNCH_ID, sha256sum: sliceSha256(LUNCH) }],
      toPath: "b.bean",
    });

    expect(files["b.bean"]).toBe(
      [
        `${BOM}pushtag #work`,
        WORK_DINNER.replace(/\n/g, CRLF),
        "",
        "poptag #work",
        LUNCH.replace(/\n/g, CRLF),
        "pushtag #work",
        "",
      ].join(CRLF),
    );
    // A second move into b.bean steps above the trailing `pushtag #work`
    // without duplicating poptag/pushtag or relocating the BOM.
    files["a.bean"] = `${TEA}\n`;
    findMock.mockImplementation(async () => ({
      file: "a.bean",
      slice: TEA,
      sha256: sliceSha256(TEA),
      startLine: 0,
      endLine: 3,
      localOccurrence: 0,
    }));
    await service().moveSourceSlices({
      ledgerId: "alice/main",
      userId: "user-1",
      entries: [{ entryHash: TEA_ID, sha256sum: sliceSha256(TEA) }],
      toPath: "b.bean",
    });
    expect(files["b.bean"]).toBe(
      [
        `${BOM}pushtag #work`,
        WORK_DINNER.replace(/\n/g, CRLF),
        "",
        "poptag #work",
        LUNCH.replace(/\n/g, CRLF),
        "",
        TEA.replace(/\n/g, CRLF),
        "",
        "pushtag #work",
        "",
      ].join(CRLF),
    );
  });

  it.each([true, false])(
    "always resolves post-move movedHashes when a duplicate twin swaps occurrence order (dryRun=%s, Repro B)",
    async (dryRun) => {
      files = {
        "main.bean": 'include "t1.bean"\ninclude "t2.bean"\n',
        "t1.bean": `${TWIN}\n`,
        "t2.bean": `${TWIN}\n`,
      };
      sourceFiles = ["main.bean", "t1.bean", "t2.bean"];
      findMock.mockImplementation(async () => ({
        file: "t1.bean",
        slice: TWIN,
        sha256: sliceSha256(TWIN),
        startLine: 0,
        endLine: 3,
        localOccurrence: 0,
      }));
      // After moving t1.bean's twin into t2.bean, t2.bean:1 becomes TWIN_0
      // (the unmoved twin) and the moved entry at t2.bean:5 becomes TWIN_1.
      parseMock.mockImplementation(
        async (
          fileMap: Record<string, string>,
          _entryPoint: string,
          options?: { includeSourceDetails?: boolean },
        ) => {
          const moved = !String(fileMap["t1.bean"]).includes("qa-twin");
          return {
            directives: [TWIN_D1, TWIN_D2],
            errors: [],
            sourceDetails:
              options?.includeSourceDetails && moved
                ? {
                    [TWIN_0]: { filename: "t2.bean", lineno: 1 },
                    [TWIN_1]: { filename: "t2.bean", lineno: 5 },
                  }
                : {},
          };
        },
      );

      const result = await service().moveSourceSlices({
        ledgerId: "alice/main",
        userId: "user-1",
        entries: [{ entryHash: TWIN_0, sha256sum: sliceSha256(TWIN) }],
        toPath: "t2.bean",
        dryRun,
      });

      expect(result.movedHashes).toEqual([TWIN_1]);
      expect(result.validation).toEqual({
        errorsBefore: 0,
        errorsAfter: 0,
        newErrors: [],
      });
      if (!dryRun) {
        expect(files["t1.bean"]).toBe("");
        expect(files["t2.bean"]).toBe(`${TWIN}\n\n${TWIN}\n`);
      }
    },
  );
});

// w31-routine/574: date-glued transactions, notes, and documents moved out of
// a pushtag/pushmeta scope must keep the scope's tags (and metadata for
// transactions alone) identically to spaced headers.
describe("moveSourceSlices for date-glued entries inside pushtag/pushmeta (w31-routine/574)", () => {
  const GLUED_TXN = [
    '2026-01-15*"Glued Coffee"',
    "  Expenses:Food  5.00 USD",
    "  Assets:Cash   -5.00 USD",
  ].join("\n");
  const GLUED_TXN_KW = [
    '2026-01-15txn "Glued Txn"',
    "  Expenses:Food  6.00 USD",
    "  Assets:Cash   -6.00 USD",
  ].join("\n");
  const GLUED_NOTE = '2026-01-16note Assets:Cash "hi"';
  const GLUED_DOC = '2026-01-16document Assets:Cash "local.txt"';
  const FIXTURE = [
    "2026-01-01 open Expenses:Food USD",
    "2026-01-01 open Assets:Cash USD",
    "",
    "pushtag #trip",
    'pushmeta proj: "alpha"',
    GLUED_TXN,
    GLUED_TXN_KW,
    GLUED_NOTE,
    GLUED_DOC,
    "popmeta proj:",
    "poptag #trip",
    "",
  ].join("\n");

  const D_TXN = {
    type: "transaction",
    date: "2026-01-15",
    flag: "*",
    narration: "Glued Coffee",
    tags: ["trip"],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "5.00", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-5.00", currency: "USD" } },
    ],
  } as DirectiveJson;
  const D_TXN_KW = {
    type: "transaction",
    date: "2026-01-15",
    flag: "*",
    narration: "Glued Txn",
    tags: ["trip"],
    links: [],
    postings: [
      { account: "Expenses:Food", units: { number: "6.00", currency: "USD" } },
      { account: "Assets:Cash", units: { number: "-6.00", currency: "USD" } },
    ],
  } as DirectiveJson;
  const D_NOTE = {
    type: "note",
    date: "2026-01-16",
    account: "Assets:Cash",
    comment: "hi",
  } as DirectiveJson;
  const D_DOC = {
    type: "document",
    date: "2026-01-16",
    account: "Assets:Cash",
    path: "local.txt",
  } as DirectiveJson;

  const ids = buildEntryIdMap([D_TXN, D_TXN_KW, D_NOTE, D_DOC]);
  const textById = new Map<string, string>([
    [ids.get(D_TXN)!, GLUED_TXN],
    [ids.get(D_TXN_KW)!, GLUED_TXN_KW],
    [ids.get(D_NOTE)!, GLUED_NOTE],
    [ids.get(D_DOC)!, GLUED_DOC],
  ]);

  beforeEach(() => {
    files = { "main.bean": FIXTURE, "local.txt": "receipt\n" };
    sourceFiles = ["main.bean"];
    findMock.mockImplementation(
      async (fileMap: Record<string, string>, _e: unknown, hash: string) => {
        const text = textById.get(hash);
        const block = splitIntoBlocks(fileMap["main.bean"]!).find(
          (candidate) => candidate.text === text,
        );
        if (!block) return null;
        return {
          file: "main.bean",
          slice: block.text,
          sha256: sliceSha256(block.text),
          startLine: block.startLine,
          endLine: block.endLine,
          localOccurrence: 0,
        };
      },
    );
    parseMock.mockImplementation(async () => ({
      directives: [D_TXN, D_TXN_KW, D_NOTE, D_DOC],
      errors: [],
      sourceDetails: {},
    }));
  });

  it.each([true, false])(
    "preserves pushtag and pushmeta and rewrites document paths when moving date-glued entries (dryRun=%s)",
    async (dryRun) => {
      const expected = [
        [
          '2026-01-15*"Glued Coffee" #trip',
          '  proj: "alpha"',
          "  Expenses:Food  5.00 USD",
          "  Assets:Cash   -5.00 USD",
        ].join("\n"),
        [
          '2026-01-15txn "Glued Txn" #trip',
          '  proj: "alpha"',
          "  Expenses:Food  6.00 USD",
          "  Assets:Cash   -6.00 USD",
        ].join("\n"),
        '2026-01-16note Assets:Cash "hi" #trip',
        '2026-01-16document Assets:Cash "../local.txt" #trip',
      ];
      const result = await service().moveSourceSlices({
        ledgerId: "alice/main",
        userId: "user-1",
        entries: [
          { entryHash: ids.get(D_TXN)!, sha256sum: sliceSha256(GLUED_TXN) },
          {
            entryHash: ids.get(D_TXN_KW)!,
            sha256sum: sliceSha256(GLUED_TXN_KW),
          },
          { entryHash: ids.get(D_NOTE)!, sha256sum: sliceSha256(GLUED_NOTE) },
          { entryHash: ids.get(D_DOC)!, sha256sum: sliceSha256(GLUED_DOC) },
        ],
        toPath: "2026/moved.bean",
        includeFrom: "main.bean",
        dryRun,
      });
      expect(result.preview.map(({ text }) => text)).toEqual(expected);
      if (!dryRun) {
        expect(files["2026/moved.bean"]).toBe(`${expected.join("\n\n")}\n`);
      }
    },
  );
});

// w31-routine/604: a standalone indented include with trailing text is refused
// by stock Beancount 3.2.3 and loads nothing, so moveSourceSlices must treat
// its target (literal or glob) as unloaded (refusing without includeFrom) while
// honoring clean standalone indented includes.
describe("moveSourceSlices reach for standalone indented includes (w31-routine/604)", () => {
  it("refuses moving into a new file matched only by standalone indented `  include ... extra` without includeFrom", async () => {
    sourceFiles = ["main.bean"];
    files = {
      "main.bean": `${MAIN.replace('include "2026.bean"\n', "")}\n  include "txns/*.bean" extra\n`,
    };
    await expect(move({ toPath: "txns/2026.bean" })).rejects.toMatchObject({
      message: expect.stringContaining(
        "txns/2026.bean is not included by the ledger",
      ),
    });
  });

  it("still treats a new file matched by a clean standalone indented glob include as reached", async () => {
    sourceFiles = ["main.bean"];
    files = {
      "main.bean": `${MAIN.replace('include "2026.bean"\n', "")}\n  include "txns/*.bean"\n`,
    };
    const result = await move({ toPath: "txns/2026.bean", dryRun: true });
    expect(result.includeAdded).toBe(false);
    expect(result.files.sort()).toEqual(["main.bean", "txns/2026.bean"]);
  });
});
