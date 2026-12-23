import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { openLocations } from "./block-index";
import { checkRuns } from "./check-runs";
import { isUnbookedDirective } from "./plugins/provenance";
import { withStockLines } from "./stock-lines";

/** rustledger's own finding, once per posting and without a location. */
const RUSTLEDGER = withStockLines(
  // Since 0.25 in Beancount's words, which the check below reports (w6/m14).
  /^(?:Posting to non-leaf account '.*' - has child accounts|Non-leaf account '.*' has postings on it)$/u,
);

/** What each account holds, as Beancount's `realization.postings_by_account`. */
function heldBy(directives: readonly DirectiveJson[]): Map<string, string[]> {
  const held = new Map<string, string[]>();
  const hold = (account: string, type: string) =>
    held.set(account, [...(held.get(account) ?? []), type]);
  for (const directive of directives) {
    switch (directive.type) {
      case "transaction":
        // Stock refuses it while booking, before any plugin sees it (w31-routine/204).
        if (isUnbookedDirective(directive)) break;
        for (const posting of directive.postings) {
          hold(posting.account, "posting");
        }
        break;
      case "open":
      case "close":
      case "balance":
      case "note":
      case "document":
        hold(directive.account, directive.type);
        break;
      case "pad":
        hold(directive.account, "pad");
        hold(directive.source_account, "pad");
        break;
      case "custom":
        for (const value of directive.values ?? []) {
          if (value.type === "account") hold(String(value.value), "custom");
        }
        break;
      default:
        break;
    }
  }
  return held;
}

/** Accounts in the order Beancount walks its tree: by component, parents first. */
const byComponents = (a: string, b: string) => {
  const [x, y] = [a.split(":"), b.split(":")];
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
  }
  return x.length - y.length;
};

/**
 * Beancount's `leafonly` (or `pedantic`) refuses an account with children that
 * holds anything but its open and balances: "Non-leaf account 'X' has
 * postings on it", once per account, on its `open` line. The engine's said
 * so once per posting, without a location, so a Notifications row could not
 * be opened and a parent with seven postings listed seven (w21/740). Declared,
 * its errors are replaced by Beancount's, over the booked stream, without the
 * transactions the ledger refuses.
 */
export function reconcileLeafOnlyErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  // Each run reads the stream at its place among the plugins: before
  // close_tree, the parent close it drops and none it adds (w31-routine/205).
  const runs = checkRuns("leafonly", directives, files, entryPoint);
  if (runs.length === 0) return [...errors];
  const parents = runs.map(({ entries }) => {
    const held = heldBy(entries);
    const accounts = [...held.keys()];
    return accounts
      .filter((account) =>
        accounts.some((other) => other.startsWith(`${account}:`)),
      )
      .filter((account) =>
        held
          .get(account)!
          .some((type) => type !== "open" && type !== "balance"),
      )
      .sort(byComponents);
  });
  const opens = parents.some((accounts) => accounts.length > 0)
    ? openLocations(files, entryPoint)
    : null;
  return [
    ...errors.filter((error) => !RUSTLEDGER.test(error.message)),
    ...parents.flat().map((account): BeancountError => {
      const at = opens?.get(account);
      return {
        message: `Non-leaf account '${account}' has postings on it`,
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
