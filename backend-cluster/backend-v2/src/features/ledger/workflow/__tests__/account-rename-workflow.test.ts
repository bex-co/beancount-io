import { AccountRenameWorkflow } from "../account-rename-workflow";
import type { Identity } from "@/server/api/identity";
import {
  BadUserInputError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@/shared/errors";

/** w1/m43/t002 — the rename reads the loaded files, gates the projection, and commits once. */

const IDENTITY: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
};
const LEDGER_ID = "alice/main";

type BeanError = {
  message: string;
  source?: { filename: string; lineno: number };
};

const MAIN = [
  'option "operating_currency" "USD"',
  'include "2026.bean"',
  "2026-01-01 open Assets:Bank:Checking USD",
  "2026-01-01 open Assets:Bank:Checking:Joint USD",
  "2026-01-01 open Expenses:Coffee USD",
  "2026-01-01 open Equity:Opening USD",
  "",
].join("\n");
const YEAR = [
  '2026-02-01 * "Coffee" "Assets:Bank:Checking stays in strings"',
  "  Expenses:Coffee  3.00 USD",
  "  Assets:Bank:Checking ; and in comments: Assets:Bank:Checking",
  "2026-02-28 balance Assets:Bank:Checking  -3.00 USD",
  "",
].join("\n");

const BUDGET =
  '2026-01-01 custom "budget" Assets:Bank:Checking:Joint "monthly" 50 USD\n';

function fixture(
  options: {
    files?: Record<string, string>;
    unloaded?: string[];
    lossy?: string[];
    projectedErrors?: BeanError[];
    baselineErrors?: BeanError[];
    mappings?: {
      id: string;
      plaidItemId: string;
      ledgerAccount: string;
      name: string | null;
    }[];
    remapFails?: boolean;
    forbidden?: boolean;
    /** A file changed between the read and the commit. */
    stale?: boolean;
    /** Repository files the ledger does not load, such as statements. */
    repoFiles?: string[];
  } = {},
) {
  const files = new Map(
    Object.entries(
      options.files ?? {
        "main.bean": MAIN,
        "2026.bean": YEAR,
        "budget.bean": BUDGET,
      },
    ),
  );
  const ledgerRepo = {
    projectedSourceFiles: jest.fn(async () =>
      [...files.keys()].filter((path) => !options.unloaded?.includes(path)),
    ),
    getFilesContent: jest.fn(async ({ paths }: { paths: string[] }) =>
      paths
        .filter((path) => files.has(path))
        .map((path) => ({
          path,
          content: files.get(path)!,
          sha: `sha-${path}`,
          ...(options.lossy?.includes(path) && { lossy: true as const }),
        })),
    ),
    checkProjectedFiles: jest.fn(async () => options.projectedErrors ?? []),
    // One level, as the repo service lists it: a missing folder is NOT_FOUND.
    listDirContent: jest.fn(async ({ dirPath }: { dirPath?: string }) => {
      const prefix = dirPath ? `${dirPath}/` : "";
      const entries = new Map<string, "file" | "dir">();
      for (const path of [...files.keys(), ...(options.repoFiles ?? [])]) {
        if (!path.startsWith(prefix)) continue;
        const [name, ...below] = path.slice(prefix.length).split("/");
        entries.set(`${prefix}${name}`, below.length > 0 ? "dir" : "file");
      }
      if (entries.size === 0) throw new NotFoundError(`Directory '${dirPath}'`);
      return [...entries].map(([path, type]) => ({
        path,
        type,
        sha: `sha-${path}`,
      }));
    }),
    changeGeneratedFiles: jest.fn(
      async (_params: {
        operations: {
          path: string;
          content?: string | null;
          sha?: string | null;
        }[];
      }) => {
        if (options.stale) {
          throw new ConflictError(
            "File",
            "2026.bean changed since it was read",
          );
        }
        return { commit: "c0ffee" };
      },
    ),
  };
  const ledgerData = {
    getErrors: jest.fn(async () => options.baselineErrors ?? []),
  };
  // The ledger's accounts: those an `open` in its loaded files opens.
  const ledgerAccount = {
    getAccounts: jest.fn(async () => [
      ...new Set(
        [...files]
          .filter(([path]) => !options.unloaded?.includes(path))
          .flatMap(([, text]) =>
            [...text.matchAll(/^\S+ open (\S+)/gmu)].map((match) => match[1]!),
          ),
      ),
    ]),
  };
  const mappings = options.mappings ?? [];
  const bankMappings = {
    list: jest.fn(async () => mappings),
    remap: jest.fn(async (_changes: unknown[]) => {
      if (options.remapFails) throw new Error("db down");
    }),
  };
  const authorization = {
    authorizeOrThrow: jest.fn(async () => {
      if (options.forbidden) throw new ForbiddenError("ledger.files.write");
    }),
  };
  const workflow = new AccountRenameWorkflow(
    ledgerRepo as never,
    ledgerData as never,
    ledgerAccount,
    authorization as never,
    bankMappings,
  );
  const rename = (input: {
    from: string;
    to: string;
    dryRun?: boolean;
    allowInvalid?: boolean;
  }) =>
    workflow.renameAccount({ identity: IDENTITY, ledgerId: LEDGER_ID, input });
  return {
    ledgerRepo,
    ledgerData,
    ledgerAccount,
    bankMappings,
    authorization,
    workflow,
    rename,
  };
}

describe("AccountRenameWorkflow (w1/m43)", () => {
  it("renames every loaded file in one commit, with each file's sha", async () => {
    const { ledgerRepo, rename } = fixture();
    const result = await rename({
      from: "Assets:Bank:Checking",
      to: "Assets:Bank:Main",
    });
    expect(ledgerRepo.changeGeneratedFiles).toHaveBeenCalledTimes(1);
    const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
    expect(operations.map((op) => [op.path, op.sha])).toEqual([
      ["main.bean", "sha-main.bean"],
      ["2026.bean", "sha-2026.bean"],
      ["budget.bean", "sha-budget.bean"],
    ]);
    const year = operations.find((op) => op.path === "2026.bean")!.content!;
    expect(year).toContain(
      "  Assets:Bank:Main ; and in comments: Assets:Bank:Checking",
    );
    expect(year).toContain('"Assets:Bank:Checking stays in strings"');
    expect(year).toContain("2026-02-28 balance Assets:Bank:Main  -3.00 USD");
    expect(result).toMatchObject({
      message:
        "Renamed Assets:Bank:Checking to Assets:Bank:Main: 5 lines in 3 files",
      commit: "c0ffee",
      dryRun: false,
      accounts: [
        { from: "Assets:Bank:Checking", to: "Assets:Bank:Main" },
        { from: "Assets:Bank:Checking:Joint", to: "Assets:Bank:Main:Joint" },
      ],
    });
    expect(
      result.files.map((file) => [
        file.path,
        file.changes.map((change) => change.line),
      ]),
    ).toEqual([
      ["main.bean", [3, 4]],
      ["2026.bean", [3, 4]],
      ["budget.bean", [1]],
    ]);
  });

  it("previews the same changes and commits nothing", async () => {
    const { ledgerRepo, rename } = fixture();
    const result = await rename({
      from: "Assets:Bank:Checking",
      to: "Assets:Bank:Main",
      dryRun: true,
    });
    expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    expect(result.commit).toBeUndefined();
    expect(result.message).toBe(
      "Would rename Assets:Bank:Checking to Assets:Bank:Main: 5 lines in 3 files",
    );
    expect(result.validation.valid).toBe(true);
  });

  it("refuses a rename that adds a bean-check error unless allowInvalid", async () => {
    const newError = {
      message: "Invalid reference to unknown account 'Assets:Bank:Main'",
    };
    const { ledgerRepo, rename } = fixture({ projectedErrors: [newError] });
    await expect(
      rename({ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" }),
    ).rejects.toMatchObject({
      category: "VALIDATION_FAILED",
    });
    expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    const preview = await rename({
      from: "Assets:Bank:Checking",
      to: "Assets:Bank:Main",
      dryRun: true,
    });
    expect(preview.validation.valid).toBe(false);
    await rename({
      from: "Assets:Bank:Checking",
      to: "Assets:Bank:Main",
      allowInvalid: true,
    });
    expect(ledgerRepo.changeGeneratedFiles).toHaveBeenCalledTimes(1);
  });

  describe("errors the ledger already had (w31-routine/114)", () => {
    const failing = (account: string) => ({
      message: `Balance failed for ${account}: expected -5.00 USD, got -3.00 USD`,
      source: { filename: "2026.bean", lineno: 4 },
    });
    const neverOpened = (account: string) => ({
      message: `Account ${account} was never opened`,
      source: { filename: "budget.bean", lineno: 1 },
    });

    it("previews and commits a rename that only renames them, with no allowInvalid", async () => {
      const { ledgerRepo, rename } = fixture({
        baselineErrors: [
          failing("Assets:Bank:Checking"),
          neverOpened("Assets:Bank:Checking:Joint"),
        ],
        projectedErrors: [
          failing("Assets:Bank:Main"),
          neverOpened("Assets:Bank:Main:Joint"),
        ],
      });
      const preview = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        dryRun: true,
      });
      expect(preview.validation).toEqual({
        errorsBefore: 2,
        errorsAfter: 2,
        newErrors: [],
        valid: true,
      });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
      });
      expect(result.commit).toBe("c0ffee");
      expect(result.validation.valid).toBe(true);
      expect(ledgerRepo.changeGeneratedFiles).toHaveBeenCalledTimes(1);
    });

    it("still refuses an error the rename adds beside them", async () => {
      const added = {
        message:
          "Invalid reference to unknown account 'Assets:Bank:Main:Joint'",
        source: { filename: "budget.bean", lineno: 1 },
      };
      const { ledgerRepo, rename } = fixture({
        baselineErrors: [failing("Assets:Bank:Checking")],
        projectedErrors: [failing("Assets:Bank:Main"), added],
      });
      const preview = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        dryRun: true,
      });
      expect(preview.validation.newErrors).toEqual([
        { message: added.message, source: "budget.bean:1" },
      ]);
      await expect(
        rename({ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" }),
      ).rejects.toMatchObject({ category: "VALIDATION_FAILED" });
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    });
  });

  // bean-check never reads a `custom "budget"` account, so the rename runs
  // the file writes' budget check (w31-routine/437).
  describe("budgets (w31-routine/437)", () => {
    const HOME = [
      "2026-01-01 open Expenses:Home:Rent USD",
      '2026-01-01 custom "budget" Expenses:Home "monthly" 300 USD',
      "",
    ].join("\n");
    const STRANDED =
      "budget account Expenses:Home is not opened in this ledger, nor is any account under it";

    it.each([
      ["beside its account's open", { "home.bean": HOME }, "home.bean:2"],
      [
        "in a file the rename leaves alone",
        {
          "home.bean": HOME.split("\n")[0]!,
          "budgets.bean": HOME.split("\n")[1]!,
        },
        "budgets.bean:1",
      ],
    ])(
      "names a budget %s whose last account the rename moves out from under it, refusing the commit unless allowInvalid",
      async (_, files, source) => {
        const { ledgerRepo, rename } = fixture({
          files: { "main.bean": MAIN, ...files },
        });
        const move = { from: "Expenses:Home:Rent", to: "Expenses:Rent" };
        const preview = await rename({ ...move, dryRun: true });
        expect(preview.validation).toEqual({
          errorsBefore: 0,
          errorsAfter: 1,
          newErrors: [{ message: expect.stringContaining(STRANDED), source }],
          valid: false,
        });
        await expect(rename(move)).rejects.toMatchObject({
          category: "VALIDATION_FAILED",
        });
        expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
        const forced = await rename({ ...move, allowInvalid: true });
        expect(forced.validation.valid).toBe(false);
        expect(ledgerRepo.changeGeneratedFiles).toHaveBeenCalledTimes(1);
      },
    );

    it("keeps a budget it renames with its account, one that matched nothing before included", async () => {
      const { rename } = fixture({
        files: {
          "main.bean": MAIN,
          "home.bean": `${HOME}2026-01-01 custom "budget" Expenses:Home:Snacks "monthly" 20 USD\n`,
        },
      });
      const result = await rename({
        from: "Expenses:Home",
        to: "Expenses:House",
      });
      expect(result.commit).toBe("c0ffee");
      expect(result.validation).toMatchObject({ newErrors: [], valid: true });
    });

    // w31-routine/450: Fava 1.31 reads a quoted first value as the budget's
    // account, but the rename rewrites account tokens only, so the string
    // stays on the old name, and the rename names the budget it strands.
    it("names a budget whose account is quoted, which the rename leaves on the old name", async () => {
      const { ledgerRepo, rename } = fixture({
        files: {
          "main.bean": MAIN,
          "home.bean": HOME.replace(
            'budget" Expenses:Home',
            'budget" "Expenses:Home"',
          ),
        },
      });
      const move = { from: "Expenses:Home", to: "Expenses:House" };
      const preview = await rename({ ...move, dryRun: true });
      expect(preview.validation).toEqual({
        errorsBefore: 0,
        errorsAfter: 1,
        newErrors: [
          { message: expect.stringContaining(STRANDED), source: "home.bean:2" },
        ],
        valid: false,
      });
      await expect(rename(move)).rejects.toMatchObject({
        category: "VALIDATION_FAILED",
      });
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    });

    it("passes a quoted budget under the renamed account that matched nothing before", async () => {
      const { rename } = fixture({
        files: {
          "main.bean": MAIN,
          "home.bean": `${HOME}2026-01-01 custom "budget" "Expenses:Home:Snacks" "monthly" 20 USD\n`,
        },
      });
      const result = await rename({
        from: "Expenses:Home",
        to: "Expenses:House",
      });
      expect(result.commit).toBe("c0ffee");
      expect(result.validation).toMatchObject({ newErrors: [], valid: true });
    });

    it("reads no accounts when no loaded file holds a budget", async () => {
      const { ledgerAccount, rename } = fixture({
        files: { "main.bean": MAIN, "2026.bean": YEAR },
      });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
      });
      expect(result.validation.valid).toBe(true);
      expect(ledgerAccount.getAccounts).not.toHaveBeenCalled();
    });
  });

  it.each([
    [
      "an invalid target",
      "Assets:Bank:Checking",
      "assets:lower",
      /not an account name Beancount loads/,
    ],
    [
      "another root",
      "Assets:Bank:Checking",
      "Liabilities:Bank",
      /changes how every report reads it/,
    ],
    [
      "the same account",
      "Assets:Bank:Checking",
      "Assets:Bank:Checking",
      /the same account/,
    ],
  ])("refuses %s before reading anything", async (_case, from, to, message) => {
    const { ledgerRepo, rename } = fixture();
    await expect(rename({ from, to })).rejects.toThrow(message);
    expect(ledgerRepo.projectedSourceFiles).not.toHaveBeenCalled();
  });

  describe("non-Latin names (w31-routine/013)", () => {
    const FOOD = [
      "2026-01-01 open Expenses:Food:日本 USD",
      "2026-01-01 open Expenses:日本 USD",
      '2026-03-01 * "Ramen"',
      "  Expenses:Food:日本  12 USD",
      "  Expenses:日本  1 USD",
      "  Assets:Bank:Checking",
      "",
    ].join("\n");
    const files = { "main.bean": MAIN, "food.bean": FOOD };

    it("previews a non-Latin leaf renamed to another as valid", async () => {
      const { ledgerRepo, rename } = fixture({ files });
      const result = await rename({
        from: "Expenses:Food:日本",
        to: "Expenses:Food:食品",
        dryRun: true,
      });
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
      expect(result.validation.valid).toBe(true);
      expect(result.accounts).toEqual([
        { from: "Expenses:Food:日本", to: "Expenses:Food:食品" },
      ]);
      expect(result.files).toEqual([
        {
          path: "food.bean",
          changes: [
            {
              line: 1,
              before: "2026-01-01 open Expenses:Food:日本 USD",
              after: "2026-01-01 open Expenses:Food:食品 USD",
            },
            {
              line: 4,
              before: "  Expenses:Food:日本  12 USD",
              after: "  Expenses:Food:食品  12 USD",
            },
          ],
        },
      ]);
    });

    it("renames a non-Latin leaf out to an ASCII name in one commit", async () => {
      const { ledgerRepo, rename } = fixture({ files });
      await rename({ from: "Expenses:Food:日本", to: "Expenses:Food:Japan" });
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      expect(operations.map((op) => op.path)).toEqual(["food.bean"]);
      expect(operations[0].content).toBe(
        FOOD.replaceAll("Expenses:Food:日本", "Expenses:Food:Japan"),
      );
    });

    it("renames out of a name only the hosted engine loads, to one stock Beancount loads", async () => {
      const { ledgerRepo, rename } = fixture({ files });
      const result = await rename({
        from: "Expenses:日本",
        to: "Expenses:Japan",
      });
      expect(result.accounts).toEqual([
        { from: "Expenses:日本", to: "Expenses:Japan" },
      ]);
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      expect(operations[0].content).toContain("  Expenses:Japan  1 USD");
      expect(operations[0].content).toContain("  Expenses:Food:日本  12 USD");
    });

    // w23-routine/583: the rename was refused, so nothing but an edit of the
    // file got a ledger rid of such a name.
    it.each([
      ["Assets:Bank:épargne", "Assets:Bank:Épargne"],
      ["Assets:Cash:🍕", "Assets:Cash:Pizza"],
    ])("renames out of %s, a name only a file opens", async (from, to) => {
      const text = `2026-01-01 open ${from} USD\n2026-01-01 open ${from}2 USD\n2026-03-01 balance ${from}:A 0 USD\n`;
      const { ledgerRepo, rename } = fixture({ files: { "main.bean": text } });
      const result = await rename({ from, to });
      expect(result.accounts).toEqual([
        { from, to },
        { from: `${from}:A`, to: `${to}:A` },
      ]);
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      expect(operations[0].content).toBe(
        `2026-01-01 open ${to} USD\n2026-01-01 open ${from}2 USD\n2026-03-01 balance ${to}:A 0 USD\n`,
      );
    });

    const NEW_NAME =
      /not an account name Beancount loads\. .*the first component starts with a capital letter or a digit/;
    it.each([
      [
        "a lowercase ASCII start",
        "Expenses:Food:Coffee",
        "Expenses:Food:coffee",
        "to",
        NEW_NAME,
      ],
      [
        "a non-Latin first component",
        "Expenses:Food:日本",
        "Expenses:日本2",
        "to",
        NEW_NAME,
      ],
      [
        "a lowercase non-ASCII start",
        "Expenses:Food:日本",
        "Expenses:Food:épicerie",
        "to",
        NEW_NAME,
      ],
      [
        "a space inside a component",
        "Expenses:Food:日本",
        "Expenses:Food:日　本",
        "to",
        NEW_NAME,
      ],
      [
        "an empty component",
        "Expenses:Food:日本",
        "Expenses:Food::日本",
        "to",
        NEW_NAME,
      ],
      [
        "a lowercase ASCII start as from",
        "Expenses:Food:coffee",
        "Expenses:Food:Coffee",
        "from",
        // `from` may be a name no write opens, so its rule says so.
        /not an account name Beancount loads\. .*each later component starts with a capital letter A–Z, a digit, or any non-ASCII character/,
      ],
    ])(
      "refuses %s before reading anything, stating the rule",
      async (_case, from, to, field, rule) => {
        const { ledgerRepo, rename } = fixture({ files });
        const refused = rename({ from, to });
        await expect(refused).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field },
        });
        await expect(refused).rejects.toThrow(rule);
        expect(ledgerRepo.projectedSourceFiles).not.toHaveBeenCalled();
      },
    );
  });

  it("answers FORBIDDEN before judging the request for a credential without write", async () => {
    const { ledgerRepo, rename } = fixture({ forbidden: true });
    await expect(
      rename({ from: "Assets:Bank:Checking", to: "not valid" }),
    ).rejects.toMatchObject({ category: "FORBIDDEN" });
    expect(ledgerRepo.projectedSourceFiles).not.toHaveBeenCalled();
  });

  it("refuses the whole rename when a file changed since the read, moving no mapping", async () => {
    const { bankMappings, rename } = fixture({
      stale: true,
      mappings: [
        {
          id: "pacc_1",
          plaidItemId: "pi_1",
          ledgerAccount: "Assets:Bank:Checking",
          name: "Chase",
        },
      ],
    });
    await expect(
      rename({ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" }),
    ).rejects.toMatchObject({ category: "CONFLICT" });
    expect(bankMappings.remap).not.toHaveBeenCalled();
  });

  it("refuses a rename onto an account the ledger already uses", async () => {
    const { ledgerRepo, rename } = fixture();
    await expect(
      rename({
        from: "Assets:Bank:Checking:Joint",
        to: "Assets:Bank:Checking",
      }),
    ).rejects.toThrow(/Assets:Bank:Checking is already in the ledger/);
    expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
  });

  it("renames a parent onto a name only its descendant shares a prefix with", async () => {
    // Assets:Bank:Checking:Joint -> Assets:Bank:Joint: `Assets:Bank` is a
    // prefix of names in the ledger, but no account is named Assets:Bank:Joint.
    const { rename } = fixture();
    const result = await rename({
      from: "Assets:Bank:Checking:Joint",
      to: "Assets:Bank:Joint",
    });
    expect(result.accounts).toEqual([
      { from: "Assets:Bank:Checking:Joint", to: "Assets:Bank:Joint" },
    ]);
  });

  it("answers NOT_FOUND when no loaded file names the account", async () => {
    const { rename } = fixture({
      unloaded: ["2026.bean"],
      files: { "main.bean": MAIN, "2026.bean": YEAR },
    });
    await expect(
      rename({ from: "Assets:Cash", to: "Assets:Wallet" }),
    ).rejects.toMatchObject({
      category: "NOT_FOUND",
    });
  });

  it("leaves a file the ledger does not load alone", async () => {
    const { ledgerRepo, rename } = fixture({ unloaded: ["2026.bean"] });
    await rename({ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" });
    const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
    expect(operations.map((op) => op.path)).toEqual([
      "main.bean",
      "budget.bean",
    ]);
  });

  it("refuses to rewrite a file that is not valid UTF-8", async () => {
    const { ledgerRepo, rename } = fixture({ lossy: ["2026.bean"] });
    await expect(
      rename({ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" }),
    ).rejects.toThrow(/2026.bean is not valid UTF-8/);
    expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
  });

  describe("bank mappings (t003)", () => {
    const MAPPINGS = [
      {
        id: "pacc_1",
        plaidItemId: "pi_1",
        ledgerAccount: "Assets:Bank:Checking",
        name: "Chase Checking",
      },
      {
        id: "pacc_2",
        plaidItemId: "pi_2",
        ledgerAccount: "Assets:Bank:Checking:Joint",
        name: null,
      },
      {
        id: "pacc_3",
        plaidItemId: "pi_1",
        ledgerAccount: "Assets:Bank:CheckingOld",
        name: "Chase Old",
      },
      {
        id: "pacc_4",
        plaidItemId: "pi_1",
        ledgerAccount: "Liabilities:Card",
        name: "Chase Card",
      },
    ];

    it("lists the mappings a preview would move and moves nothing", async () => {
      const { bankMappings, rename } = fixture({ mappings: MAPPINGS });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        dryRun: true,
      });
      expect(result.bankMappings).toEqual([
        {
          plaidAccount: "Chase Checking",
          from: "Assets:Bank:Checking",
          to: "Assets:Bank:Main",
          updated: false,
        },
        {
          plaidAccount: null,
          from: "Assets:Bank:Checking:Joint",
          to: "Assets:Bank:Main:Joint",
          updated: false,
        },
      ]);
      expect(bankMappings.remap).not.toHaveBeenCalled();
    });

    it("moves each mapping of the account or one under it after the commit", async () => {
      const { ledgerRepo, bankMappings, rename } = fixture({
        mappings: MAPPINGS,
      });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
      });
      expect(bankMappings.remap).toHaveBeenCalledWith([
        {
          id: "pacc_1",
          plaidItemId: "pi_1",
          ledgerAccount: "Assets:Bank:Main",
        },
        {
          id: "pacc_2",
          plaidItemId: "pi_2",
          ledgerAccount: "Assets:Bank:Main:Joint",
        },
      ]);
      // After the files committed, never before.
      expect(
        ledgerRepo.changeGeneratedFiles.mock.invocationCallOrder[0],
      ).toBeLessThan(bankMappings.remap.mock.invocationCallOrder[0]);
      expect(result.bankMappings.every((mapping) => mapping.updated)).toBe(
        true,
      );
      expect(result.message).toBe(
        "Renamed Assets:Bank:Checking to Assets:Bank:Main: 5 lines in 3 files",
      );
    });

    it("reports the mappings a failed update left behind, and keeps the commit", async () => {
      const { rename } = fixture({ mappings: MAPPINGS, remapFails: true });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
      });
      expect(result.commit).toBe("c0ffee");
      expect(result.bankMappings.map((mapping) => mapping.updated)).toEqual([
        false,
        false,
      ]);
      expect(result.message).toMatch(
        /; 2 bank mappings still name Assets:Bank:Checking: map them to Assets:Bank:Main again$/,
      );
    });

    it("does not touch mappings when the rename is refused", async () => {
      const { bankMappings, rename } = fixture({
        mappings: MAPPINGS,
        projectedErrors: [{ message: "new error" }],
      });
      await expect(
        rename({ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" }),
      ).rejects.toMatchObject({
        category: "VALIDATION_FAILED",
      });
      expect(bankMappings.remap).not.toHaveBeenCalled();
    });
  });

  // The commit was made, its answer was lost, and the same call comes again.
  describe("bank mappings that a lost answer left behind (w31-routine/793)", () => {
    const RENAME = { from: "Assets:Bank:Checking", to: "Assets:Bank:Main" };
    const RENAMED = {
      "main.bean": MAIN.replaceAll(RENAME.from, RENAME.to),
      "2026.bean": YEAR.replaceAll(RENAME.from, RENAME.to),
    };
    const mapping = (id: string, ledgerAccount: string) => ({
      id,
      plaidItemId: "pi_1",
      ledgerAccount,
      name: id,
    });
    const MAPPINGS = [
      mapping("own", "Assets:Bank:Checking"),
      mapping("joint", "Assets:Bank:Checking:Joint"),
      mapping("other", "Assets:Bank:CheckingOld"),
      mapping("unopened", "Assets:Bank:Checking:Unopened"),
    ];
    const moved = (updated: boolean) => [
      {
        plaidAccount: "own",
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        updated,
      },
      {
        plaidAccount: "joint",
        from: "Assets:Bank:Checking:Joint",
        to: "Assets:Bank:Main:Joint",
        updated,
      },
    ];

    it("moves them to the accounts the files name, and writes no file", async () => {
      const { ledgerRepo, bankMappings, rename } = fixture({
        files: RENAMED,
        mappings: MAPPINGS,
        baselineErrors: [{ message: "old error" }],
        projectedErrors: [{ message: "old error" }],
      });
      const result = await rename(RENAME);
      expect(result).toEqual({
        ...RENAME,
        message:
          "Moved 2 bank mappings from Assets:Bank:Checking to Assets:Bank:Main; no file names Assets:Bank:Checking any more",
        accounts: [],
        files: [],
        documents: [],
        bankMappings: moved(true),
        validation: {
          errorsBefore: 1,
          errorsAfter: 1,
          newErrors: [],
          valid: true,
        },
        dryRun: false,
      });
      expect(bankMappings.remap).toHaveBeenCalledWith([
        { id: "own", plaidItemId: "pi_1", ledgerAccount: "Assets:Bank:Main" },
        {
          id: "joint",
          plaidItemId: "pi_1",
          ledgerAccount: "Assets:Bank:Main:Joint",
        },
      ]);
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    });

    it("lists them in a preview and moves nothing", async () => {
      const { bankMappings, rename } = fixture({
        files: RENAMED,
        mappings: MAPPINGS.slice(0, 1),
      });
      expect(await rename({ ...RENAME, dryRun: true })).toMatchObject({
        message: expect.stringMatching(/^Would move 1 bank mapping from /),
        bankMappings: moved(false).slice(0, 1),
        dryRun: true,
      });
      expect(bankMappings.remap).not.toHaveBeenCalled();
    });

    it("fails when they cannot be moved, since nothing else was done", async () => {
      const { rename } = fixture({
        files: RENAMED,
        mappings: MAPPINGS,
        remapFails: true,
      });
      await expect(rename(RENAME)).rejects.toThrow("db down");
    });

    it.each([
      ["no mapping has the old name", RENAMED, MAPPINGS.slice(2, 3)],
      ["no file names the mapping's new account", RENAMED, MAPPINGS.slice(3)],
      ["no file has the new name", { "main.bean": "" }, MAPPINGS],
    ])("is NOT_FOUND when %s", async (_name, files, mappings) => {
      const { bankMappings, rename } = fixture({ files, mappings });
      await expect(rename(RENAME)).rejects.toThrow(NotFoundError);
      expect(bankMappings.remap).not.toHaveBeenCalled();
    });
  });

  // w31-routine/149: a documents folder moves with its account, but a ledger file
  // inside it stays where its include names it.
  describe("reverting a rename (w31-routine/150)", () => {
    const MAPPINGS = [
      {
        id: "pacc_1",
        plaidItemId: "pi_1",
        ledgerAccount: "Assets:Bank:Main",
        name: "Chase Checking",
      },
      {
        id: "pacc_2",
        plaidItemId: "pi_2",
        ledgerAccount: "Assets:Bank:Main:Joint",
        name: null,
      },
      {
        id: "pacc_3",
        plaidItemId: "pi_1",
        ledgerAccount: "Assets:Bank:Main:Later",
        name: "Opened after the rename",
      },
    ];
    const renameCommit = {
      files: [
        {
          path: "main.bean",
          before: MAIN,
          after: MAIN.replaceAll("Assets:Bank:Checking", "Assets:Bank:Main"),
        },
      ],
    };
    const revert = (
      workflow: ReturnType<typeof fixture>["workflow"],
      commit: {
        files: { path: string; before: string; after: string }[];
      },
    ) =>
      workflow.revertedBankMappings({
        identity: IDENTITY,
        ledgerId: LEDGER_ID,
        ...commit,
        overlays: commit.files.map(({ path, before }) => ({
          path,
          content: before,
        })),
      });

    it("moves back each mapping that names an account the commit renamed", async () => {
      const { workflow, authorization } = fixture({ mappings: MAPPINGS });
      expect(await revert(workflow, renameCommit)).toEqual([
        {
          id: "pacc_1",
          plaidItemId: "pi_1",
          plaidAccount: "Chase Checking",
          from: "Assets:Bank:Main",
          to: "Assets:Bank:Checking",
        },
        {
          id: "pacc_2",
          plaidItemId: "pi_2",
          plaidAccount: null,
          from: "Assets:Bank:Main:Joint",
          to: "Assets:Bank:Checking:Joint",
        },
      ]);
      expect(authorization.authorizeOrThrow).toHaveBeenCalledTimes(1);
    });

    it("reads no mapping and decides nothing for a commit that renamed no account", async () => {
      const { workflow, authorization, bankMappings } = fixture({
        mappings: MAPPINGS,
      });
      expect(
        await revert(workflow, {
          files: [
            {
              path: "main.bean",
              before: MAIN,
              after: `${MAIN}; a note\n`,
            },
          ],
        }),
      ).toEqual([]);
      expect(bankMappings.list).not.toHaveBeenCalled();
      expect(authorization.authorizeOrThrow).not.toHaveBeenCalled();
    });

    it("answers FORBIDDEN before reading the mappings", async () => {
      const { workflow, bankMappings } = fixture({
        mappings: MAPPINGS,
        forbidden: true,
      });
      await expect(revert(workflow, renameCommit)).rejects.toThrow(
        ForbiddenError,
      );
      expect(bankMappings.list).not.toHaveBeenCalled();
    });

    it("says whether the moves landed", async () => {
      const moves = [
        {
          id: "pacc_1",
          plaidItemId: "pi_1",
          plaidAccount: null,
          from: "Assets:Bank:Main",
          to: "Assets:Bank:Checking",
        },
      ];
      const ok = fixture();
      expect(
        await ok.workflow.moveBankMappings({ ledgerId: LEDGER_ID, moves }),
      ).toBe(true);
      expect(ok.bankMappings.remap).toHaveBeenCalledWith([
        {
          id: "pacc_1",
          plaidItemId: "pi_1",
          ledgerAccount: "Assets:Bank:Checking",
        },
      ]);
      expect(
        await ok.workflow.moveBankMappings({ ledgerId: LEDGER_ID, moves: [] }),
      ).toBe(true);
      expect(ok.bankMappings.remap).toHaveBeenCalledTimes(1);

      const down = fixture({ remapFails: true });
      expect(
        await down.workflow.moveBankMappings({ ledgerId: LEDGER_ID, moves }),
      ).toBe(false);
    });
  });

  describe("documents folders", () => {
    const ROOTED = [
      'option "documents" "."',
      'include "Assets/Bank/Checking/2026.bean"',
      "2026-01-01 open Assets:Bank:Checking USD",
      "2026-01-01 open Expenses:Coffee USD",
      "",
    ].join("\n");
    const STATEMENT = "Assets/Bank/Checking/2026-08-15.statement.pdf";

    it("moves the statements and leaves a file the ledger loads in place", async () => {
      const { ledgerRepo, rename } = fixture({
        files: {
          "main.bean": ROOTED,
          "Assets/Bank/Checking/2026.bean": YEAR,
        },
        repoFiles: [STATEMENT],
      });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
      });
      expect(result.documents).toEqual([
        { from: STATEMENT, to: "Assets/Bank/Main/2026-08-15.statement.pdf" },
      ]);
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      expect(operations.map((op) => op.path)).toEqual([
        "main.bean",
        "Assets/Bank/Checking/2026.bean",
        "Assets/Bank/Main/2026-08-15.statement.pdf",
      ]);
    });

    // w31-routine/552: glued/escaped option "documents" moves folders; trailing junk does not.
    it.each(['option"documents""."', 'option "docu\\ments" "."'])(
      "moves document folders when declared as %s",
      async (optionLine) => {
        const { rename } = fixture({
          files: {
            "main.bean": ROOTED.replace('option "documents" "."', optionLine),
            "Assets/Bank/Checking/2026.bean": YEAR,
          },
          repoFiles: [STATEMENT],
        });
        const result = await rename({
          from: "Assets:Bank:Checking",
          to: "Assets:Bank:Main",
          dryRun: true,
        });
        expect(result.documents).toEqual([
          { from: STATEMENT, to: "Assets/Bank/Main/2026-08-15.statement.pdf" },
        ]);
      },
    );

    it("ignores option documents lines with trailing junk (w31-routine/552)", async () => {
      const { ledgerRepo, rename } = fixture({
        files: {
          "main.bean": ROOTED.replace(
            'option "documents" "."',
            'option "documents" "." junk',
          ),
          "Assets/Bank/Checking/2026.bean": YEAR,
        },
        repoFiles: [STATEMENT],
      });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        dryRun: true,
      });
      expect(result.documents).toEqual([]);
      expect(ledgerRepo.listDirContent).not.toHaveBeenCalled();
    });

    it("rewrites each document line naming a moved file and checks the tree the moves leave (w31-routine/181)", async () => {
      const STATEMENTS = [
        '2026-08-15 document Assets:Bank:Checking "2026-08-15.statement.pdf" ^stmt',
        '2026-08-16 document Expenses:Coffee "/Assets/Bank/Checking/2026-08-15.statement.pdf"',
        '2026-08-17 document Assets:Bank:Checking "missing.pdf"',
        "",
      ].join("\n");
      const { ledgerRepo, rename } = fixture({
        files: {
          "main.bean": ROOTED,
          "Assets/Bank/Checking/2026.bean": STATEMENTS,
        },
        repoFiles: [STATEMENT],
      });
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        dryRun: true,
      });
      expect(result.files).toEqual([
        {
          path: "main.bean",
          changes: [
            {
              line: 3,
              before: "2026-01-01 open Assets:Bank:Checking USD",
              after: "2026-01-01 open Assets:Bank:Main USD",
            },
          ],
        },
        {
          path: "Assets/Bank/Checking/2026.bean",
          changes: [
            {
              line: 1,
              before:
                '2026-08-15 document Assets:Bank:Checking "2026-08-15.statement.pdf" ^stmt',
              after:
                '2026-08-15 document Assets:Bank:Main "../Main/2026-08-15.statement.pdf" ^stmt',
            },
            {
              line: 2,
              before:
                '2026-08-16 document Expenses:Coffee "/Assets/Bank/Checking/2026-08-15.statement.pdf"',
              after:
                '2026-08-16 document Expenses:Coffee "/Assets/Bank/Main/2026-08-15.statement.pdf"',
            },
            {
              line: 3,
              before: '2026-08-17 document Assets:Bank:Checking "missing.pdf"',
              after: '2026-08-17 document Assets:Bank:Main "missing.pdf"',
            },
          ],
        },
      ]);
      expect(result.message).toBe(
        "Would rename Assets:Bank:Checking to Assets:Bank:Main: 4 lines in 2 files, 1 document moved",
      );
      // The projection holds the rewritten text and the move, as the commit
      // leaves the tree.
      const { overlays } = (
        ledgerRepo.checkProjectedFiles.mock.calls as unknown as [
          { overlays: { path: string; content: string | null }[] },
        ][]
      )[0][0];
      expect(overlays.map(({ path, content }) => [path, content])).toEqual([
        ["main.bean", ROOTED.replace("Checking USD", "Main USD")],
        [
          "Assets/Bank/Checking/2026.bean",
          [
            '2026-08-15 document Assets:Bank:Main "../Main/2026-08-15.statement.pdf" ^stmt',
            '2026-08-16 document Expenses:Coffee "/Assets/Bank/Main/2026-08-15.statement.pdf"',
            '2026-08-17 document Assets:Bank:Main "missing.pdf"',
            "",
          ].join("\n"),
        ],
        [STATEMENT, null],
        ["Assets/Bank/Main/2026-08-15.statement.pdf", ""],
      ]);
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    });

    it("refiles date-glued, indented, BOM-prefixed, and escape-bearing document lines (w31-routine/571)", async () => {
      const TAB_STMT = "Assets/Bank/Checking/2026-08-16\tstmt.pdf";
      const DOCS_FILE = [
        '\uFEFF2026-08-15document Assets:Bank:Checking "../Assets/Bank/Checking/2026-08-15.statement.pdf"',
        '  2026-08-16 document Assets:Bank:Checking "../Assets/Bank/Checking/2026-08-16\\tstmt.pdf"',
        '2026-08-17document Expenses:Coffee"../Assets/Bank/Checking/2026-08-15.statement.pdf"',
        "",
      ].join("\n");
      const { ledgerRepo, rename } = fixture({
        files: {
          "main.bean": ROOTED,
          "books/docs.bean": DOCS_FILE,
        },
        repoFiles: [STATEMENT, TAB_STMT],
      });
      const preview = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
        dryRun: true,
      });
      expect(preview.validation.valid).toBe(true);
      expect(preview.files).toContainEqual({
        path: "books/docs.bean",
        changes: [
          {
            line: 1,
            before:
              '2026-08-15document Assets:Bank:Checking "../Assets/Bank/Checking/2026-08-15.statement.pdf"',
            after:
              '2026-08-15document Assets:Bank:Main "../Assets/Bank/Main/2026-08-15.statement.pdf"',
          },
          {
            line: 2,
            before:
              '  2026-08-16 document Assets:Bank:Checking "../Assets/Bank/Checking/2026-08-16\\tstmt.pdf"',
            after:
              '  2026-08-16 document Assets:Bank:Main "../Assets/Bank/Main/2026-08-16\\tstmt.pdf"',
          },
          {
            line: 3,
            before:
              '2026-08-17document Expenses:Coffee"../Assets/Bank/Checking/2026-08-15.statement.pdf"',
            after:
              '2026-08-17document Expenses:Coffee"../Assets/Bank/Main/2026-08-15.statement.pdf"',
          },
        ],
      });
      const { overlays } = (
        ledgerRepo.checkProjectedFiles.mock.calls as unknown as [
          { overlays: { path: string; content: string | null }[] },
        ][]
      )[0][0];
      expect(
        overlays.find((overlay) => overlay.path === "books/docs.bean")?.content,
      ).toBe(
        [
          '\uFEFF2026-08-15document Assets:Bank:Main "../Assets/Bank/Main/2026-08-15.statement.pdf"',
          '  2026-08-16 document Assets:Bank:Main "../Assets/Bank/Main/2026-08-16\\tstmt.pdf"',
          '2026-08-17document Expenses:Coffee"../Assets/Bank/Main/2026-08-15.statement.pdf"',
          "",
        ].join("\n"),
      );
    });

    it("refuses to refile a document line in a file that is not valid UTF-8", async () => {
      const { ledgerRepo, rename } = fixture({
        files: {
          "main.bean": ROOTED,
          "Assets/Bank/Checking/2026.bean": YEAR,
          "statements.bean":
            '2026-08-16 document Expenses:Coffee "Assets/Bank/Checking/2026-08-15.statement.pdf"\n',
        },
        repoFiles: [STATEMENT],
        lossy: ["statements.bean"],
      });
      await expect(
        rename({ from: "Assets:Bank:Checking", to: "Assets:Bank:Main" }),
      ).rejects.toThrow("statements.bean is not valid UTF-8");
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    });

    it("lists nothing when the entry point declares no documents root", async () => {
      const { ledgerRepo, rename } = fixture();
      const result = await rename({
        from: "Assets:Bank:Checking",
        to: "Assets:Bank:Main",
      });
      expect(result.documents).toEqual([]);
      expect(ledgerRepo.listDirContent).not.toHaveBeenCalled();
    });

    // w31-routine/429: stock discovery reads a folder's name NFKC-normalized,
    // so a folder stored decomposed (as macOS often writes `Café`) or
    // full-width holds the account's documents too, and moves with it.
    describe("stored in another Unicode form", () => {
      const CAFE = "Expenses:Café".normalize("NFC");
      const DECOMPOSED = "Café".normalize("NFD");
      const COMPOSED = "Café".normalize("NFC");
      const CAFE_MAIN = [
        'option "documents" "."',
        `2026-01-01 open ${CAFE} USD`,
        "2026-01-01 open Expenses:Cafe USD",
        "",
      ].join("\n");
      const files = { "main.bean": CAFE_MAIN };

      it.each([
        ["decomposed", DECOMPOSED],
        ["full-width", "Ｃafé".normalize("NFC")],
      ])(
        "moves a folder stored %s with the account, leaving a lookalike",
        async (_form, folder) => {
          const receipt = `Expenses/${folder}/2026-08-15.receipt.pdf`;
          const joint = `Expenses/${folder}/Beans/2026-08-16.beans.pdf`;
          const { ledgerRepo, rename } = fixture({
            files,
            repoFiles: [receipt, joint, "Expenses/Cafe/2026-08-17.plain.pdf"],
          });
          expect(folder).not.toBe(COMPOSED);
          const result = await rename({ from: CAFE, to: "Expenses:Bistro" });
          expect(result.documents).toEqual([
            { from: receipt, to: "Expenses/Bistro/2026-08-15.receipt.pdf" },
            { from: joint, to: "Expenses/Bistro/Beans/2026-08-16.beans.pdf" },
          ]);
          const { operations } =
            ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
          expect(
            operations.filter((op) => op.path !== "main.bean"),
          ).toMatchObject([
            {
              path: "Expenses/Bistro/2026-08-15.receipt.pdf",
              sha: `sha-${receipt}`,
            },
            {
              path: "Expenses/Bistro/Beans/2026-08-16.beans.pdf",
              sha: `sha-${joint}`,
            },
          ]);
        },
      );

      it("moves the account's folders stored composed and decomposed into one", async () => {
        const { rename } = fixture({
          files,
          repoFiles: [
            `Expenses/${COMPOSED}/2026-08-15.receipt.pdf`,
            `Expenses/${DECOMPOSED}/2026-08-16.receipt.pdf`,
          ],
        });
        const result = await rename({ from: CAFE, to: "Expenses:Bistro" });
        expect(result.documents.map((move) => move.to).sort()).toEqual([
          "Expenses/Bistro/2026-08-15.receipt.pdf",
          "Expenses/Bistro/2026-08-16.receipt.pdf",
        ]);
      });

      it("refuses two of the account's folders that hold the same name, committing nothing", async () => {
        const { ledgerRepo, rename } = fixture({
          files,
          repoFiles: [
            `Expenses/${COMPOSED}/2026-08-15.receipt.pdf`,
            `Expenses/${DECOMPOSED}/2026-08-15.receipt.pdf`,
          ],
        });
        const refused = rename({ from: CAFE, to: "Expenses:Bistro" });
        await expect(refused).rejects.toBeInstanceOf(BadUserInputError);
        await expect(refused).rejects.toMatchObject({
          metadata: { field: "from" },
          message: expect.stringContaining(
            "would both move to Expenses/Bistro/2026-08-15.receipt.pdf",
          ),
        });
        expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
      });

      it("refuses a rename onto an account whose folder, stored decomposed, already holds a file", async () => {
        const held = `Expenses/${DECOMPOSED}/2025-12-31.old.pdf`;
        const { ledgerRepo, rename } = fixture({
          files: {
            "main.bean": CAFE_MAIN.replace(CAFE, "Expenses:Bistro"),
          },
          repoFiles: ["Expenses/Bistro/2026-08-15.receipt.pdf", held],
        });
        const refused = rename({ from: "Expenses:Bistro", to: CAFE });
        await expect(refused).rejects.toBeInstanceOf(BadUserInputError);
        await expect(refused).rejects.toMatchObject({
          metadata: { field: "to" },
          message: expect.stringContaining(`${held} is already in`),
        });
        expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
      });
    });

    // w31-routine/586: renaming a parent to a descendant (`Assets:Bank` →
    // `Assets:Bank:Checking`) whose documents folder already holds files must
    // refuse rather than sweeping those files into `left` and relocating them
    // into `Checking/Checking/`.
    describe("ancestor and descendant folders (w31-routine/586)", () => {
      const BANK_MAIN = [
        'option "documents" "docs"',
        "2026-01-01 open Assets:Bank USD",
        "",
      ].join("\n");
      const CHECKING_MAIN = [
        'option "documents" "docs"',
        "2026-01-01 open Assets:Bank:Checking USD",
        "",
      ].join("\n");
      const BANK_STMT = "docs/Assets/Bank/2026-01-01.stmt.txt";
      const CHECKING_STMT = "docs/Assets/Bank/Checking/2026-01-02.stmt.txt";
      const SAVINGS_STMT = "docs/Assets/Bank/Savings/2026-01-03.stmt.txt";

      it.each([
        ["beside the parent's own file", [BANK_STMT, CHECKING_STMT]],
        ["as the only file under the parent", [CHECKING_STMT]],
      ])(
        "refuses parent to child when the child folder already holds a file %s",
        async (_case, repoFiles) => {
          const { ledgerRepo, rename } = fixture({
            files: { "main.bean": BANK_MAIN },
            repoFiles,
          });
          for (const dryRun of [true, false]) {
            const refused = rename({
              from: "Assets:Bank",
              to: "Assets:Bank:Checking",
              dryRun,
            });
            await expect(refused).rejects.toBeInstanceOf(BadUserInputError);
            await expect(refused).rejects.toMatchObject({
              category: "BAD_USER_INPUT",
              metadata: { field: "to" },
              message: expect.stringContaining(
                `${CHECKING_STMT} is already in docs/Assets/Bank/Checking`,
              ),
            });
          }
          expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
        },
      );

      it("refuses parent to child when an NFKC-equivalent child folder already holds a file", async () => {
        const cafe = "Expenses:Café".normalize("NFC");
        const decomposed = "Café".normalize("NFD");
        const heldDecomposedChild = `docs/Expenses/Food/${decomposed}/2026-01-02.stmt.txt`;
        const childCase = fixture({
          files: {
            "main.bean":
              'option "documents" "docs"\n2026-01-01 open Expenses:Food USD\n',
          },
          repoFiles: [
            "docs/Expenses/Food/2026-01-01.stmt.txt",
            heldDecomposedChild,
          ],
        });
        const refusedChild = childCase.rename({
          from: "Expenses:Food",
          to: `Expenses:Food:${"Café".normalize("NFC")}`,
        });
        await expect(refusedChild).rejects.toBeInstanceOf(BadUserInputError);
        await expect(refusedChild).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "to" },
          message: expect.stringContaining(
            `${heldDecomposedChild} is already in docs/Expenses/Food/${decomposed}`,
          ),
        });
        expect(
          childCase.ledgerRepo.changeGeneratedFiles,
        ).not.toHaveBeenCalled();

        const heldDecomposedParent = `docs/Expenses/${decomposed}/Bar/2026-01-02.stmt.txt`;
        const parentCase = fixture({
          files: {
            "main.bean": `option "documents" "docs"\n2026-01-01 open ${cafe} USD\n`,
          },
          repoFiles: [
            `docs/Expenses/${"Café".normalize("NFC")}/2026-01-01.stmt.txt`,
            heldDecomposedParent,
          ],
        });
        const refusedParent = parentCase.rename({
          from: cafe,
          to: `${cafe}:Bar`,
        });
        await expect(refusedParent).rejects.toBeInstanceOf(BadUserInputError);
        await expect(refusedParent).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "to" },
          message: expect.stringContaining(
            `${heldDecomposedParent} is already in docs/Expenses/${decomposed}/Bar`,
          ),
        });
        expect(
          parentCase.ledgerRepo.changeGeneratedFiles,
        ).not.toHaveBeenCalled();

        // Both NFC and NFD child folders holding the same filename still refuse
        // on `to` (target occupied) rather than reporting a bogus `Bar/Bar/`
        // duplicate-source collision on `from`.
        const dupChildCase = fixture({
          files: {
            "main.bean": `option "documents" "docs"\n2026-01-01 open ${cafe} USD\n`,
          },
          repoFiles: [
            `docs/Expenses/${"Café".normalize("NFC")}/Bar/2026-01-02.stmt.txt`,
            heldDecomposedParent,
          ],
        });
        const refusedDupChild = dupChildCase.rename({
          from: cafe,
          to: `${cafe}:Bar`,
        });
        await expect(refusedDupChild).rejects.toBeInstanceOf(BadUserInputError);
        await expect(refusedDupChild).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "to" },
        });
        expect(
          dupChildCase.ledgerRepo.changeGeneratedFiles,
        ).not.toHaveBeenCalled();
      });

      it("still allows normalizing a decomposed account name to its composed form when the composed folder is empty", async () => {
        const nfd = `Expenses:${"Café".normalize("NFD")}`;
        const nfc = `Expenses:${"Café".normalize("NFC")}`;
        const fromPath = `docs/Expenses/${"Café".normalize("NFD")}/2026-01-01.stmt.txt`;
        const toPath = `docs/Expenses/${"Café".normalize("NFC")}/2026-01-01.stmt.txt`;
        const { rename } = fixture({
          files: {
            "main.bean": `option "documents" "docs"\n2026-01-01 open ${nfd} USD\n`,
          },
          repoFiles: [fromPath],
        });
        const result = await rename({ from: nfd, to: nfc });
        expect(result.documents).toEqual([{ from: fromPath, to: toPath }]);
      });

      it("moves parent documents into a new child folder when the child folder does not exist", async () => {
        const { ledgerRepo, rename } = fixture({
          files: { "main.bean": BANK_MAIN },
          repoFiles: [BANK_STMT, SAVINGS_STMT],
        });
        const expected = [
          {
            from: BANK_STMT,
            to: "docs/Assets/Bank/Checking/2026-01-01.stmt.txt",
          },
          {
            from: SAVINGS_STMT,
            to: "docs/Assets/Bank/Checking/Savings/2026-01-03.stmt.txt",
          },
        ];
        const preview = await rename({
          from: "Assets:Bank",
          to: "Assets:Bank:Checking",
          dryRun: true,
        });
        expect(preview.documents).toEqual(expected);
        expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();

        const result = await rename({
          from: "Assets:Bank",
          to: "Assets:Bank:Checking",
        });
        expect(result.documents).toEqual(expected);
        expect(ledgerRepo.changeGeneratedFiles).toHaveBeenCalledTimes(1);
      });

      it("moves child documents up into the parent folder when the parent holds no other files", async () => {
        const { ledgerRepo, rename } = fixture({
          files: { "main.bean": CHECKING_MAIN },
          repoFiles: [CHECKING_STMT],
        });
        const expected = [
          {
            from: CHECKING_STMT,
            to: "docs/Assets/Bank/2026-01-02.stmt.txt",
          },
        ];
        const preview = await rename({
          from: "Assets:Bank:Checking",
          to: "Assets:Bank",
          dryRun: true,
        });
        expect(preview.documents).toEqual(expected);
        expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();

        const result = await rename({
          from: "Assets:Bank:Checking",
          to: "Assets:Bank",
        });
        expect(result.documents).toEqual(expected);
        expect(ledgerRepo.changeGeneratedFiles).toHaveBeenCalledTimes(1);
      });

      it.each([
        ["directly in the parent folder", BANK_STMT],
        ["in a sibling subfolder", SAVINGS_STMT],
        [
          "at a child path another moved file would land on",
          "docs/Assets/Bank/Checking/Checking/2026-01-02.stmt.txt",
        ],
      ])(
        "refuses child to parent when the parent folder already holds a file %s",
        async (_case, extra) => {
          const { ledgerRepo, rename } = fixture({
            files: { "main.bean": CHECKING_MAIN },
            repoFiles: [CHECKING_STMT, extra],
          });
          const refused = rename({
            from: "Assets:Bank:Checking",
            to: "Assets:Bank",
          });
          await expect(refused).rejects.toBeInstanceOf(BadUserInputError);
          await expect(refused).rejects.toMatchObject({
            category: "BAD_USER_INPUT",
            metadata: { field: "to" },
            message: expect.stringContaining("is already in docs/Assets/Bank"),
          });
          expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
        },
      );
    });
  });

  // w31-routine/214: Beancount books net income, conversions and a time filter's
  // earlier earnings and opening balances to `<name_equity>:<leaf>`, the leaf
  // an option names.
  describe("options that name the account by its equity leaf", () => {
    const OPTIONS_MAIN = [
      'option "operating_currency" "USD"',
      'option "title" "NetIncome books"',
      'option "account_current_earnings" "NetIncome"  ; where income goes',
      'option "account_previous_earnings" "NetIncome:Prior"',
      'include "equity.bean"',
      "2026-01-01 open Assets:Bank USD",
      "",
    ].join("\n");
    const EQUITY = [
      "2026-01-01 open Equity:NetIncome",
      '  note: "Equity:NetIncome keeps its name in metadata"',
      "",
    ].join("\n");
    const files = (main = OPTIONS_MAIN) => ({
      "main.bean": main,
      "equity.bean": EQUITY,
    });

    it("rewrites each option naming the account or one under it, in the preview and the commit", async () => {
      const { ledgerRepo, rename } = fixture({ files: files() });
      const preview = await rename({
        from: "Equity:NetIncome",
        to: "Equity:Results",
        dryRun: true,
      });
      expect(preview.files).toEqual([
        {
          path: "main.bean",
          changes: [
            {
              line: 3,
              before:
                'option "account_current_earnings" "NetIncome"  ; where income goes',
              after:
                'option "account_current_earnings" "Results"  ; where income goes',
            },
            {
              line: 4,
              before: 'option "account_previous_earnings" "NetIncome:Prior"',
              after: 'option "account_previous_earnings" "Results:Prior"',
            },
          ],
        },
        {
          path: "equity.bean",
          changes: [
            {
              line: 1,
              before: "2026-01-01 open Equity:NetIncome",
              after: "2026-01-01 open Equity:Results",
            },
          ],
        },
      ]);
      expect(preview.message).toBe(
        "Would rename Equity:NetIncome to Equity:Results: 3 lines in 2 files",
      );
      // The gate checks the ledger the commit leaves, options included.
      expect(ledgerRepo.checkProjectedFiles).toHaveBeenCalledWith(
        expect.objectContaining({
          overlays: expect.arrayContaining([
            expect.objectContaining({
              path: "main.bean",
              content: expect.stringContaining(
                'option "account_current_earnings" "Results"',
              ),
            }),
          ]),
        }),
      );
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();

      await rename({ from: "Equity:NetIncome", to: "Equity:Results" });
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      const main = operations.find((op) => op.path === "main.bean")!.content!;
      expect(main).toBe(
        OPTIONS_MAIN.replace('"NetIncome"  ;', '"Results"  ;').replace(
          '"NetIncome:Prior"',
          '"Results:Prior"',
        ),
      );
      expect(operations.find((op) => op.path === "equity.bean")!.content).toBe(
        EQUITY.replace("open Equity:NetIncome", "open Equity:Results"),
      );
    });

    it("reads the leaf under the equity root the entry point names", async () => {
      const main = [
        'option "name_equity" "Capital"',
        'option "account_current_earnings" "NetIncome"',
        "",
      ].join("\n");
      const { ledgerRepo, rename } = fixture({
        files: {
          "main.bean": main,
          "equity.bean": "2026-01-01 open Capital:NetIncome\n",
        },
      });
      await rename({ from: "Capital:NetIncome", to: "Capital:Results" });
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      expect(operations.find((op) => op.path === "main.bean")!.content).toBe(
        main.replace('"NetIncome"', '"Results"'),
      );
    });

    it("leaves the options alone when they name another account", async () => {
      const { ledgerRepo, rename } = fixture({
        files: {
          ...files(),
          "other.bean": "2026-01-01 open Equity:NetIncomes\n",
        },
      });
      const result = await rename({
        from: "Equity:NetIncomes",
        to: "Equity:Other",
      });
      expect(result.files.map((file) => file.path)).toEqual(["other.bean"]);
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      expect(operations.map((op) => op.path)).toEqual(["other.bean"]);
    });

    it("refuses a new name an option cannot hold, committing nothing", async () => {
      const { ledgerRepo, rename } = fixture({ files: files() });
      await expect(
        rename({ from: "Equity:NetIncome", to: "Equity:Results:日本" }),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: expect.stringContaining(
          'main.bean line 3 names the account in option "account_current_earnings" "NetIncome"',
        ),
      });
      expect(ledgerRepo.changeGeneratedFiles).not.toHaveBeenCalled();
    });

    it("renames to that name when no option names the account", async () => {
      const { ledgerRepo, rename } = fixture({
        files: files('option "operating_currency" "USD"\n'),
      });
      await rename({ from: "Equity:NetIncome", to: "Equity:Results:日本" });
      expect(ledgerRepo.changeGeneratedFiles).toHaveBeenCalledTimes(1);
    });

    // w31-routine/573: syntax-recovered `option "documents"`, `option "name_equity"`,
    // and `option "account_current_*"` directives take effect in stock Beancount
    // and `ledger`, so `renameAccount` must honor and rewrite them too.
    it("honors syntax-recovered documents, name_equity, and equity leaf options (w31-routine/573)", async () => {
      const main = [
        '// option "documents" "docs"',
        '// option "name_equity" "Kapital"',
        '// option "account_current_earnings" "Earnings:QA" ; keep',
        "2026-01-01 open Kapital:Earnings:QA USD",
        "",
      ].join("\n");
      const stmt = "docs/Kapital/Earnings/QA/2026-01-15.stmt.txt";
      const movedStmt = "docs/Kapital/Earnings/New/2026-01-15.stmt.txt";
      const { ledgerRepo, rename } = fixture({
        files: { "main.bean": main },
        repoFiles: [stmt],
      });
      const result = await rename({
        from: "Kapital:Earnings:QA",
        to: "Kapital:Earnings:New",
      });
      expect(result.documents).toEqual([{ from: stmt, to: movedStmt }]);
      const { operations } = ledgerRepo.changeGeneratedFiles.mock.calls[0][0];
      expect(operations.find((op) => op.path === "main.bean")!.content).toBe(
        [
          '// option "documents" "docs"',
          '// option "name_equity" "Kapital"',
          '// option "account_current_earnings" "Earnings:New" ; keep',
          "2026-01-01 open Kapital:Earnings:New USD",
          "",
        ].join("\n"),
      );
      expect(operations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            operation: "move",
            from_path: stmt,
            path: movedStmt,
          }),
        ]),
      );
    });
  });
});
