import { logger } from "@/shared/logger";
import type { Identity } from "@/server/api/identity";
import {
  gateFileWrite,
  unopenedBudgets,
  type FileOverlay,
  type FileWriteGateServices,
} from "./file-write-gate";
import {
  checkFailureMessage,
  toBeanCheckErrors,
  toWriteValidation,
  type AccountRenaming,
  type BeanCheckError,
  type FileRenames,
  type WriteValidation,
} from "./bean-check-errors";

const validationLogger = logger.child({ module: "write-validation" });

type ValidationServices = Pick<FileWriteGateServices, "ledgerData">;

// Re-exported so the tools keep one import for the whole validation vocabulary
// while the shaping and diffing live beside the ledger they describe (w2/m28).
export { toWriteValidation };

/**
 * The ledger's current bean-check errors through the same call the `errors`
 * resource uses, or why that call failed.
 */
async function tryReadBeanCheckErrors(
  services: Partial<ValidationServices>,
  identity: Identity,
  ledgerId: string,
): Promise<{ errors: BeanCheckError[] } | { failure: string }> {
  try {
    // A composition without the check service has nothing to report.
    const getErrors = services?.ledgerData?.getErrors;
    if (!getErrors) return { errors: [] };
    const errors = await getErrors.call(services.ledgerData, {
      ledgerId,
      identity,
    });
    return { errors: toBeanCheckErrors(errors ?? []) };
  } catch (error) {
    validationLogger.warn("Post-write bean-check read failed", {
      ledgerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { failure: checkFailureMessage(error) };
  }
}

/**
 * Read the ledger's current bean-check errors. Fail-open: a check failure
 * yields no errors, for callers that only want a baseline.
 */
export async function readBeanCheckErrors(
  services: Partial<ValidationServices>,
  identity: Identity,
  ledgerId: string,
): Promise<BeanCheckError[]> {
  const read = await tryReadBeanCheckErrors(services, identity, ledgerId);
  return "errors" in read ? read.errors : [];
}

type ValidationRenameHint = {
  renames?: FileRenames;
  account?: AccountRenaming;
};

async function runPostWriteValidation<T>(
  services: Partial<ValidationServices>,
  identity: Identity,
  ledgerId: string,
  write: () => Promise<T>,
  getHint: () => ValidationRenameHint,
): Promise<{ written: T; validation: WriteValidation }> {
  const before = await tryReadBeanCheckErrors(services, identity, ledgerId);
  const written = await write();
  const after = await tryReadBeanCheckErrors(services, identity, ledgerId);
  const { renames, account } = getHint();
  const validation = toWriteValidation(
    "errors" in before ? before.errors : [],
    "errors" in after ? after.errors : [],
    renames,
    account,
  );
  const failure =
    "failure" in after
      ? after.failure
      : "failure" in before
        ? before.failure
        : undefined;
  return {
    written,
    validation:
      failure === undefined
        ? validation
        : { ...validation, valid: false, checked: false, checkError: failure },
  };
}

/**
 * Run a write, then report bean-check's verdict around it: the same `errors`
 * check before and after, diffed by message+source. A failed check never fails
 * a write that already committed, but it is reported as `checked: false`
 * rather than as a clean ledger: deleting the entry point used to read "No
 * new bean-check errors" because the check after it could not load (w23-routine/031).
 */
export async function withPostWriteValidation<T>(
  services: Partial<ValidationServices>,
  identity: Identity,
  ledgerId: string,
  write: () => Promise<T>,
  /** Files the write moves: their errors are not new for having moved (w1/236). */
  renames?: FileRenames,
  /** Account the write renames: its errors follow the new name (w31-routine/114, w31-routine/620). */
  account?: AccountRenaming,
): Promise<{ written: T; validation: WriteValidation }> {
  return runPostWriteValidation(services, identity, ledgerId, write, () => ({
    renames,
    account,
  }));
}

/**
 * A preview's verdict when the write has no commit to read back: bean-check
 * over the files the write would leave behind, against the ledger's errors
 * now. Never refuses for new errors (a preview returns them), and a check that
 * cannot run reads `checked: false` rather than clean, as the commit's does.
 */
async function projectedWriteValidation(
  services: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
  renames?: FileRenames,
  account?: AccountRenaming,
): Promise<WriteValidation> {
  try {
    // `allowInvalid`: a preview returns the new errors, it never refuses.
    return await gateFileWrite(services, identity, ledgerId, overlays, true, {
      renames,
      account,
    });
  } catch (error) {
    validationLogger.warn("Projected bean-check failed", {
      ledgerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      ...toWriteValidation([], []),
      valid: false,
      checked: false,
      checkError: checkFailureMessage(error),
    };
  }
}

/**
 * The budgets a commit strands, read before it commits ({@link unopenedBudgets}),
 * or why they could not be read.
 */
async function tryUnopenedBudgets(
  services: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
  account?: AccountRenaming,
): Promise<{ errors: BeanCheckError[] } | { failure: string }> {
  try {
    return {
      errors: await unopenedBudgets(
        services,
        identity,
        ledgerId,
        overlays,
        account,
      ),
    };
  } catch (error) {
    validationLogger.warn("Budget check before the commit failed", {
      ledgerId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { failure: checkFailureMessage(error) };
  }
}

/**
 * A commit's verdict with the budgets it strands added as new errors, as its
 * preview's projection adds them. A verdict that could not be read stays
 * unverified, and so does one whose budgets could not be.
 */
function withStrandedBudgets(
  validation: WriteValidation,
  budgets: { errors: BeanCheckError[] } | { failure: string },
): WriteValidation {
  if (validation.checked === false) return validation;
  if ("failure" in budgets) {
    return {
      ...validation,
      valid: false,
      checked: false,
      checkError: budgets.failure,
    };
  }
  if (budgets.errors.length === 0) return validation;
  return {
    errorsBefore: validation.errorsBefore,
    errorsAfter: validation.errorsAfter + budgets.errors.length,
    newErrors: [...validation.newErrors, ...budgets.errors],
    valid: false,
  };
}

/**
 * Run a write that previews by projection and commits by reading the ledger
 * back: the rename and the revert (w1/236, w23-routine/m42). `run` hands the hook the
 * files the write would leave, and awaits it before it commits. A preview's
 * verdict is bean-check over those files; a commit's is the ledger's errors
 * before and after, with the files the write moves carried to their new path.
 *
 * The errors read never sees a `custom "budget"` whose account the write
 * leaves unopened (w31-routine/170), so given the services that read budgets, a
 * commit checks them over the same files before it writes them, and its
 * verdict names each budget the preview names (w31-routine/171).
 */
export async function runWriteWithValidation<T>(params: {
  services: FileWriteGateServices & Partial<ValidationServices>;
  identity: Identity;
  ledgerId: string;
  previewing: boolean;
  renames?: FileRenames;
  account?: AccountRenaming;
  run: (
    onProjectedFiles: (
      overlays: FileOverlay[],
      hint?: ValidationRenameHint,
    ) => Promise<void>,
  ) => Promise<T>;
}): Promise<{ written: T; validation: WriteValidation }> {
  const { services, identity, ledgerId, previewing, run } = params;
  let resolvedRenames = params.renames;
  let resolvedAccount = params.account;
  const recordHint = (hint?: ValidationRenameHint) => {
    if (hint?.renames !== undefined) resolvedRenames = hint.renames;
    if (hint?.account !== undefined) resolvedAccount = hint.account;
  };
  if (!previewing) {
    let budgets: { errors: BeanCheckError[] } | { failure: string } = {
      errors: [],
    };
    const { written, validation } = await runPostWriteValidation(
      services,
      identity,
      ledgerId,
      () =>
        run(async (overlays, hint) => {
          recordHint(hint);
          budgets = await tryUnopenedBudgets(
            services,
            identity,
            ledgerId,
            overlays,
            resolvedAccount,
          );
        }),
      () => ({ renames: resolvedRenames, account: resolvedAccount }),
    );
    return { written, validation: withStrandedBudgets(validation, budgets) };
  }
  let projected: FileOverlay[] = [];
  const written = await run(async (overlays, hint) => {
    projected = overlays;
    recordHint(hint);
  });
  return {
    written,
    validation: await projectedWriteValidation(
      services,
      identity,
      ledgerId,
      projected,
      resolvedRenames,
      resolvedAccount,
    ),
  };
}

/**
 * One-line verdict for the front of a write result: what was written and how
 * many new bean-check errors, if any, it introduced — plus the first new
 * error's message so the agent need not parse further to start fixing it.
 */
export function summarizeWrite(
  wrote: string,
  validation: WriteValidation,
): string {
  if (validation.checked === false)
    return `${wrote}. bean-check could not run, so the ledger is unverified: ${validation.checkError}`;
  const count = validation.newErrors.length;
  if (count === 0) return `${wrote}. No new bean-check errors.`;
  const first = validation.newErrors[0];
  const detail = first.source
    ? `${first.message} (${first.source})`
    : first.message;
  return `${wrote}. ${count} new bean-check error${count === 1 ? "" : "s"}: ${detail}`;
}
