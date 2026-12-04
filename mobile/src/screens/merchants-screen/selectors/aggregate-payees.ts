/**
 * Pure view-model for the Merchants directory: map `queryShell` table rows into
 * typed payee rollups, then filter and sort in memory.
 *
 * Kept free of any `@/` value imports so the jest-lite runner can require it.
 */

import { merchantKey } from "../../../common/merchant-key";

import {
  asCount,
  asString,
  columnIndex,
  type QueryColumnLike,
  type QueryResultTableLike,
} from "./bql-table";

/** One payee's rollup from the fixed server-side BQL aggregation. */
export interface MerchantAggregate {
  /**
   * Display name for the row. Case variants of the same payee ("Burger king"
   * / "Burger King") fold into one row showing the variant with the most
   * transactions — display-only grouping; the ledger source is untouched.
   */
  payee: string;
  transactionCount: number;
  firstDate: string;
  lastDate: string;
  /**
   * The other spellings this row merged ("Qa Cafe" beside "QA CAFE"), sorted;
   * absent when it has one. The detail screen matches every spelling, so it
   * covers what the row counted (w21/046).
   */
  otherSpellings?: string[];
}

export type MerchantSort = "count" | "alphabetical";

/**
 * Locale-independent code-point comparison for payee names, so the pure
 * selectors order the same on every engine and locale: ICU `localeCompare`
 * sorts "apple" before "Zebra", while code-point order puts "Zebra" first.
 * Shared by the directory sort and the Recurring-section tiebreak so the two
 * sections cannot disagree.
 */
export function comparePayeeNames(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/** Column names the selector expects (aliases on the fixed BQL statement). */
const COL = {
  payee: "payee",
  count: "transaction_count",
  firstDate: "first_date",
  lastDate: "last_date",
} as const;

/**
 * Fixed app-authored BQL for the Merchants directory. Counts `#entries` so
 * multi-posting transactions are not overstated. Validated against the live
 * `queryShell` dialect (aliases work; `count(*)` is accepted; empty-payee rows
 * are filtered server-side). Never shown to the user — internal plumbing only
 * (see `.pm/DO_NOT_DO.md:18` and m35 README).
 *
 * Fallback if the owner bans the operation outright: aggregate client-side over
 * a `getLedgerJournal` window. That silently under-counts past the fetched
 * page — the same failure mode `select-account-transactions.ts` documents.
 */
export const PAYEE_ROLLUP_BQL =
  "SELECT payee, count(*) as transaction_count, min(date) as first_date, max(date) as last_date FROM #entries WHERE payee != '' GROUP BY payee ORDER BY transaction_count DESC";

/**
 * Each payee's entries on or before `today`: the count the merchant's detail
 * shows. The rollup's own count took in payments pre-entered for later, so the
 * list read "4 transactions" over a detail of "3 transactions · $1,500.00
 * scheduled" (w21/812). The rollup keeps its dates, its scheduled end among
 * them.
 */
export function payeeCountsThroughBql(today: string): string {
  const through = /^\d{4}-\d{2}-\d{2}$/.test(today)
    ? ` AND date <= ${today}`
    : "";
  return `SELECT payee, count(*) as transaction_count FROM #entries WHERE payee != ''${through} GROUP BY payee`;
}

/**
 * The directory with each merchant counted through today, its spellings
 * summed as the rollup's are. Unchanged until that read lands; a merchant
 * with entries only after today counts none.
 */
export function withCountsThrough(
  merchants: readonly MerchantAggregate[],
  table: QueryResultTableLike | null | undefined,
): MerchantAggregate[] {
  if (!table?.types || !table.rows) return [...merchants];
  const payeeIdx = columnIndex(table.types, COL.payee);
  const countIdx = columnIndex(table.types, COL.count);
  if (payeeIdx < 0 || countIdx < 0) return [...merchants];
  const counts = new Map<string, number>();
  for (const row of table.rows) {
    if (!Array.isArray(row)) continue;
    const payee = asString(row[payeeIdx]);
    const count = asCount(row[countIdx]);
    if (!payee || count === null) continue;
    const key = merchantKey(payee);
    counts.set(key, (counts.get(key) ?? 0) + count);
  }
  return sortMerchants(
    merchants.map((merchant) => ({
      ...merchant,
      transactionCount: counts.get(merchantKey(merchant.payee)) ?? 0,
    })),
    "count",
  );
}

/**
 * Resolve column indexes by name. Missing any required column → soft failure
 * (empty list), never a throw — unexpected schema must not crash the screen.
 */
function resolveColumns(types: ReadonlyArray<QueryColumnLike>): {
  payee: number;
  count: number;
  firstDate: number;
  lastDate: number;
} | null {
  const payee = columnIndex(types, COL.payee);
  const count = columnIndex(types, COL.count);
  const firstDate = columnIndex(types, COL.firstDate);
  const lastDate = columnIndex(types, COL.lastDate);
  if (payee < 0 || count < 0 || firstDate < 0 || lastDate < 0) {
    return null;
  }
  return { payee, count, firstDate, lastDate };
}

/**
 * Map a `QueryResultTable` into `MerchantAggregate[]`.
 *
 * - Columns are resolved by name, not position.
 * - Rows with a missing payee or unparseable count are skipped.
 * - Payee rows that differ only by case ("Burger king" / "Burger King") fold
 *   into one directory row: counts sum, firstDate is the earlier, lastDate the
 *   later, and the display name is the variant with the most transactions
 *   (ties: the more recently used, then the lexicographically smaller). This is
 *   Monarch-style merge at the display layer only — tapping through opens
 *   every merged spelling (`otherSpellings`), and a real rename stays a
 *   ledger-source rewrite (see
 *   `.pm` note `w1/032`). Exact-duplicate rows merge the same way.
 * - Default order matches the BQL: count desc, alphabetical tiebreak.
 */
export function aggregatePayees(
  table: QueryResultTableLike | null | undefined,
): MerchantAggregate[] {
  if (!table?.types || !table.rows) {
    return [];
  }
  const columns = resolveColumns(table.types);
  if (!columns) {
    return [];
  }

  /** Keyed by lowercased payee; tracks the best display variant seen so far. */
  const byPayee = new Map<
    string,
    MerchantAggregate & {
      variantCount: number;
      variantLastDate: string;
      spellings: Set<string>;
    }
  >();

  for (const row of table.rows) {
    if (!Array.isArray(row)) {
      continue;
    }
    const payee = asString(row[columns.payee]);
    const transactionCount = asCount(row[columns.count]);
    if (!payee || transactionCount === null) {
      continue;
    }
    // The spelling as the ledger has it. Trimmed, a padded "Starbucks " was
    // lost, and the detail's exact `payee =` statements never counted its
    // rows while its list showed them (w21/093). Grouping and display stay
    // trimmed.
    const raw = row[columns.payee];
    const spelling = typeof raw === "string" ? raw : payee;
    const firstDate = asString(row[columns.firstDate]) ?? "";
    const lastDate = asString(row[columns.lastDate]) ?? "";

    const key = merchantKey(payee);
    const existing = byPayee.get(key);
    if (!existing) {
      byPayee.set(key, {
        payee,
        transactionCount,
        firstDate,
        lastDate,
        variantCount: transactionCount,
        variantLastDate: lastDate,
        spellings: new Set([spelling]),
      });
      continue;
    }
    existing.spellings.add(spelling);
    existing.transactionCount += transactionCount;
    if (firstDate && (!existing.firstDate || firstDate < existing.firstDate)) {
      existing.firstDate = firstDate;
    }
    if (lastDate && (!existing.lastDate || lastDate > existing.lastDate)) {
      existing.lastDate = lastDate;
    }
    if (
      transactionCount > existing.variantCount ||
      (transactionCount === existing.variantCount &&
        (lastDate > existing.variantLastDate ||
          (lastDate === existing.variantLastDate && payee < existing.payee)))
    ) {
      existing.payee = payee;
      existing.variantCount = transactionCount;
      existing.variantLastDate = lastDate;
    }
  }

  return sortMerchants(
    [...byPayee.values()].map(
      ({ payee, transactionCount, firstDate, lastDate, spellings }) => {
        const otherSpellings = [...spellings]
          .filter((spelling) => spelling !== payee)
          .sort();
        return {
          payee,
          transactionCount,
          firstDate,
          lastDate,
          ...(otherSpellings.length > 0 && { otherSpellings }),
        };
      },
    ),
    "count",
  );
}

/** Case-insensitive substring match on the payee name. */
export function filterMerchants(
  merchants: readonly MerchantAggregate[],
  query: string,
): MerchantAggregate[] {
  const needle = merchantKey(query);
  if (!needle) {
    return [...merchants];
  }
  return merchants.filter((merchant) =>
    merchantKey(merchant.payee).includes(needle),
  );
}

/**
 * - `count`: transaction count descending, alphabetical ascending on ties.
 * - `alphabetical`: payee name ascending (locale-independent code-point order
 *   so the pure selector stays free of Intl; the screen can re-sort with a
 *   locale collator later if needed).
 */
export function sortMerchants(
  merchants: readonly MerchantAggregate[],
  sort: MerchantSort,
): MerchantAggregate[] {
  const copy = [...merchants];
  if (sort === "alphabetical") {
    copy.sort((a, b) => {
      const byName = comparePayeeNames(a.payee, b.payee);
      if (byName !== 0) {
        return byName;
      }
      return b.transactionCount - a.transactionCount;
    });
    return copy;
  }
  copy.sort((a, b) => {
    const byCount = b.transactionCount - a.transactionCount;
    if (byCount !== 0) {
      return byCount;
    }
    return comparePayeeNames(a.payee, b.payee);
  });
  return copy;
}
