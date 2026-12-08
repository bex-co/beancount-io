import type { AccountAvailabilityCheck } from "@/common/hooks/use-account-availability";
import type { AddEntryInput } from "@/graphql/definitions";

type ImportRowAccounts = {
  id: string;
  rowIndex: number;
  /** Canonical `YYYY-MM-DD` ledger day. */
  date: string;
  targetAccount: string;
  selected: boolean;
};

export type ImportAccountAvailability = {
  /** Selected rows the ledger would refuse for an account not open that day. */
  refusedIds: ReadonlySet<string>;
  /** The earliest selected row Source Account cannot post on, if any. */
  sourceRow: ImportRowAccounts | null;
  /** The day "Also open" opens each name: its earliest selected row's. */
  openOn: ReadonlyMap<string, string>;
  /** The `open` entries the reader chose to write with the batch. */
  openEntries: AddEntryInput[];
};

/**
 * What the ledger would say about each selected row's two accounts on that
 * row's date (w5/1277). The ledger refuses the whole batch for one of them, so
 * Configure names them before Import instead of after the refusal.
 */
export function importAccountAvailability(
  check: AccountAvailabilityCheck,
  sourceAccount: string,
  transactions: readonly ImportRowAccounts[],
): ImportAccountAvailability {
  const selected = transactions
    .filter((txn) => txn.selected)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const openOn = new Map<string, string>();
  for (const txn of selected) {
    for (const account of [sourceAccount, txn.targetAccount]) {
      const name = account.trim();
      // Sorted by date, so the first row to name an account is its earliest.
      if (name && !openOn.has(name)) openOn.set(name, txn.date);
    }
  }

  return {
    refusedIds: new Set(
      selected
        .filter((txn) =>
          check.blocks([sourceAccount, txn.targetAccount], txn.date),
        )
        .map((txn) => txn.id),
    ),
    sourceRow:
      selected.find(
        (txn) => check.availability(sourceAccount, txn.date).kind !== "open",
      ) ?? null,
    openOn,
    openEntries: [...openOn].flatMap(([name, day]) =>
      check.openEntries([name], day),
    ),
  };
}
