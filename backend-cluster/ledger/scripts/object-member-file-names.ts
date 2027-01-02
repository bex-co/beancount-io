/**
 * Files named like a member of every JavaScript object, on the live engine
 * through the real services and the worker pool. A ledger may hold a file
 * called `constructor` or `__proto__`, and may include one it does not have.
 * Each reads, checks and reports as a file of any other name does, so the
 * answers are compared with an ordinary name's, not with the engine's words.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, match } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { fileMapRepoFactory } from "./single-file-repo";

const OPEN = "2026-01-01 open Assets:Cash USD\n";
/** One error: an assertion, met at zero, on an account no file opens. */
const BAD = "2026-01-02 balance Assets:Nope  0 USD\n";
const PARAMS = { ledgerId: "synthetic/names", userId: undefined };

const b64 = (text: string) => Buffer.from(text).toString("base64");

/** What each read and check answers about an included file of this name. */
async function answersFor(name: string) {
  const main = `include "${name}"\n${OPEN}`;
  const files = [
    { path: "main.bean", content: b64(main) },
    { path: name, content: b64(BAD) },
  ];
  const before = new LedgerDataService(
    fileMapRepoFactory({ "main.bean": OPEN }) as never,
    {} as never,
  );
  const withoutFile = fileMapRepoFactory({ "main.bean": main }) as never;
  const answers = {
    added: await before.checkProjectedErrors({ ...PARAMS, overlays: files }),
    checked: await before.checkLedgerFiles({ files }),
    missing: await new LedgerDataService(withoutFile, {} as never).getErrors(
      PARAMS,
    ),
    journal: await new LedgerJournalService(
      withoutFile,
      {} as never,
    ).getJournal({ ...PARAMS, query: {} }),
    trialBalance: await new LedgerFinanceService(
      withoutFile,
      {} as never,
    ).getTrialBalance(PARAMS),
  };
  return JSON.parse(
    JSON.stringify(answers).replaceAll(name, "<name>"),
  ) as typeof answers;
}

export async function verifyObjectMemberFileNames(): Promise<void> {
  const ordinary = await answersFor("extra.bean");
  const messages = (errors: { message: string }[]) =>
    errors.map(({ message }) => message).join("\n");
  match(messages(ordinary.added), /^Account Assets:Nope was never opened$/u);
  match(messages(ordinary.checked), /^Account Assets:Nope was never opened$/u);
  match(messages(ordinary.missing), /^.*<name>: file not found.*$/u);

  for (const name of ["__proto__", "constructor", "toString", "valueOf"]) {
    deepStrictEqual(
      await answersFor(name),
      ordinary,
      `a file named ${name} is read and checked as any other`,
    );
  }
  console.log(
    "✓ a file named like an object member is checked as any other, and a missing one is reported missing",
  );
}
