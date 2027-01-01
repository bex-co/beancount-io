import BigNumber from "bignumber.js";
import { type DbExecutor } from "@/drizzle/drizzle";
import { type IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { type IModels } from "@/foundation/models";
import { isLedgerAccountName } from "@/features/ledger/utils/account-matcher";
import { logger } from "@/shared/logger";
import { type PlaidAccount } from "../data/plaid-account-model/types";
import { type PlaidTransaction } from "../data/plaid-transaction-model/types";
import { type BankTransactionSubmissionInput } from "./assert-bank-account";
import { stagedRowCurrency } from "./bank-currency";
import { bankPostingsQuery, plaidImportId } from "./plaid-constants";
import { bankPostingNumber } from "./plaid-mapper";

const lookalikeLogger = logger.child({ module: "plaid-lookalike-entries" });

/** How many days a transaction and the entry it looks like may lie apart. */
const LOOKALIKE_DAYS = 3;
const DAY_MS = 86_400_000;

export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** A posting that the ledger holds on a bank account (`bankPostingsQuery`). */
export interface BookedPosting {
  /** The same for every posting of one entry. */
  entryId: string;
  date: string;
  payee: string | null;
  narration: string | null;
  account: string;
  number: string;
  currency: string;
  importIds: string[];
}

/** What an import of a staged row writes on its bank account. */
export interface StagedPosting {
  transactionId: string;
  date: string;
  description: string;
  account: string;
  number: string;
  currency: string;
  /** The user has said that it is no entry that is there. */
  allowDuplicate: boolean;
  /** Whether the bank sends this entry's transaction beside the row, so that they are two. */
  isBeside: (entry: BookedPosting) => boolean;
}

/** One line of `bankPostingsQuery`'s answer, or nothing for any other. */
function readBookedPosting(row: unknown): BookedPosting[] {
  if (!Array.isArray(row) || row.length !== 9) return [];
  const [id, date, payee, narration, account, number, currency, ...ids] = row;
  if (!new BigNumber(String(number)).isFinite()) return [];
  const text = (value: unknown) => (value == null ? null : String(value));
  return [
    {
      entryId: String(id),
      date: String(date),
      payee: text(payee),
      narration: text(narration),
      account: String(account),
      number: String(number),
      currency: String(currency),
      importIds: ids.flatMap((value) => text(value) ?? []),
    },
  ];
}

const sameMoney = (posting: BookedPosting | StagedPosting) =>
  `${posting.account} ${new BigNumber(posting.number).toFixed()} ${posting.currency}`;
const day = (date: string) => Date.parse(date) / DAY_MS;
const words = (...texts: (string | null)[]) =>
  new Set(
    texts
      .join(" ")
      .toLowerCase()
      .match(/\p{L}{3,}/gu),
  );

/**
 * The entry that each staged row may repeat, by `transactionId` (w31-routine/779):
 * one that posts the row's amount and currency to its ledger account, at most
 * `LOOKALIKE_DAYS` away. One for one, the nearest day first and then one that shares a
 * word, so that a second coffee is not taken for the first.
 *
 * An entry whose transaction the bank sends beside the row is not one of them, which
 * is what keeps a month of equal fares quiet. After a new connection the old entries'
 * ids are unknown, so each is asked about.
 *
 * `rows` are all that wait for review near those dates, not only the ones to import:
 * the row that an entry belongs to takes it, also when it is not sent.
 */
export function findLookalikes(
  rows: readonly StagedPosting[],
  postings: readonly BookedPosting[],
): Map<string, BookedPosting> {
  const booked = Map.groupBy(postings, sameMoney);
  const pairs = rows.flatMap((row) => {
    const described = words(row.description);
    return (booked.get(sameMoney(row)) ?? []).flatMap((entry) => {
      const apart = Math.abs(day(entry.date) - day(row.date));
      if (apart > LOOKALIKE_DAYS || row.isBeside(entry)) return [];
      const alike = !words(entry.payee, entry.narration).isDisjointFrom(
        described,
      );
      return [{ row, entry, apart, alike }];
    });
  });
  pairs.sort(
    (a, b) =>
      a.apart - b.apart ||
      Number(b.alike) - Number(a.alike) ||
      // Of two that fit alike, the one that the user has answered for.
      Number(b.row.allowDuplicate) - Number(a.row.allowDuplicate),
  );
  const found = new Map<string, BookedPosting>();
  const taken = new Set<string>();
  for (const { row, entry } of pairs) {
    if (found.has(row.transactionId) || taken.has(entry.entryId)) continue;
    found.set(row.transactionId, entry);
    taken.add(entry.entryId);
  }
  return found;
}

/** Each day from `margin` days before the first of these to as many after the last. */
function daysAround(dates: Date[], margin: number): string[] {
  const times = dates.map((date) => date.getTime());
  const last = Math.max(...times) + margin * DAY_MS;
  const days: string[] = [];
  for (let at = Math.min(...times) - margin * DAY_MS; at <= last; at += DAY_MS)
    days.push(isoDay(new Date(at)));
  return days;
}

/**
 * The entry that each of these staged rows looks like, by `transactionId`, as
 * `findLookalikes` has it. None when the ledger gives no answer, which is logged and
 * does not block an import, as with its `import-id` check (w5/941).
 */
export async function lookalikesInLedger(
  {
    models,
    db,
    client,
    owner,
    repo,
  }: {
    models: Pick<IModels, "plaidTransaction">;
    db: DbExecutor;
    client: Awaited<ReturnType<IFavaClientFactory["getPublicApiClient"]>>;
    owner: string;
    repo: string;
  },
  rows: PlaidTransaction[],
  inputs: ReadonlyMap<string, BankTransactionSubmissionInput>,
  accounts: ReadonlyMap<string, PlaidAccount>,
): Promise<ReadonlyMap<string, BookedPosting>> {
  const sourceOf = (tx: PlaidTransaction) => {
    const source =
      inputs.get(tx.transactionId)?.sourceAccount ??
      accounts.get(tx.plaidAccountId)?.ledgerAccount;
    // The import refuses a row without one.
    return source && isLedgerAccountName(source) ? source : undefined;
  };
  const sources = [...new Set(rows.flatMap((tx) => sourceOf(tx) ?? []))];
  if (sources.length === 0) return new Map();
  // Twice the distance: an entry near the edge may belong to a row beyond it.
  const days = daysAround(
    rows.map((tx) => tx.date),
    2 * LOOKALIKE_DAYS,
  );
  try {
    const response = await client.shell.queryShellPost(owner, repo, {
      query: bankPostingsQuery(sources, days[0], days[days.length - 1]),
    });
    const result = response.data?.data?.result;
    if (!result || !("rows" in result))
      throw new Error("The query for similar entries returned no table");
    const postings = (result.rows as unknown[]).flatMap(readBookedPosting);
    if (postings.length === 0) return new Map();

    const stored = (
      await Promise.all(
        [...accounts.keys()].map((accountId) =>
          models.plaidTransaction.getByAccountIdAndDates(db, accountId, days),
        ),
      )
    )
      .flat()
      .filter((tx) => !tx.discardedAt);
    /** What the bank has beside the rows, each `import-id` with its bank account. */
    const beside = new Set(
      stored
        .filter((tx) => !tx.removedAt)
        .flatMap((tx) =>
          [
            tx.transactionId,
            tx.pendingTransactionId,
            tx.mayRepeatTransactionId,
          ].flatMap((id) =>
            id ? [`${tx.plaidAccountId} ${plaidImportId(id)}`] : [],
          ),
        ),
    );
    return findLookalikes(
      stored.flatMap((tx) => {
        const account = sourceOf(tx);
        if (tx.syncedToLedger || !account) return [];
        return [
          {
            transactionId: tx.transactionId,
            date: isoDay(tx.date),
            description: `${tx.merchantName ?? ""} ${tx.name}`,
            account,
            number: bankPostingNumber(tx),
            currency: stagedRowCurrency(tx, accounts),
            allowDuplicate:
              inputs.get(tx.transactionId)?.allowDuplicate === true,
            isBeside: ({ importIds }: BookedPosting) =>
              importIds.some((id) => beside.has(`${tx.plaidAccountId} ${id}`)),
          },
        ];
      }),
      postings,
    );
  } catch (error) {
    lookalikeLogger.warn("Could not check the ledger for similar entries", {
      ledgerOwner: owner,
      ledgerName: repo,
      error: error instanceof Error ? error.message : String(error),
    });
    return new Map();
  }
}
