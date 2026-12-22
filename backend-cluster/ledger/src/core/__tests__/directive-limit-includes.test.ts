import { checkLedgerLimitsForFileChanges } from "@/core/ledger-limits";
import { getLedgerLimits } from "@/core/backend-v2-limits";
import { giteaClient } from "@/foundation/managed-prices/__tests__/test-support";
import { collectSourceFiles } from "@/foundation/rustledger";

// The limit counts what main.bean reaches, whatever the files are called. The
// check and the loader are real, over an in-memory repository. The engine
// cannot boot under jest, so the count is the dated lines of the files the
// real include walk reaches.
jest.mock("@/foundation/rustledger", () => ({
  ...jest.requireActual("@/foundation/rustledger"),
  countLedgerDirectives: async (files: Record<string, string>) =>
    collectSourceFiles(files, "main.bean")
      .flatMap((path) => files[path].split("\n"))
      .filter((line) => /^\d{4}-\d{2}-\d{2} /u.test(line)).length,
}));

jest.mock("@/core/backend-v2-limits", () => ({ getLedgerLimits: jest.fn() }));

const warn = jest.fn();
jest.mock("@/shared/logger", () => ({
  logger: {
    child: () => ({
      warn: (...args: unknown[]) => warn(...args),
      info: jest.fn(),
      debug: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

const LIMIT = 10;
const directives = (count: number) =>
  "2026-01-01 commodity USD\n".repeat(count);
const include = (path: string) => `include "${path}"\n`;
const pdf = Buffer.concat([
  Buffer.from("%PDF-1.7\n"),
  Buffer.from([0xff, 0xfe, 0x00]),
  Buffer.from(directives(50)),
]);

let ledgers = 0;
/** Check a change against a committed ledger of these files, each its own repository. */
function check(
  committed: Record<string, string>,
  change: Record<string, string | Buffer | null>,
): Promise<void> {
  ledgers += 1;
  return checkLedgerLimitsForFileChanges(
    giteaClient(committed).client,
    "alice",
    `books-${ledgers}`,
    Object.fromEntries(
      Object.entries(change).map(([path, content]) => [
        path,
        content && Buffer.from(content).toString("base64"),
      ]),
    ),
  );
}

const expectRefused = (refusal: Promise<void>, current: number) =>
  expect(refusal).rejects.toMatchObject({
    metadata: expect.objectContaining({
      code: "directive_limit_exceeded",
      details: { limit: LIMIT, current },
    }),
  });

beforeEach(() => {
  warn.mockClear();
  (getLedgerLimits as jest.Mock).mockResolvedValue({
    maxDirectives: LIMIT,
    maxRepoSizeKb: null,
  });
});

// The check lets a write through when it fails, so a pass must be a real one.
afterEach(() => expect(warn).not.toHaveBeenCalled());

describe("the directive limit and included files", () => {
  it.each(["entries.txt", "entries.BEAN", "entries", "2026/entries.ldg"])(
    "refuses an over-limit write to an included %s",
    async (path) => {
      const main = include(path);
      await expectRefused(
        check(
          { "main.bean": main, [path]: directives(2) },
          { [path]: directives(50) },
        ),
        50,
      );
      await expect(
        check(
          { "main.bean": main, [path]: directives(2) },
          { [path]: directives(LIMIT) },
        ),
      ).resolves.toBeUndefined();
    },
  );

  it("refuses an include added for a committed file, and what that file includes", async () => {
    await expectRefused(
      check(
        {
          "main.bean": directives(1),
          "old.txt": include("older.txt") + directives(4),
          "older.txt": directives(6),
        },
        { "main.bean": directives(1) + include("old.txt") },
      ),
      11,
    );
  });

  it("refuses an include and its file added together", async () => {
    await expectRefused(
      check(
        { "main.bean": directives(1) },
        {
          "main.bean": directives(1) + include("new.txt"),
          "new.txt": directives(50),
        },
      ),
      51,
    );
  });

  it("refuses a new file a committed include pattern reaches", async () => {
    await expectRefused(
      check(
        { "main.bean": include("txns/*.txt"), "txns/a.txt": directives(9) },
        { "txns/b.txt": directives(2) },
      ),
      11,
    );
  });

  it("refuses a file moved onto an included path", async () => {
    await expectRefused(
      check(
        {
          "main.bean": include("entries.txt"),
          "entries.txt": directives(1),
          "draft.txt": directives(50),
        },
        { "entries.txt": directives(50), "draft.txt": null },
      ),
      50,
    );
  });

  it("lets an over-limit included file be deleted or shrunk", async () => {
    const committed = {
      "main.bean": include("entries.txt"),
      "entries.txt": directives(50),
    };
    await expect(
      check(committed, { "entries.txt": null }),
    ).resolves.toBeUndefined();
    await expect(
      check(committed, { "entries.txt": directives(49) }),
    ).resolves.toBeUndefined();
    // The deleted file's entries leave the count of the same change.
    await expect(
      check(committed, {
        "entries.txt": null,
        "main.bean": include("entries.txt") + directives(LIMIT),
      }),
    ).resolves.toBeUndefined();
  });

  it("does not count a text file nothing includes", async () => {
    await expect(
      check(
        { "main.bean": directives(LIMIT) },
        { "notes.txt": directives(50), "bank.csv": directives(50) },
      ),
    ).resolves.toBeUndefined();
  });

  it("does not count a receipt, but still counts the entry beside it", async () => {
    const committed = { "main.bean": directives(LIMIT) };
    await expect(
      check(committed, { "documents/a.pdf": pdf }),
    ).resolves.toBeUndefined();
    await expectRefused(
      check(committed, {
        "documents/a.pdf": pdf,
        "main.bean": directives(LIMIT + 1),
      }),
      LIMIT + 1,
    );
  });
});
