import { NotFoundError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import {
  runWriteWithValidation,
  summarizeWrite,
  withPostWriteValidation,
} from "../write-validation";

const IDENTITY: Identity = {
  userId: "usr_alice",
  method: "oauth",
  scopes: new Set(["ledger.read", "ledger.write"]),
};

/**
 * w23-routine/031. The check is fail-open so a committed write never reads as
 * failed, but a check that could not run was reported as a clean ledger:
 * deleting main.bean said "No new bean-check errors".
 */
describe("withPostWriteValidation", () => {
  const run = (getErrors: jest.Mock) =>
    withPostWriteValidation(
      { ledgerData: { getErrors } as never },
      IDENTITY,
      "alice/main",
      async () => "written",
    );

  it("reports a check that could not run after the write as unchecked", async () => {
    const getErrors = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(
        new NotFoundError("Ledger resource", "alice/main"),
      );
    const { written, validation } = await run(getErrors);
    expect(written).toBe("written");
    // An unverified ledger is never reported as valid (w23-routine/219).
    expect(validation).toMatchObject({
      checked: false,
      valid: false,
      checkError: expect.stringContaining("not found"),
    });
    expect(
      summarizeWrite("Committed 1 change(s) to main.bean", validation),
    ).toBe(
      `Committed 1 change(s) to main.bean. bean-check could not run, so the ledger is unverified: ${validation.checkError}`,
    );
  });

  it("reports a check that could not run before the write as unchecked", async () => {
    const getErrors = jest
      .fn()
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce([{ message: "old error" }]);
    const { validation } = await run(getErrors);
    // An internal failure is not echoed to the caller.
    expect(validation).toMatchObject({
      checked: false,
      checkError: "the ledger check failed",
    });
  });

  // w23-routine/034: an edit that only shifts lines reported the moved error as new.
  it("does not report an existing error that the write only moved", async () => {
    const moved = (line: number) => ({
      message: "Document file not found: a.pdf",
      source: { filename: "main.bean", lineno: line },
    });
    const getErrors = jest
      .fn()
      .mockResolvedValueOnce([moved(93)])
      .mockResolvedValueOnce([moved(97)]);
    const { validation } = await run(getErrors);
    expect(validation).toEqual({
      errorsBefore: 1,
      errorsAfter: 1,
      newErrors: [],
      valid: true,
    });
  });

  it("leaves a check that ran unmarked", async () => {
    const getErrors = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ message: "new error" }]);
    const { validation } = await run(getErrors);
    expect(validation).toEqual({
      errorsBefore: 0,
      errorsAfter: 1,
      newErrors: [{ message: "new error" }],
      valid: false,
    });
  });

  it("forwards renamed files and renamed accounts to bean-check diffing (w31-routine/620)", async () => {
    const getErrors = jest
      .fn()
      .mockResolvedValueOnce([
        {
          message:
            "Balance failed for Assets:QA:ErrNew: expected 999 USD, got 0 USD",
          source: { filename: "err2.bean", lineno: 2 },
        },
      ])
      .mockResolvedValueOnce([
        {
          message:
            "Balance failed for Assets:QA:ErrOld: expected 999 USD, got 0 USD",
          source: { filename: "err1.bean", lineno: 2 },
        },
      ]);
    const { validation } = await withPostWriteValidation(
      { ledgerData: { getErrors } as never },
      IDENTITY,
      "alice/main",
      async () => "written",
      new Map([["err2.bean", "err1.bean"]]),
      { from: "Assets:QA:ErrNew", to: "Assets:QA:ErrOld" },
    );
    expect(validation).toEqual({
      errorsBefore: 1,
      errorsAfter: 1,
      newErrors: [],
      valid: true,
    });
  });
});

/**
 * w31-routine/171. The errors read after a commit never sees a budget whose account
 * the write leaves unopened, so a revert committed as clean. The commit checks
 * the budgets over the files it writes, before it writes them.
 */
describe("runWriteWithValidation commits", () => {
  const BUDGET =
    '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 1 USD\n';
  const services = (getAccounts: jest.Mock, log: string[]) => ({
    ledgerData: { getErrors: jest.fn().mockResolvedValue([]) },
    ledgerRepo: {
      checkProjectedFiles: jest.fn(),
      getFilesContent: jest.fn(async ({ paths }: { paths: string[] }) => {
        log.push("read files");
        return paths.map((path) => ({ path, sha: "s", content: "; none\n" }));
      }),
      projectedSourceFiles: jest.fn(),
    },
    ledgerAccount: { getAccounts },
  });
  const commit = (getAccounts: jest.Mock, log: string[]) =>
    runWriteWithValidation({
      services: services(getAccounts, log),
      identity: IDENTITY,
      ledgerId: "alice/main",
      previewing: false,
      run: async (onProjectedFiles) => {
        await onProjectedFiles([{ path: "budgets.bean", content: BUDGET }]);
        log.push("commit");
        return "written";
      },
    });

  it("reads the budgets before it commits and names the one it strands", async () => {
    const log: string[] = [];
    const getAccounts = jest.fn(async () => {
      log.push("read accounts");
      return ["Expenses:Food:Coffee"];
    });
    const { written, validation } = await commit(getAccounts, log);
    expect(written).toBe("written");
    expect(log).toEqual(["read files", "read accounts", "commit"]);
    expect(validation).toEqual({
      errorsBefore: 0,
      errorsAfter: 1,
      newErrors: [
        {
          message:
            "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee",
          source: "budgets.bean:1",
        },
      ],
      valid: false,
    });
  });

  it("commits when the budgets cannot be read, and reports the ledger unverified", async () => {
    const log: string[] = [];
    const getAccounts = jest
      .fn()
      .mockRejectedValue(new Error("socket hang up"));
    const { written, validation } = await commit(getAccounts, log);
    expect(written).toBe("written");
    expect(log).toContain("commit");
    expect(validation).toMatchObject({
      checked: false,
      valid: false,
      checkError: "the ledger check failed",
    });
  });

  it.each([true, false])(
    "forwards onProjectedFiles renames and account hints on previewing=%s (w31-routine/620)",
    async (previewing) => {
      const beforeError = {
        message:
          "Balance failed for Assets:QA:ErrNew: expected 999 USD, got 0 USD",
        source: { filename: "err2.bean", lineno: 2 },
      };
      const afterError = {
        message:
          "Balance failed for Assets:QA:ErrOld: expected 999 USD, got 0 USD",
        source: { filename: "err1.bean", lineno: 2 },
      };
      const getErrors = jest
        .fn()
        .mockResolvedValueOnce([beforeError])
        .mockResolvedValueOnce([afterError]);
      const checkProjectedFiles = jest.fn().mockResolvedValue([afterError]);
      const { validation } = await runWriteWithValidation({
        services: {
          ledgerData: { getErrors },
          ledgerRepo: { checkProjectedFiles },
        },
        identity: IDENTITY,
        ledgerId: "alice/main",
        previewing,
        run: async (onProjectedFiles) => {
          await onProjectedFiles(
            [
              { path: "err2.bean", content: null },
              {
                path: "err1.bean",
                content: "2026-01-05 balance Assets:QA:ErrOld 999 USD\n",
              },
            ],
            {
              renames: new Map([["err2.bean", "err1.bean"]]),
              account: { from: "Assets:QA:ErrNew", to: "Assets:QA:ErrOld" },
            },
          );
          return "done";
        },
      });
      expect(validation).toEqual({
        errorsBefore: 1,
        errorsAfter: 1,
        newErrors: [],
        valid: true,
      });
    },
  );
});
