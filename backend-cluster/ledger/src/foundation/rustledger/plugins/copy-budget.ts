import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { getDirectiveSourceLocation } from "./provenance";
import { pluginError } from "./types";

/**
 * The most copies the plugins may generate for one ledger. `bea`'s plugins
 * (`cli/src/fava/plugins/`) keep the same number and the same message, so
 * change them together; they count each pass on its own.
 */
export const MAX_GENERATED_COPIES = 100_000;

/** The copies a ledger's plugin passes may still generate. */
export interface CopyBudget {
  left: number;
}

export function newCopyBudget(): CopyBudget {
  return { left: MAX_GENERATED_COPIES };
}

/**
 * Take `copies` from the budget, or refuse and close it: the first entry that
 * does not fit ends the ledger's expansion, so the entries after it cost
 * nothing to look at.
 */
export function takeCopies(budget: CopyBudget, copies: number): boolean {
  const fits = copies <= budget.left;
  budget.left = fits ? budget.left - copies : 0;
  return fits;
}

/**
 * The one error of a pass that left entries as written because their copies
 * did not fit the budget, at the first such entry's own line; none when every
 * entry fitted. `subject` names the entries: "Forecast templates not expanded".
 */
export function overBudgetErrors(
  subject: string,
  code: string,
  refused: readonly DirectiveJson[],
): BeancountError[] {
  if (refused.length === 0) return [];
  const source = getDirectiveSourceLocation(refused[0]);
  return [
    pluginError(
      `${subject}: ${refused.length}. Plugins can generate at most ${MAX_GENERATED_COPIES} entries in one ledger.`,
      { code, file: source?.filename, line: source?.lineno },
    ),
  ];
}
