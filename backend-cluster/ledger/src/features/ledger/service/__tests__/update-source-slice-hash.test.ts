import { loadCachedFileMapForRepo } from "@/foundation/clients/load-cached-ledger-file-map";
import { commitLedgerFiles } from "@/features/ledger/operations/commit-ledger-files";
import { findEntrySliceAsync } from "@/foundation/rustledger/source-slice-worker";
import { buildEntryIdMap, sliceSha256 } from "@/foundation/rustledger";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import type { DirectiveJson } from "@rustledger/wasm";

// The WASM engine cannot boot under jest; the tests below exercise the real
// service logic with real ID/location hashing against stubbed parse IO.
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

const TXN_OLD = [
  "2026-03-04 *",
  "  Expenses:Food  4.00 USD",
  "  Assets:Cash",
].join("\n");
const TXN_NEW = TXN_OLD.replace("*", '* "Tea edit"');

const OPEN_FOOD = {
  type: "open",
  date: "2026-01-01",
  account: "Expenses:Food",
  currencies: ["USD"],
} as DirectiveJson;

const OPEN_CASH = {
  type: "open",
  date: "2026-01-01",
  account: "Assets:Cash",
  currencies: ["USD"],
} as DirectiveJson;

function txnDirective(narration?: string): DirectiveJson {
  return {
    type: "transaction",
    date: "2026-03-04",
    flag: "*",
    ...(narration === undefined ? {} : { narration }),
    tags: [],
    links: [],
    postings: [
      {
        account: "Expenses:Food",
        units: { number: "4.00", currency: "USD" },
      },
      { account: "Assets:Cash" },
    ],
  } as DirectiveJson;
}

const TXN_OLD_DIRECTIVE = txnDirective();
const TXN_NEW_DIRECTIVE = txnDirective("Tea edit");

const PRE_IDS = buildEntryIdMap([OPEN_FOOD, OPEN_CASH, TXN_OLD_DIRECTIVE]);
const POST_IDS = buildEntryIdMap([OPEN_FOOD, OPEN_CASH, TXN_NEW_DIRECTIVE]);
const OLD_ID = PRE_IDS.get(TXN_OLD_DIRECTIVE)!;
const NEW_ID = POST_IDS.get(TXN_NEW_DIRECTIVE)!;
expect(OLD_ID).toBeDefined();
expect(NEW_ID).toBeDefined();
expect(NEW_ID).not.toBe(OLD_ID);

const MAIN_PRE = [
  "2026-01-01 open Expenses:Food USD",
  "2026-01-01 open Assets:Cash USD",
  "",
  TXN_OLD,
  "",
].join("\n");

let files: Record<string, string>;
let committed: boolean;

function snapshot(
  directives: DirectiveJson[],
  locations: Map<string, { filename: string; lineno: number }>,
) {
  // Deliberately NOT pre-seeding locations: the stub returns the directives
  // plus the transport-safe source index exactly as the worker boundary
  // delivers them, so the location lookup only matches through the service's
  // own re-seed from `snapshot.sourceDetails`.
  return {
    directives,
    errors: [] as never[],
    sourceDetails: Object.fromEntries(locations),
  };
}

function service(ledgerLimits?: { exempt?: boolean }) {
  const giteaClientFactory = { getPublicApiClient: jest.fn() };
  return new LedgerJournalService(
    giteaClientFactory as never,
    {} as never,
    ledgerLimits,
  );
}

beforeEach(() => {
  committed = false;
  files = { "main.bean": MAIN_PRE };
  loadMock.mockReset();
  commitMock.mockReset();
  parseMock.mockReset();
  findMock.mockReset();
  loadMock.mockImplementation(async () => ({
    files,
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
      transforms: Map<string, (current: string | null) => string>,
    ) => {
      for (const [path, apply] of transforms) {
        files[path] = await apply(files[path] ?? null);
      }
      committed = true;
    },
  );
  findMock.mockImplementation(async (_f: unknown, _e: unknown, hash: string) =>
    hash === OLD_ID
      ? {
          file: "main.bean",
          slice: TXN_OLD,
          sha256: sliceSha256(TXN_OLD),
          startLine: 3,
          endLine: 6,
          localOccurrence: 0,
        }
      : null,
  );
  const pre = [OPEN_FOOD, OPEN_CASH, TXN_OLD_DIRECTIVE];
  const post = [OPEN_FOOD, OPEN_CASH, TXN_NEW_DIRECTIVE];
  parseMock.mockImplementation(async () =>
    committed
      ? snapshot(
          post,
          new Map([[NEW_ID, { filename: "main.bean", lineno: 4 }]]),
        )
      : snapshot(
          pre,
          new Map([[OLD_ID, { filename: "main.bean", lineno: 4 }]]),
        ),
  );
});

describe("updateSourceSlice newEntryHash", () => {
  it("returns the edited entry's new public ID, which resolves afterwards", async () => {
    const svc = service();
    const updated = await svc.updateSourceSlice({
      ledgerId: "alice/main",
      userId: "user-1",
      entryHash: OLD_ID,
      sha256sum: sliceSha256(TXN_OLD),
      newContent: TXN_NEW,
    });

    expect(updated.newEntryHash).toBe(NEW_ID);
    expect(files["main.bean"]).toContain('"Tea edit"');
    // w23-routine/042: the file the edit rewrote, for MCP's `wrote`.
    expect(updated.files).toEqual(["main.bean"]);
  });

  it("requests source details on the post-commit parse", async () => {
    const svc = service();
    await svc.updateSourceSlice({
      ledgerId: "alice/main",
      userId: "user-1",
      entryHash: OLD_ID,
      sha256sum: sliceSha256(TXN_OLD),
      newContent: TXN_NEW,
    });

    // Without source details the engine never attaches source locations, so
    // the location lookup cannot match and every update falls through to the
    // stale input hash. The resolution parse is the last one the update makes.
    const lastCall = parseMock.mock.calls.at(-1);
    expect(lastCall?.[2]).toEqual(
      expect.objectContaining({ includeSourceDetails: true }),
    );
  });
});

// The commit boundary checks the directive limit (w0/m6); the request's
// exemption has to reach it, or an exempt caller's edit would be counted.
describe("updateSourceSlice directive-limit exemption", () => {
  const update = (svc: LedgerJournalService) =>
    svc.updateSourceSlice({
      ledgerId: "alice/main",
      userId: "user-1",
      entryHash: OLD_ID,
      sha256sum: sliceSha256(TXN_OLD),
      newContent: TXN_NEW,
    });

  it("passes the request's exemption to the commit", async () => {
    await update(service({ exempt: true }));

    expect(commitMock.mock.calls[0][5].ledgerLimits).toEqual({
      exempt: true,
    });
  });

  it("commits unexempted by default", async () => {
    await update(service());

    expect(commitMock.mock.calls[0][5].ledgerLimits).toEqual({});
  });
});

// w23-routine/036: newContent was spliced in unchecked, so an `option` line or a
// second entry committed as an "update" of the entry it replaced.
// w31-routine/559: indented configuration and stack directives also execute in
// the engine and must be refused identically without touching the file.
// w31-routine/566: trailing syntax-recovered configuration, stack, and dated
// directives on header or indented lines must be refused too.
describe("updateSourceSlice newContent", () => {
  it.each([
    ['option "title" "qa-option"', "configures the ledger"],
    ['include "other.bean"', "configures the ledger"],
    [
      `${TXN_NEW}\n  plugin "beancount.plugins.auto_accounts"`,
      "configures the ledger",
    ],
    [
      `${TXN_NEW}\n  option "documents" "qa-missing-docs"`,
      "configures the ledger",
    ],
    [
      `${TXN_NEW}\n  option"documents""qa-missing-docs"`,
      "configures the ledger",
    ],
    [`${TXN_NEW}\n\n  include "other.bean"`, "configures the ledger"],
    [`${TXN_NEW}\n  pushtag #leaked`, "must be one dated directive"],
    [`${TXN_NEW}\n  pushmeta trip: "Lisbon"`, "must be one dated directive"],
    [
      '2026-03-04 * "Tea edit" option "operating_currency" "EUR"\n  Expenses:Food  4.00 USD\n  Assets:Cash',
      "configures the ledger",
    ],
    [
      '2026-03-04 * "Tea edit"\n  Expenses:Food  4.00 USD option "operating_currency" "EUR"\n  Assets:Cash',
      "configures the ledger",
    ],
    [
      '2026-03-04 * "Tea edit"\n  ref: "x" include "other.bean"\n  Expenses:Food  4.00 USD\n  Assets:Cash',
      "configures the ledger",
    ],
    [
      '2026-03-04 * "Tea edit" pushtag #leaked\n  Expenses:Food  4.00 USD\n  Assets:Cash',
      "must be one dated directive",
    ],
    [
      '2026-03-04 * "Tea edit"\n  ref: "x" pushmeta trip: "Lisbon"\n  Expenses:Food  4.00 USD\n  Assets:Cash',
      "must be one dated directive",
    ],
    [
      '2026-03-04 * "Tea edit" 2026-03-05 * "Second"\n  Expenses:Food  4.00 USD\n  Assets:Cash',
      "must be one dated directive",
    ],
    [`${TXN_NEW}\n${TXN_OLD}`, "holds 2 entries"],
    ["", "holds no entry"],
    ["; only a comment\n", "holds no entry"],
    ["pushtag #trip", "must be one dated directive"],
  ])("refuses %p without touching the file", async (newContent, problem) => {
    await expect(
      service().updateSourceSlice({
        ledgerId: "alice/main",
        userId: "user-1",
        entryHash: OLD_ID,
        sha256sum: sliceSha256(TXN_OLD),
        newContent,
      }),
    ).rejects.toMatchObject({
      category: "BAD_USER_INPUT",
      message: expect.stringContaining(problem),
    });
    expect(commitMock).not.toHaveBeenCalled();
    expect(files["main.bean"]).toBe(MAIN_PRE);
  });

  it("still commits one entry with a comment above it", async () => {
    await service().updateSourceSlice({
      ledgerId: "alice/main",
      userId: "user-1",
      entryHash: OLD_ID,
      sha256sum: sliceSha256(TXN_OLD),
      newContent: `; tea, not coffee\n${TXN_NEW}`,
    });
    expect(files["main.bean"]).toContain('"Tea edit"');
  });

  it("still commits metadata keys, strings, comments, tags, and accounts naming keywords", async () => {
    await service().updateSourceSlice({
      ledgerId: "alice/main",
      userId: "user-1",
      entryHash: OLD_ID,
      sha256sum: sliceSha256(TXN_OLD),
      newContent: [
        '2026-03-04 * "Tea edit" "option \\"x\\"" #option ^include ; option "operating_currency" "EUR"',
        '  option: "val"',
        '  plugin: "val"',
        '  include: "val"',
        '  pushtag: "val"',
        '  pushmeta_x: "val"',
        '  note: "line one',
        '  plugin something"',
        "  Expenses:Option:Fee    3.00 USD ; pushtag #not-a-tag",
        "  Expenses:Stock-option  3.00 USD",
        "  Assets:Cash           -6.00 USD",
      ].join("\n"),
    });
    expect(files["main.bean"]).toContain('option: "val"');
    expect(files["main.bean"]).toContain('plugin something"');
    expect(files["main.bean"]).toContain("Expenses:Option:Fee");
  });
});

// w31-routine/110: since w31-routine/106 the engine slices an entry dated `2026/03/04` and
// serves its text as written, so every edit of it starts from that text. The
// single-entry check read only `YYYY-MM-DD` and refused it, unchanged or not.
describe("updateSourceSlice on an entry dated 2026/03/04", () => {
  const SLASH_OLD = TXN_OLD.replace("2026-03-04", "2026/03/04");
  const SLASH_PRE = MAIN_PRE.replace(TXN_OLD, SLASH_OLD);

  beforeEach(() => {
    files = { "main.bean": SLASH_PRE };
    findMock.mockImplementation(
      async (_f: unknown, _e: unknown, hash: string) =>
        hash === OLD_ID
          ? {
              file: "main.bean",
              slice: SLASH_OLD,
              sha256: sliceSha256(SLASH_OLD),
              startLine: 3,
              endLine: 6,
              localOccurrence: 0,
            }
          : null,
    );
  });

  const update = (newContent: string, dryRun?: boolean) =>
    service().updateSourceSlice({
      ledgerId: "alice/main",
      userId: "user-1",
      entryHash: OLD_ID,
      sha256sum: sliceSha256(SLASH_OLD),
      newContent,
      dryRun,
    });

  it.each([true, false])(
    "answers its own slice, sent back as served, as unchanged (dry run: %s)",
    async (dryRun) => {
      const same = await update(SLASH_OLD, dryRun);

      expect(same.unchanged).toBe(true);
      expect(files["main.bean"]).toBe(SLASH_PRE);
    },
  );

  it.each(["2026/03/04", "2026-3-4", "2026/3/4", "2026-03/04"])(
    "refuses an edit dated %s, naming the rewrite",
    async (date) => {
      await expect(
        update(TXN_NEW.replace("2026-03-04", date)),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: `newContent dates its entry ${date}; an entry edit takes YYYY-MM-DD: write ${date} as 2026-03-04`,
        metadata: { field: "newContent" },
      });
      expect(commitMock).not.toHaveBeenCalled();
      expect(files["main.bean"]).toBe(SLASH_PRE);
    },
  );

  it("commits the edit with its date written 2026-03-04", async () => {
    const updated = await update(TXN_NEW);

    expect(updated.unchanged).toBe(false);
    expect(files["main.bean"]).toBe(MAIN_PRE.replace(TXN_OLD, TXN_NEW));
  });
});

// w31-routine/636: dated text the engine does not read as an entry (a balance
// in `usd`, under allowInvalid) leaves no entry at the replaced lines. The
// result named the request's hash as the new one, and that hash then answered
// NOT_FOUND to the next edit.
describe("updateSourceSlice to text the engine reads as no entry", () => {
  const DROPPED = TXN_NEW.replace("USD", "usd");

  beforeEach(() => {
    // The engine drops the edited transaction and reports the bad token on
    // its line; any other text parses as before.
    parseMock.mockImplementation(async (parsed: Record<string, string>) =>
      parsed["main.bean"].includes(" usd")
        ? {
            ...snapshot([OPEN_FOOD, OPEN_CASH], new Map()),
            errors: [
              { message: "Invalid token: 'usd'", file: "main.bean", line: 5 },
            ],
          }
        : snapshot(
            [OPEN_FOOD, OPEN_CASH, TXN_OLD_DIRECTIVE],
            new Map([[OLD_ID, { filename: "main.bean", lineno: 4 }]]),
          ),
    );
  });

  it.each([false, true])(
    "answers no hash for it, not the request's (dry run: %s)",
    async (dryRun) => {
      const updated = await service().updateSourceSlice({
        ledgerId: "alice/main",
        userId: "user-1",
        entryHash: OLD_ID,
        sha256sum: sliceSha256(TXN_OLD),
        newContent: DROPPED,
        allowInvalid: true,
        dryRun,
      });

      expect(updated.newEntryHash).toBeNull();
      expect(updated.entryHash).toBeNull();
      expect(updated.validation.newErrors).toEqual([
        expect.objectContaining({ message: "Invalid token: 'usd'" }),
      ]);
      expect(files["main.bean"]).toBe(
        dryRun ? MAIN_PRE : MAIN_PRE.replace(TXN_OLD, DROPPED),
      );
      // Its checksum is still the one the file's text carries.
      expect(updated.newSha256sum).toBe(sliceSha256(DROPPED));
    },
  );
});
