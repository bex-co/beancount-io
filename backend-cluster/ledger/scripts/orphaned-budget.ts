/**
 * An entry edit or delete that drops the only `open` a budget relies on
 * (w31-routine/170), on the live engine, through the real journal service over an
 * in-memory repository that commits. bean-check never reads a `custom
 * "budget"` account, so the engine reports nothing when its account loses its
 * `open`: the write committed as clean and left a budget no report matches.
 *
 * `accounts.bean` opens the groceries and coffee accounts; `budgets.bean`
 * budgets groceries on line 2. Deleting the groceries `open`, or editing it
 * to open another account, previews the budget as a new error at
 * `budgets.bean:2` and is refused on commit. Re-dating the `open` keeps it
 * and commits, and deleting the `open` with its budget in one call commits.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { NewLedgerErrorsError } from "@/shared/errors";
import { committingRepo } from "./entry-move";

const GROCERIES = "2026-01-01 open Expenses:Food:Groceries USD";
const BUDGET =
  '2026-09-01 custom "budget" Expenses:Food:Groceries "monthly" 500.00 USD';
const ORPHANED =
  "budget account Expenses:Food:Groceries is not opened in this ledger, nor is any account under it; nearest: Expenses:Food:Coffee";

function fail(message: string): never {
  throw new Error(`orphaned budget: ${message}`);
}

type Row = {
  directive_type: string;
  type?: string;
  account?: string;
  values?: unknown[];
  entry_hash: string;
  source?: { sha256sum: string } | null;
};

export async function verifyOrphanedBudget(): Promise<void> {
  const files: Record<string, string> = {
    "main.bean": [
      'option "operating_currency" "USD"',
      'include "accounts.bean"',
      'include "budgets.bean"',
      "",
    ].join("\n"),
    "accounts.bean": [
      GROCERIES,
      "2026-01-01 open Expenses:Food:Coffee USD",
      "",
    ].join("\n"),
    "budgets.bean": ["* Budgets", BUDGET, ""].join("\n"),
  };
  const { factory, commits } = committingRepo(files);
  const commitCount = () => commits.length;
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/orphaned-budget", userId: "usr_1" };

  const engineErrors = async () =>
    (await parseLedgerFiles({ ...files }, "main.bean")).errors.map(
      (error) => error.message,
    );
  if ((await engineErrors()).length !== 0)
    fail(`the fixture has errors: ${JSON.stringify(await engineErrors())}`);
  /** An entry's hash and checksum, from one journal page with source. */
  const row = async (matches: (item: Row) => boolean, name: string) => {
    const { data } = await journal.getJournal({
      ...params,
      userId: undefined,
      query: { includeSource: true },
    });
    const found = (data as unknown as Row[]).find(matches);
    if (!found?.source) fail(`no source for ${name}`);
    return { entryHash: found.entry_hash, sha256sum: found.source.sha256sum };
  };
  const groceriesOpen = () =>
    row(
      (item) =>
        item.directive_type === "Open" &&
        item.account === "Expenses:Food:Groceries",
      "the groceries open",
    );
  const open = await groceriesOpen();
  const refusal = (attempt: Promise<unknown>, message = ORPHANED) =>
    attempt.then(
      () => fail("the write committed"),
      (error: unknown) => {
        if (
          !(error instanceof NewLedgerErrorsError) ||
          !error.message.includes(`${message} (budgets.bean:2)`)
        )
          throw error;
      },
    );

  // backend-v2 sends every preview with allowInvalid (w23-routine/m7/t008).
  const preview = await journal.deleteSourceSlice({
    ...params,
    ...open,
    dryRun: true,
    allowInvalid: true,
  });
  const { errorsBefore, errorsAfter, newErrors } = preview.validation;
  if (
    errorsBefore !== 0 ||
    errorsAfter !== 1 ||
    JSON.stringify(newErrors) !==
      JSON.stringify([
        { message: ORPHANED, source: { filename: "budgets.bean", lineno: 2 } },
      ])
  )
    fail(`the delete preview reads ${JSON.stringify(preview.validation)}`);
  // The engine itself is blind to it: without the check this was clean.
  files["accounts.bean"] = files["accounts.bean"].replace(`${GROCERIES}\n`, "");
  if ((await engineErrors()).length !== 0)
    fail("the engine reports the orphaned budget itself");
  files["accounts.bean"] = `${GROCERIES}\n${files["accounts.bean"]}`;

  await refusal(journal.deleteSourceSlice({ ...params, ...open }));
  await refusal(
    journal.deleteMultiSourceSlices({ ...params, entries: [open] }),
  );
  // The account it opens instead is the nearest one now.
  await refusal(
    journal.updateSourceSlice({
      ...params,
      ...open,
      newContent: GROCERIES.replace("Groceries", "Grocery"),
    }),
    `${ORPHANED}, Expenses:Food:Grocery`,
  );
  if (commitCount() !== 0) fail("a refused write committed");

  // An edit that keeps the account opened commits.
  const redated = GROCERIES.replace("2026-01-01", "2025-12-01");
  const kept = await journal.updateSourceSlice({
    ...params,
    ...open,
    newContent: redated,
  });
  if (commitCount() !== 1 || kept.validation.newErrors.length !== 0)
    fail(`the re-dated open did not commit: ${JSON.stringify(kept.validation)}`);

  // Dropping the budget with its `open` leaves nothing orphaned.
  const both = await journal.deleteMultiSourceSlices({
    ...params,
    entries: [
      await groceriesOpen(),
      await row(
        (item) => item.directive_type === "Custom" && item.type === "budget",
        "the budget",
      ),
    ],
  });
  if (commitCount() !== 2 || both.validation.newErrors.length !== 0)
    fail(`the open and its budget did not delete: ${JSON.stringify(both)}`);
  if (files["budgets.bean"].includes("budget") || files["accounts.bean"].includes("Groceries"))
    fail("the open or its budget is still there");

  console.log(
    "✓ an entry edit or delete that drops the only open a budget relies on names the budget at its line and is refused (w31-routine/170)",
  );
}
