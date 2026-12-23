import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { directiveAccounts } from "./auto-accounts";
import { openLocations } from "./block-index";
import { checkRuns } from "./check-runs";
import { isUnbookedDirective } from "./plugins/provenance";
import { withStockLines } from "./stock-lines";

/**
 * rustledger's own finding: a warning, unlocated, which the server does not
 * show; since 0.25 an error in Beancount's words, which the run below
 * reports at stock's places (w6/m14).
 */
const RUSTLEDGER = withStockLines(
  /^(?:Account '.*' is opened but never used|Unused account '.*')$/u,
);

/**
 * Beancount's `nounused` (or `pedantic`) refuses an opened account no other
 * directive names: "Unused account 'X'", an error on its `open` line. The
 * engine's says so as a warning, unlocated, which the server drops as advice
 * (w21/188), and its `pedantic` does not run it, so a ledger bean-check
 * refuses read as healthy (w21/739). Declared, its warnings are replaced by
 * Beancount's errors, over the booked stream (`directives`), without the
 * transactions the ledger refuses.
 */
export function reconcileNounusedErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  // Each run reads the stream at its place among the plugins: close_tree's
  // closes are uses only when it runs first; declared after, an idle child
  // it closed read as used (w21/757), and declared on both sides, both runs
  // read it as one (w31-routine/205).
  const runs = checkRuns("nounused", directives, files, entryPoint);
  if (runs.length === 0) return [...errors];
  const unused = runs.map(({ entries }) => {
    const opened = new Set<string>();
    const used = new Set<string>();
    for (const directive of entries) {
      if (directive.type === "open") opened.add(directive.account);
      // Stock refuses it while booking, before any plugin sees it (w31-routine/204).
      else if (isUnbookedDirective(directive)) continue;
      else {
        for (const account of directiveAccounts(directive)) used.add(account);
      }
    }
    return [...opened].filter((account) => !used.has(account));
  });
  const lines = unused.some((accounts) => accounts.length > 0)
    ? openLocations(files, entryPoint)
    : null;
  // Each run reports again, as bean-check does for a plugin declared twice.
  return [
    ...errors.filter((error) => !RUSTLEDGER.test(error.message)),
    ...unused.flat().map((account): BeancountError => {
      const at = lines?.get(account);
      return {
        message: `Unused account '${account}'`,
        code: "PLUGIN",
        phase: "plugin",
        hint: null,
        file: at?.file ?? null,
        line: at?.line ?? null,
        column: at ? 1 : null,
        end_line: null,
        end_column: null,
        severity: "error",
      };
    }),
  ];
}
