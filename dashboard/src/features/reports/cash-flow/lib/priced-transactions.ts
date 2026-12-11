import {
  multiplyDecimalNumbers,
  negateDecimalNumber,
  parseDecimalNumber,
} from "@/common/lib/beancount/decimal-number";
import {
  DirectiveType,
  isJournalTransaction,
  type JournalAmount,
  type JournalDirectiveType,
} from "@/common/types/journal";
import { sumBalanceRecords } from "@/features/reports/export/model";
import { isZeroStatementAmount } from "@/features/reports/export/presentation";
import type {
  GetLedgerJournalQuery,
  JournalQueryInput,
} from "@/graphql/definitions";
import type { IntervalAccountChanges } from "./model";

/** A posting a price weighs: `@` without a `{…}` cost (Fava's `price_weighted`). */
export interface PricedPosting {
  account: string;
  units: JournalAmount;
  price: JournalAmount;
}

/** A transaction in the period with at least one posting a price weighs. */
export interface PricedTransaction {
  date: string;
  /** Its narration, or its payee without one, as the refusal names it. */
  description: string;
  postings: PricedPosting[];
}

/**
 * The journal read of the activity read's transactions with a priced posting,
 * in the same period and account scope. A priced cost posting (a sale `{…}
 * @`) matches too and is left out by {@link pricedTransactionsOf}, as Fava's
 * `price_weighted` leaves it.
 */
export function pricedTransactionsQuery({
  time,
  account,
  activityFilter,
}: {
  time?: string | null;
  account?: string | null;
  activityFilter: string;
}): JournalQueryInput {
  return {
    directiveTypes: [DirectiveType.TRANSACTION],
    time: time || undefined,
    account: account || undefined,
    filter: `${activityFilter} any(price:".")`,
    limit: 1000,
  };
}

export type PricedJournalPage = Pick<
  GetLedgerJournalQuery["getLedgerJournal"],
  "data" | "total"
>;

/** Collect the raw rows before dropping postings whose cost takes precedence. */
export async function readPricedJournal(
  first: PricedJournalPage,
  readPage: (offset: number) => Promise<PricedJournalPage | undefined>,
) {
  const rows = [...first.data];
  while (rows.length < first.total) {
    const page = await readPage(rows.length);
    if (!page?.data.length || page.total !== first.total) {
      throw new Error("The priced journal changed while reading its pages");
    }
    rows.push(...page.data);
  }
  return rows;
}

/** A journal amount as a plain decimal, or null when it is not one. */
function amountOf(amount: JournalAmount | null | undefined) {
  const number = amount && parseDecimalNumber(amount.number);
  return amount && number ? { number, currency: amount.currency } : null;
}

/** The priced transactions among the journal's items, with only their priced postings. */
export function pricedTransactionsOf(
  items: readonly JournalDirectiveType[],
): PricedTransaction[] {
  return items.filter(isJournalTransaction).flatMap((entry) => {
    const postings = entry.postings.flatMap(
      ({ account, units, cost, price }) => {
        const [unitsAmount, priceAmount] = [amountOf(units), amountOf(price)];
        return !cost && unitsAmount && priceAmount
          ? [{ account, units: unitsAmount, price: priceAmount }]
          : [];
      },
    );
    if (postings.length === 0) return [];
    const description = entry.narration?.trim() || entry.payee?.trim() || "";
    return [{ date: entry.date, description, postings }];
  });
}

/** `units × price` exactly: the cash a priced posting moved. */
function weightOf({ units, price }: PricedPosting): Record<string, string> {
  return {
    [price.currency]: multiplyDecimalNumbers(units.number, price.number),
  };
}

/**
 * The intervals with every priced non-cash posting read at its weight, as
 * `bea report cash-flow` reads it (w1/357): `Expenses:Travel 50.00 EUR @ 1.12
 * USD` paid from checking spent 56.00 USD, though the at-cost read keeps its
 * 50.00 EUR (a price is not a cost). A price on a cash posting is an exchange
 * of cash, which no weight explains (w5/1068): it is not reweighed but listed
 * under its interval, so a refusal can name it (w5/1521).
 *
 * An interval holds the transactions dated after the one before it, up to
 * its own `date` (the interval's last day).
 */
export function weighPricedPostings(
  intervals: readonly IntervalAccountChanges[],
  priced: readonly PricedTransaction[],
  isCash: (account: string) => boolean,
): {
  intervals: IntervalAccountChanges[];
  exchanges: Map<string, PricedTransaction[]>;
} {
  const weighed = [...intervals];
  const exchanges = new Map<string, PricedTransaction[]>();
  const byDate = [...priced].sort((a, b) => (a.date < b.date ? -1 : 1));
  let index = 0;
  for (const transaction of byDate) {
    while (index < weighed.length && weighed[index].date < transaction.date) {
      index += 1;
    }
    const interval = weighed[index];
    if (!interval) break;
    if (transaction.postings.some(({ account }) => isCash(account))) {
      exchanges.set(interval.date, [
        ...(exchanges.get(interval.date) ?? []),
        transaction,
      ]);
    }
    for (const posting of transaction.postings) {
      if (isCash(posting.account)) continue;
      const change = weighed[index].accountChanges[posting.account];
      // An account the activity read did not return has nothing to reweigh.
      if (!change) continue;
      const reweighed = sumBalanceRecords([
        change,
        { [posting.units.currency]: negateDecimalNumber(posting.units.number) },
        weightOf(posting),
      ]);
      // The read's own interval is left as it was.
      weighed[index] = {
        ...weighed[index],
        accountChanges: {
          ...weighed[index].accountChanges,
          [posting.account]: Object.fromEntries(
            Object.entries(reweighed).filter(
              ([, amount]) => !isZeroStatementAmount(amount),
            ),
          ),
        },
      };
    }
  }
  return { intervals: weighed, exchanges };
}
