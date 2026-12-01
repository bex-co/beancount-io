import { NewLedgerErrorsError } from "@/shared/errors";
import { parseLedgerId } from "@/shared/str";
import type { Identity } from "@/server/api/identity";
import type { ILedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import type { ILedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import {
  fileBudgetAccounts,
  unopenedBudgetAccount,
} from "./budget-account-check";
import {
  atCurrentLines,
  atLinesBeforeEdits,
  checkFailureMessage,
  hasParseError,
  toBeanCheckErrors,
  toWriteValidation,
  type AccountRenaming,
  type BeanCheckError,
  type DroppedLines,
  type FileRenames,
  type LineEdits,
  type WriteValidation,
} from "./bean-check-errors";

/**
 * The file-write twin of the entry gate (w23/m15): a file commit that would
 * add bean-check errors the ledger did not have is refused with
 * VALIDATION_FAILED naming each, unless the caller says `allow_invalid`
 * (`allowInvalid` on REST). Errors the ledger already had never block, so a
 * write that fixes or merely keeps them passes. The verdict is always
 * computed — the override suppresses only the refusal — and is returned so
 * the commit can report it.
 */
function assertFileWriteValid(
  { newErrors }: WriteValidation,
  allowInvalid: boolean,
): void {
  if (allowInvalid || newErrors.length === 0) return;
  const detail = newErrors
    .map((error) =>
      error.source ? `${error.message} (${error.source})` : error.message,
    )
    .join("; ");
  throw new NewLedgerErrorsError("files", newErrors.length, detail, {
    hasParseError: hasParseError(newErrors),
  });
}

/** A file as a write would leave it; `null` content projects a deletion. */
export type FileOverlay = { path: string; content: string | null };

/**
 * The files a set of ledger-service operations would leave: base64 contents
 * decoded to text, a delete as `null`.
 */
export function overlaysOf(
  operations: readonly {
    operation: string;
    path: string;
    content?: string | null;
  }[],
): FileOverlay[] {
  return operations.map((operation) => ({
    path: operation.path,
    content:
      operation.operation === "delete"
        ? null
        : Buffer.from(operation.content ?? "", "base64").toString("utf-8"),
  }));
}

/** What the gate needs of the ledger services, REST and MCP alike. */
export interface FileWriteGateServices {
  ledgerRepo: Pick<ILedgerRepoService, "checkProjectedFiles"> &
    Partial<
      Pick<ILedgerRepoService, "getFilesContent" | "projectedSourceFiles">
    >;
  ledgerData?: {
    getErrors?: (params: {
      ledgerId: string;
      identity: Identity;
    }) => Promise<Parameters<typeof toBeanCheckErrors>[0]>;
  };
  /**
   * The ledger's accounts, for {@link unopenedBudgets}. A composition without
   * them, or without `getFilesContent`, does not check budgets.
   */
  ledgerAccount?: Pick<ILedgerAccountService, "getAccounts">;
}

/** A file's budgets and opens, as {@link fileBudgetAccounts} reads them. */
type ReadFile = { path: string } & ReturnType<typeof fileBudgetAccounts>;

/**
 * The files the ledger loads after the write, other than those it writes, as
 * they stand; `undefined` when the composition cannot list them.
 */
async function unwrittenLoadedFiles(
  { ledgerRepo }: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
): Promise<ReadFile[] | undefined> {
  if (!ledgerRepo.projectedSourceFiles || !ledgerRepo.getFilesContent)
    return undefined;
  const writing = new Set(overlays.map(({ path }) => path));
  const paths = (
    await ledgerRepo.projectedSourceFiles({ ledgerId, identity, overlays })
  ).filter((path) => !writing.has(path));
  if (paths.length === 0) return [];
  const files = await ledgerRepo.getFilesContent({ ledgerId, identity, paths });
  return files.map(({ path, content }) => ({
    path,
    ...fileBudgetAccounts(content),
  }));
}

/**
 * The budgets a file write leaves on an account the ledger does not open, as
 * new errors at their line (w31/168, w31/169). bean-check never reads a
 * `custom "budget"` account, so a budget on a misspelt one committed with "No
 * new bean-check errors" and matched no report; the entry writes already
 * refused it (w23/071, w31/094, w31/096). Two budgets count:
 *
 * - one the write adds: on an account the written files did not budget
 *   before, so a write that keeps or moves a budget the ledger already had
 *   passes, as an error it already had does;
 * - one anywhere in the ledger whose account the write unopens: a write or
 *   delete that drops the only `open` of its account, or of every account
 *   under it, orphans a budget that matched before.
 *
 * An account counts as opened when the ledger has it, has one under it, or an
 * `open` in the written files opens it, unless the write drops the `open` its
 * files held and no other file the ledger loads opens it. The rest of the
 * ledger is read only when the write drops an `open`.
 *
 * It reads the ledger as it stands, so a write that commits first and reads
 * its verdict back (the revert) runs it before the commit (w31/171).
 */
export async function unopenedBudgets(
  services: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
): Promise<BeanCheckError[]> {
  const { ledgerRepo, ledgerAccount } = services;
  if (!ledgerAccount || !ledgerRepo.getFilesContent) return [];
  const written: ReadFile[] = overlays.flatMap(({ path, content }) =>
    content === null ? [] : [{ path, ...fileBudgetAccounts(content) }],
  );
  // The written files as they stand; a file the write creates is not there.
  const current = (
    await ledgerRepo.getFilesContent({
      ledgerId,
      identity,
      paths: overlays.map(({ path }) => path),
    })
  ).map(({ content }) => fileBudgetAccounts(content));
  const budgeted = new Set(
    current.flatMap(({ budgets }) => budgets.map(({ account }) => account)),
  );
  const reopened = new Set(written.flatMap(({ opened }) => opened));
  const dropped = new Set(
    current
      .flatMap(({ opened }) => opened)
      .filter((account) => !reopened.has(account)),
  );
  const rest =
    dropped.size === 0
      ? []
      : await unwrittenLoadedFiles(services, identity, ledgerId, overlays);
  // An account another loaded file still opens stays opened; without the
  // loaded files, no dropped `open` is known to be the last.
  const gone = new Set(
    rest === undefined
      ? []
      : [...dropped].filter(
          (account) => !rest.some(({ opened }) => opened.includes(account)),
        ),
  );
  const budgets = [
    ...written.flatMap(({ path, budgets: held }) =>
      held.map((budget) => ({
        path,
        ...budget,
        added: !budgeted.has(budget.account),
      })),
    ),
    ...(gone.size === 0 ? [] : (rest ?? [])).flatMap(
      ({ path, budgets: held }) =>
        held.map((budget) => ({ path, ...budget, added: false })),
    ),
  ];
  if (gone.size === 0 && !budgets.some(({ added }) => added)) return [];
  const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
  const before = await ledgerAccount.getAccounts(
    ledgerOwner,
    ledgerName,
    undefined,
    identity,
  );
  const opened = [
    ...before.filter((account) => !gone.has(account)),
    ...reopened,
  ];
  return budgets.flatMap(({ path, line, account, added }) => {
    const message = unopenedBudgetAccount(account, opened);
    // A budget that matched nothing before is an error the ledger had.
    return message === undefined ||
      (!added && unopenedBudgetAccount(account, before) !== undefined)
      ? []
      : [{ message, source: `${path}:${line}` }];
  });
}

/**
 * Run the gate over a file write: bean-check over the projected contents
 * (`null` projects a deletion) against the ledger's current errors. A baseline
 * that cannot be read cannot tell an error the write adds from one the ledger
 * already had, so the verdict says it was not checked and why, as the
 * post-write verdict does (w23/031), and nothing is refused on it (w23/233).
 * A budget the write adds for an account the ledger does not open counts as a
 * new error too ({@link unopenedBudgets}).
 *
 * Given the account the write renames (`account`), an error the ledger had
 * that names it matches its copy under the new name, in the preview and the
 * commit alike (w31/114).
 *
 * Given the lines the write drops (`droppedLines`) or replaces (`edits`, for
 * the files it edits rather than writes whole), a refusal or a `dryRun` names
 * each new error at its line in the file as it stands, since neither commits
 * (w31/102, w31/118). A commit's verdict keeps the line after the write, where
 * the error then lives, as its post-write read reports it.
 */
export async function gateFileWrite(
  services: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
  allowInvalid: boolean,
  {
    renames,
    account,
    droppedLines,
    edits,
    dryRun = false,
  }: {
    renames?: FileRenames;
    account?: AccountRenaming;
    droppedLines?: DroppedLines;
    edits?: LineEdits;
    dryRun?: boolean;
  } = {},
): Promise<WriteValidation> {
  const getErrors = services.ledgerData?.getErrors;
  const readBaseline = async (): Promise<
    { errors: BeanCheckError[] } | { failure: string }
  > => {
    // A composition without the check service has nothing to report.
    if (!getErrors) return { errors: [] };
    try {
      return {
        errors: toBeanCheckErrors(
          (await getErrors.call(services.ledgerData, {
            ledgerId,
            identity,
          })) ?? [],
        ),
      };
    } catch (error) {
      return { failure: checkFailureMessage(error) };
    }
  };
  // Independent reads: the baseline does not wait for the projection.
  const [before, projectedErrors, budgetErrors] = await Promise.all([
    readBaseline(),
    services.ledgerRepo.checkProjectedFiles({ ledgerId, identity, overlays }),
    unopenedBudgets(services, identity, ledgerId, overlays),
  ]);
  if ("failure" in before) {
    return {
      ...toWriteValidation([], []),
      valid: false,
      checked: false,
      checkError: before.failure,
    };
  }
  const checked = toWriteValidation(
    before.errors,
    toBeanCheckErrors(projectedErrors),
    renames,
    account,
  );
  // A budget on an unopened account is a new error like bean-check's own,
  // as the entry writes' previews report it (w23/221, w31/168).
  const projection: WriteValidation =
    budgetErrors.length === 0
      ? checked
      : {
          errorsBefore: checked.errorsBefore,
          errorsAfter: checked.errorsAfter + budgetErrors.length,
          newErrors: [...checked.newErrors, ...budgetErrors],
          valid: false,
        };
  let newErrors = projection.newErrors;
  if (droppedLines) newErrors = atCurrentLines(newErrors, droppedLines);
  if (edits) newErrors = atLinesBeforeEdits(newErrors, edits);
  const current = { ...projection, newErrors };
  assertFileWriteValid(current, allowInvalid);
  return dryRun ? current : projection;
}

const LEDGER_FILE = /\.(bean|beancount)$/u;

/**
 * The ledger files a write creates or rewrites that no loaded file includes
 * (w1/227). Their entries count nowhere and bean-check never reads them, so
 * the write's verdict says nothing about them. Neither refused nor
 * auto-included: the owner keeps API file creation as it is and leaves the
 * entry point to the caller (w21/588). Empty when the ledger service cannot
 * answer, as the append's own check is (w23/062).
 */
export async function unloadedLedgerFiles(
  services: {
    ledgerRepo: Partial<Pick<ILedgerRepoService, "projectedSourceFiles">>;
  },
  identity: Identity,
  ledgerId: string,
  overlays: { path: string; content: string | null }[],
): Promise<string[]> {
  const written = overlays
    .filter((overlay) => overlay.content !== null)
    .map((overlay) => overlay.path)
    .filter((path) => LEDGER_FILE.test(path));
  const { projectedSourceFiles } = services.ledgerRepo;
  if (written.length === 0 || !projectedSourceFiles) return [];
  try {
    const loaded = new Set(
      await projectedSourceFiles.call(services.ledgerRepo, {
        ledgerId,
        identity,
        overlays,
      }),
    );
    return written.filter((path) => !loaded.has(path));
  } catch {
    return [];
  }
}

/**
 * The sentences a write's summary adds for {@link unloadedLedgerFiles}: what
 * an orphan means, and the one-commit way to split a ledger (w1/m45).
 */
export function unloadedNotice(paths: readonly string[]): string {
  const one = paths.length === 1;
  return `${paths.join(", ")} ${one ? "is" : "are"} not included by any loaded file: ${one ? "its" : "their"} entries don't count and were not checked. Include ${one ? "it" : "them"} from a loaded file; to move existing entries into a new file, moveEntrySources with includeFrom does both in one commit.`;
}
