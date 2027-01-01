import {
  ALREADY_IMPORTED_HINT,
  LEDGER_NOT_CHECKED_HINT,
  MAY_BE_IMPORTED_HINT,
  PENDING_ALREADY_IMPORTED_HINT,
} from "@/shared/errors/lookup-hints";
import crypto from "crypto";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import {
  InternalServerError,
  BadUserInputError,
  DomainError,
  ServiceUnavailableError,
  withoutAllowInvalidOffer,
} from "@/shared/errors";
import { lock, LOCK_KEYS } from "@/shared/lock";
import { unwrapFavaResponse } from "@/foundation/fava";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  bankConnectionResource,
  type AuthorizationAction,
  type AuthorizationPrincipal,
  type IAuthorizationService,
  type PlaidBackgroundPrincipal,
} from "@/server/api/authorization";
import { operationNotAllowedFromCause } from "@/features/ledger/utils/operation-not-allowed-from-cause";
import { retryLostEntryWriteRace } from "@/features/ledger/utils/entry-write-race";
import {
  BANK_IMPORT_HINT,
  explainUnconfirmed,
} from "@/features/ledger/utils/unconfirmed-write";
import { createLedgerId, parseLedgerId } from "@/shared/str";
import type { DirectiveLimitPreview } from "@/features/ledger/operations/directive-limit-preview";
import {
  ensureRoutedFiles,
  includedFilesNote,
  routeEntries,
} from "@/features/ledger/operations/routed-entry-files";
import type { IPlaidClient } from "./plaid-client";
import { readBankToken } from "../utils/read-bank-token";
import type { TransactionToCategorize } from "@/features/llm/types";
import {
  mapToCategorizationFormat,
  buildBeancountTransaction,
} from "../utils/plaid-mapper";
import { stagedRowCurrency } from "../utils/bank-currency";
import { importIdsInLedger } from "../utils/booked-entries";
import { isoDay, lookalikesInLedger } from "../utils/lookalike-entries";
import { resumeWarnedBank } from "../utils/bank-warning";
import { syncAccounts } from "../utils/sync-accounts";
import {
  findRepeatedTransactions,
  staysWhenRemoved,
} from "../utils/repeated-transactions";
import {
  askBankError,
  bankErrorUpdate,
  bankRefusal,
  isAskedAgain,
  stopsBank,
  waitsForPlaid,
} from "../utils/bank-errors";
import { markBankAnswered, markBankStopped } from "../utils/mark-bank-repaired";
import { plaidErrorOf } from "../utils/plaid-error";
import {
  assertBankId,
  assertBankIds,
  assertDistinctBankIds,
  nameBankIds,
} from "../utils/assert-bank-id";
import {
  assertBankLedgerAccount,
  assertValidBankTransactionSubmission,
  type BankTransactionSubmissionInput,
} from "../utils/assert-bank-account";
import { plaidImportId } from "../utils/plaid-constants";
import type {
  BeancountTransaction,
  PlaidApiTransaction,
  PlaidError,
  PlaidTransactionsSyncResult,
} from "../types";
import type { PlaidAccount } from "../data/plaid-account-model";
import type { PlaidItem } from "../data/plaid-item-model/types";
import type {
  CreatePlaidTransactionInput,
  PlaidTransaction,
} from "../data/plaid-transaction-model";
import type { CreatePlaidSyncLogInput } from "../data/plaid-sync-log-model";

const syncLogger = logger.child({ module: "plaid-sync-service" });

export interface PlaidSyncResult {
  success: boolean;
  transactionsFetched: number;
  transactionsAdded: number;
  transactionsModified: number;
  transactionsRemoved: number;
  message?: string;
  /** Set only by a preview (w3-routine/m8): what a real sync would do, having written nothing. */
  dryRun?: true;
  wouldAdd?: number;
  wouldModify?: number;
  wouldRemove?: number;
  morePagesAvailable?: boolean;
}

/** What a submit did, or would do. A preview runs every check the write does. */
export type PlaidSubmitResult = {
  success: boolean;
  addedCount: number;
  message?: string;
  dryRun?: true;
  wouldAddCount?: number;
  /** Each entry a commit would write, with the `filename` it would go to. */
  preview?: unknown[];
  /** The entry hash each committed entry now carries, in request order. */
  entryHashes?: string[];
  /** The files the entries landed in, each once, in request order. */
  files?: string[];
  /** The one file of `files`; absent when the entries landed in several. */
  targetFile?: string;
};

/** A bank import's way around a routing option that names no usable file. */
const NAME_IMPORT_FILE_HINT =
  "import with `filename` naming a file the ledger already has.";

/** What a delete did, or would do. */
export type PlaidDeleteResult = {
  success: boolean;
  deletedCount: number;
  message?: string;
  dryRun?: true;
  wouldDeleteCount?: number;
  preview?: Array<{ transactionId: string; name: string; amount: string }>;
};

export interface IPlaidSyncService {
  syncItemTransactions(
    identity: Identity,
    itemId: string,
    syncType: "manual",
    ledgerId: string,
    dryRun?: boolean,
  ): Promise<PlaidSyncResult>;
  syncItemTransactionsInBackground(
    principal: PlaidBackgroundPrincipal,
    itemId: string,
  ): Promise<PlaidSyncResult>;
  /**
   * The error that Plaid says now has stopped the bank, or null when it names none.
   * @throws BankStateUnknownError when Plaid does not say either
   */
  getBankError(item: PlaidItem): Promise<PlaidError | null>;
  getUnsyncedTransactionsForCategorization(
    identity: Identity,
    accountId: string,
  ): Promise<TransactionToCategorize[]>;
  submitTransactionsToLedger(
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
    transactionInputs: BankTransactionSubmissionInput[],
    filename?: string,
    dryRun?: boolean,
  ): Promise<PlaidSubmitResult>;
  deleteTransactions(
    identity: Identity,
    ledgerId: string,
    transactionIds: string[],
    dryRun?: boolean,
  ): Promise<PlaidDeleteResult>;
}

/**
 * What the pages of one Plaid update leave to write: every removed id, and each
 * page's rows without those that it or a later page removes. A row added again
 * after its removal stays.
 */
function settleUpdate(pages: readonly PlaidTransactionsSyncResult[]) {
  const removed = new Set<string>();
  const kept: Pick<PlaidTransactionsSyncResult, "added" | "modified">[] = [];
  for (const page of [...pages].reverse()) {
    for (const { transactionId } of page.removed) removed.add(transactionId);
    const stays = (tx: { transactionId: string }) =>
      !removed.has(tx.transactionId);
    kept.unshift({
      added: page.added.filter(stays),
      modified: page.modified.filter(stays),
    });
  }
  return { removed, kept };
}

/**
 * The booked rows a refusal names. All of them, unlike `nameBankIds`: the list
 * of staged rows does not show which ones the ledger already holds.
 */
function nameBookedRows(rows: readonly { transactionId: string }[]): string {
  return rows.length === 1
    ? `Transaction ${rows[0].transactionId}`
    : `Transactions ${rows.map((row) => JSON.stringify(row.transactionId)).join(", ")}`;
}

/**
 * Whether Postgres refuses a value of the row itself, its class 22: a number that is
 * too large, or text that it cannot store. Any other failure is not the row's.
 */
const isRefusedValue = (error: unknown) =>
  [error, (error as Error | undefined)?.cause].some((e) =>
    /^22/.test(String((e as { code?: unknown } | undefined)?.code)),
  );

export class PlaidSyncService implements IPlaidSyncService {
  constructor(
    private readonly plaidClient: IPlaidClient,
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly models: Pick<
      IModels,
      | "plaidItem"
      | "plaidAccount"
      | "plaidTransaction"
      | "plaidSyncLog"
      | "user"
    >,
    private readonly db: DbExecutor,
    private readonly authorization: IAuthorizationService,
    /** Lets a preview refuse what the commit would (w5/904); absent, a preview does not look. */
    private readonly limitPreview?: DirectiveLimitPreview,
  ) {}

  private async authorizeBankAction(
    principal: AuthorizationPrincipal,
    action: AuthorizationAction,
    ledgerId: string,
    plaidItemIds: string | readonly string[] = [],
  ): Promise<{ ledgerRepoId: number }> {
    assertBankIds([plaidItemIds].flat(), "itemId"); // w23-routine/218, w1/189
    await this.authorization.authorizeOrThrow({
      principal,
      action,
      resource: bankConnectionResource(ledgerId, plaidItemIds),
    });
    try {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const ledger = await unwrapFavaResponse(
        this.favaClientFactory
          .getAdminClient()
          .ledgers.getLedger(ledgerOwner, ledgerName),
        "resolve authorized bank ledger",
      );
      return { ledgerRepoId: ledger.id };
    } catch (error) {
      syncLogger.error("Authorized bank ledger source unavailable", {
        action,
        ledgerId,
        error: summarizeHttpError(error),
      });
      throw new ServiceUnavailableError("Bank ledger source");
    }
  }

  private async resolveLedgerId(ledgerRepoId: number): Promise<string> {
    try {
      const ledger = await unwrapFavaResponse(
        this.favaClientFactory
          .getAdminClient()
          .admin.getLedgerByRepoId(ledgerRepoId),
        "resolve bank ledger",
      );
      return ledger.full_name;
    } catch (error) {
      syncLogger.error("Bank ledger binding source unavailable", {
        ledgerRepoId,
        error: summarizeHttpError(error),
      });
      throw new ServiceUnavailableError("Bank ledger source");
    }
  }

  /**
   * The record of a failed sync, never a replacement for its error (w1/189).
   * An id that names no item violates the log's foreign key, and the insert's
   * own SQL text — user id and all — used to replace "Plaid Item not found".
   */
  private async recordFailedSync(input: CreatePlaidSyncLogInput) {
    try {
      await this.models.plaidSyncLog.create(this.db, input);
    } catch (logError) {
      syncLogger.error("Failed to record a failed transaction sync", {
        itemId: input.plaidItemId,
        userId: input.userId,
        error: summarizeHttpError(logError),
      });
    }
  }

  /**
   * A sync that changed nothing is not recorded, so that the bank goes on to
   * show the last one that did. But when its last one failed, it would go on to
   * show that (w31-routine/753). Like the record of a failure, this one never
   * replaces the sync's own result.
   */
  private async recordRecovery(
    input: CreatePlaidSyncLogInput & { plaidItemId: string },
  ) {
    const itemId = input.plaidItemId;
    try {
      const logs = await this.models.plaidSyncLog.getLatestByItemIds(this.db, [
        itemId,
      ]);
      if (logs.get(itemId)?.status === "failed")
        await this.models.plaidSyncLog.create(this.db, input);
    } catch (logError) {
      syncLogger.error("Failed to record a sync that followed a failed one", {
        itemId,
        error: summarizeHttpError(logError),
      });
    }
  }

  /**
   * The staged rows a batch names, in the order it names them: the preview, the
   * file and `entryHashes` follow the request, not the table (w31-routine/677).
   */
  private async loadAuthorizedTransactionBatch(
    identity: Identity,
    action:
      | typeof AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SUBMIT
      | typeof AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_DELETE,
    ledgerId: string,
    transactionIds: string[],
  ): Promise<{
    transactions: PlaidTransaction[];
    accounts: ReadonlyMap<string, PlaidAccount>;
  }> {
    assertBankIds(transactionIds, "transactionIds"); // w23-routine/218, w1/189
    assertDistinctBankIds(transactionIds, "transactionIds");
    // Authority first, against the route's ledger: a read-only credential is
    // FORBIDDEN before any lookup, instead of being told the transactions do
    // not exist (w23-routine/024).
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      action,
      ledgerId,
    );
    const rows = new Map(
      (
        await this.models.plaidTransaction.getByTransactionIds(
          this.db,
          transactionIds,
        )
      ).map((row) => [row.transactionId, row]),
    );

    // The rows' accounts, of the caller's own connections on this ledger only.
    const accounts = new Map<string, PlaidAccount>();
    const ownItems = new Map<string, boolean>();
    for (const accountId of new Set(
      [...rows.values()].map((row) => row.plaidAccountId),
    )) {
      const account = await this.models.plaidAccount.getById(
        this.db,
        accountId,
      );
      if (!account) continue;
      const itemId = account.plaidItemId;
      if (!ownItems.has(itemId)) {
        const item = await this.models.plaidItem.getById(this.db, itemId);
        ownItems.set(
          itemId,
          item?.userId === identity.userId &&
            item.ledgerRepoId === ledgerRepoId,
        );
      }
      if (ownItems.get(itemId)) accounts.set(account.id, account);
    }

    const transactions: PlaidTransaction[] = [];
    const notFound: string[] = [];
    for (const transactionId of transactionIds) {
      const row = rows.get(transactionId);
      if (row && accounts.has(row.plaidAccountId)) transactions.push(row);
      else notFound.push(transactionId);
    }
    // A transaction that is not the caller's own on this ledger is named as a
    // missing one is. The hint's causes are both real: an agent handed the
    // row's `id` for its `transactionId` (w5/m5/t004), and a sync deletes the
    // row of a pending charge that posted (w31-routine/677).
    if (notFound.length > 0) {
      throw new BadUserInputError(
        `Some transactions not found in database: ${nameBankIds(notFound)}`,
        "transactionIds",
        "Nothing was changed. Pass each staged transaction's `transactionId`, as the staged-transaction list returns it, not its row `id`. Or a sync may have replaced the row since the list was read, as when a pending charge posts: read the list again and send the rest.",
      );
    }

    // The item-bound decision as well, so the PDP verifies the chain and the
    // audit record names the connections acted on.
    await this.authorizeBankAction(identity, action, ledgerId, [
      ...new Set([...accounts.values()].map((a) => a.plaidItemId)),
    ]);

    return { transactions, accounts };
  }

  async syncItemTransactions(
    identity: Identity,
    itemId: string,
    syncType: "manual",
    ledgerId: string,
    dryRun = false,
  ): Promise<PlaidSyncResult> {
    assertBankId(itemId, "itemId"); // w23-routine/218, w1/189
    // Authorized against the ledger the caller names, before any lookup, as
    // every other bank operation is.
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SYNC,
      ledgerId,
      itemId,
    );
    const lockKey = LOCK_KEYS.PLAID.syncTransactions(itemId);

    return lock.acquire(lockKey, async () => {
      return this.syncItemTransactionsImpl(
        itemId,
        identity,
        syncType,
        ledgerRepoId,
        dryRun,
      );
    });
  }

  async syncItemTransactionsInBackground(
    principal: PlaidBackgroundPrincipal,
    itemId: string,
  ): Promise<PlaidSyncResult> {
    const locatedItem = await this.models.plaidItem.getById(this.db, itemId);
    if (!locatedItem || locatedItem.userId !== principal.userId) {
      throw new BadUserInputError("Plaid Item not found");
    }
    const ledgerId = await this.resolveLedgerId(locatedItem.ledgerRepoId);
    const { ledgerRepoId } = await this.authorizeBankAction(
      principal,
      AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SYNC,
      ledgerId,
      itemId,
    );
    await resumeWarnedBank({ models: this.models, db: this.db }, locatedItem);
    const syncType =
      principal.provenance === "plaid_webhook" ? "webhook" : "scheduled";
    const lockKey = LOCK_KEYS.PLAID.syncTransactions(itemId);
    return lock.acquire(lockKey, () =>
      this.syncItemTransactionsImpl(
        itemId,
        principal,
        syncType,
        ledgerRepoId,
        false,
      ),
    );
  }

  async getBankError(item: PlaidItem): Promise<PlaidError | null> {
    return askBankError(this.plaidClient, readBankToken(item));
  }

  /**
   * Plaid sends each change once for each cursor, so a row that the cursor moves
   * past never comes again. It is saved last, and only when every row of the update
   * is settled (w31-routine/778). Otherwise the sync writes what it can, which a
   * repeat finds stored, and fails, so that it is tried again (w31-routine/752).
   *
   * | A row that is not written                              | The cursor |
   * | ------------------------------------------------------ | ---------- |
   * | It is stored already, or the same update removes it    | moves      |
   * | The user has discarded it, which is stored too         | moves      |
   * | It changes or removes one that is not stored, because  | moves      |
   * |   its account was left out                             |            |
   * | Its account is switched off                            | moves      |
   * | Its account is not shared with us, as Plaid answers    | moves      |
   * |   after it has sent the row, or is another bank's      |            |
   * | Its account is unknown, and Plaid does not say whose   | stays      |
   * | Postgres refuses one of its values                     | stays      |
   * | A page or a query fails: the sync ends there           | stays      |
   * | In a preview, which reads the first page only          | stays      |
   */
  private async syncItemTransactionsImpl(
    itemId: string,
    principal: AuthorizationPrincipal,
    syncType: "manual" | "webhook" | "scheduled",
    ledgerRepoId: number,
    dryRun = false,
  ): Promise<PlaidSyncResult> {
    // The identity is what authorizes; `userId` is the id the models key on.
    // Derived rather than passed separately so the two can never disagree.
    const { userId } = principal;
    const startedAt = new Date();
    let item: PlaidItem | null = null;
    let totalFetched = 0;
    let totalAdded = 0;
    let totalModified = 0;
    let totalRemoved = 0;

    try {
      item = await this.models.plaidItem.getById(this.db, itemId);
      if (!item) {
        throw new BadUserInputError("Plaid Item not found");
      }
      if (item.userId !== userId || item.ledgerRepoId !== ledgerRepoId) {
        throw new BadUserInputError("Unauthorized access to Plaid Item");
      }
      // Recorded by an earlier refused sync, Plaid's ITEM webhooks or a
      // status refresh: answered as the refusal itself is, below (w2/m3/012).
      // Where only Plaid can mend the bank, only a sync shows that it has: the
      // user's asks each time, and one of ours where Plaid does not rule it out
      // (w31-routine/773).
      const refusal = bankRefusal(item);
      const asksAgain =
        syncType === "manual" ? waitsForPlaid(item) : isAskedAgain(item);
      if (refusal && !asksAgain) throw refusal;
      if (!refusal && item.status !== "active") {
        throw new BadUserInputError(
          `Cannot sync transactions for Plaid Item with status "${item.status}". Item must be in "active" status.`,
        );
      }

      const accessToken = readBankToken(item);

      // Pick up accounts the bank started sharing since the last sync. The
      // browser-side reconcile after a Plaid Link session is the only signal
      // that a user changed their account selection, and it can be lost (closed
      // tab, network error) — without this the new account's transactions would
      // be silently dropped by the enabled-accounts filter below.
      //
      // It can also fail, and the update goes on without it: when a transaction
      // belongs to an account that is not known, Plaid is asked again.
      const bankAccounts = syncAccounts(
        { plaidClient: this.plaidClient, models: this.models, db: this.db },
        { itemId, accessToken, dryRun },
      );
      try {
        await bankAccounts.refresh();
      } catch (err) {
        syncLogger.warn("Failed to refresh accounts before sync; continuing", {
          itemId,
          error: summarizeHttpError(err),
        });
      }

      syncLogger.debug("Starting transaction sync", {
        itemId,
        userId,
        syncType,
      });

      // Every page is read before the first row is written. Plaid can put a
      // posted charge and the removal of its pending version on different
      // pages of one update, and after a failed page the update starts again
      // from the stored cursor. Written page by page, a failure between the
      // two left both staged, to be booked twice (w31-routine/679). A preview
      // is of the first page.
      let cursor = item.transactionsCursor;
      let hasMore = true;
      const pages: PlaidTransactionsSyncResult[] = [];
      do {
        const page = await this.plaidClient.transactionsSync(
          accessToken,
          cursor,
        );
        pages.push(page);
        totalFetched +=
          page.added.length + page.modified.length + page.removed.length;
        cursor = page.nextCursor;
        hasMore = page.hasMore;
      } while (hasMore && !dryRun);
      const { removed, kept } = settleUpdate(pages);

      const {
        enabled: enabledAccounts,
        enabledIds: enabledAccountIds,
        failure: accountsFailure,
      } = await bankAccounts.find(
        kept.flatMap(({ added, modified }) => [...added, ...modified]),
      );
      const enabledAccountRowIds = new Set(
        enabledAccounts.map((acc) => acc.id),
      );
      const repeated = await findRepeatedTransactions(
        { models: this.models, db: this.db },
        enabledAccounts,
        kept.flatMap(({ added }) => added),
        removed,
      );
      const staysStored = (row: PlaidTransaction) =>
        staysWhenRemoved(
          row,
          enabledAccounts.find(({ id }) => id === row.plaidAccountId),
        );

      // A preview runs on its own path rather than guarding the writes below.
      // The write loop mutates in four places and persists the cursor at the
      // end; a missed guard there would mean a "preview" that actually wrote,
      // which is the one failure a dry run must never have. Separate code
      // cannot miss a guard it does not have.
      //
      // Plaid is still called — a preview of remote data has to ask for it —
      // but nothing here is persisted and the cursor is not advanced, so the
      // real sync that follows returns exactly this.
      if (dryRun) {
        // Refused as the sync would be.
        if (accountsFailure) throw accountsFailure;
        const [{ added, modified }] = kept;
        // Count only what the writes below would change for this page,
        // with reads alone: an added transaction it already holds is
        // skipped, a modified one counts only when the stored row sits on
        // the account the scoped update names, and a removed one counts
        // only when stored on an enabled account. Rows this page would
        // add are tracked locally, since the preview creates none.
        const accountRecordFor = (accountId: string) =>
          enabledAccounts.find((acc) => acc.accountId === accountId);
        const rowIdFor = (accountId: string) =>
          accountRecordFor(accountId)?.id ?? `new:${accountId}`;
        const addedOnRow = new Map<string, string>();
        let wouldAdd = 0;
        for (const tx of added) {
          if (!enabledAccountIds.has(tx.accountId)) continue;
          if (addedOnRow.has(tx.transactionId)) continue;
          if (repeated.get(tx.transactionId)?.isSettled) continue;
          const existing =
            await this.models.plaidTransaction.getByTransactionId(
              this.db,
              tx.transactionId,
            );
          if (existing) continue;
          wouldAdd += 1;
          addedOnRow.set(tx.transactionId, rowIdFor(tx.accountId));
        }
        const storedRowAccount = async (transactionId: string) => {
          const added = addedOnRow.get(transactionId);
          if (added !== undefined) return added;
          const existing =
            await this.models.plaidTransaction.getByTransactionId(
              this.db,
              transactionId,
            );
          return existing?.discardedAt ? undefined : existing?.plaidAccountId;
        };
        let wouldModify = 0;
        for (const tx of modified) {
          if (!enabledAccountIds.has(tx.accountId)) continue;
          if (
            (await storedRowAccount(tx.transactionId)) ===
            rowIdFor(tx.accountId)
          )
            wouldModify += 1;
        }
        let wouldRemove = 0;
        for (const transactionId of removed) {
          const existing =
            await this.models.plaidTransaction.getByTransactionId(
              this.db,
              transactionId,
            );
          if (
            existing &&
            enabledAccountRowIds.has(existing.plaidAccountId) &&
            !existing.discardedAt &&
            !staysStored(existing)
          )
            wouldRemove += 1;
        }
        return {
          success: true,
          transactionsFetched: totalFetched,
          transactionsAdded: 0,
          transactionsModified: 0,
          transactionsRemoved: 0,
          dryRun: true,
          wouldAdd,
          wouldModify,
          wouldRemove,
          morePagesAvailable: hasMore,
        };
      }

      // Removals first, so that a write that fails, or an import during the
      // sync, does not find the pair staged either.
      for (const transactionId of removed) {
        const existing = await this.models.plaidTransaction.getByTransactionId(
          this.db,
          transactionId,
        );
        if (existing && enabledAccountRowIds.has(existing.plaidAccountId)) {
          if (staysStored(existing)) {
            await this.models.plaidTransaction.updateForAccount(
              this.db,
              existing.id,
              existing.plaidAccountId,
              { removedAt: new Date() },
            );
            continue;
          }
          // The account that is not known may be this one's, under a new id. Only
          // once that is known does a booked or discarded row stay stored, so that it
          // is not staged again when it comes under that id. The removal comes again
          // too.
          if (accountsFailure && existing.syncedToLedger) continue;
          const deleted = await this.models.plaidTransaction.deleteForAccount(
            this.db,
            existing.id,
            existing.plaidAccountId,
          );
          if (deleted && !existing.discardedAt) totalRemoved += 1;
        }
      }

      let refusedRows = 0;
      /**
       * Write one row. One that Postgres refuses, which it does each time, does not
       * keep out those after it.
       */
      const settle = async (
        { transactionId }: PlaidApiTransaction,
        write: () => Promise<void>,
      ) => {
        try {
          await write();
        } catch (error) {
          if (!isRefusedValue(error)) throw error;
          refusedRows += 1;
          syncLogger.error("A transaction could not be stored", {
            itemId,
            transactionId,
            error: summarizeHttpError(error),
          });
        }
      };
      const add = async (tx: PlaidApiTransaction) => {
        const accountRecord = enabledAccounts.find(
          (acc) => acc.accountId === tx.accountId,
        );
        if (!accountRecord) return;

        const existing = await this.models.plaidTransaction.getByTransactionId(
          this.db,
          tx.transactionId,
        );
        if (existing) {
          syncLogger.debug("Transaction already exists, skipping", {
            transactionId: tx.transactionId,
          });
          return;
        }

        const input = {
          plaidAccountId: accountRecord.id,
          transactionId: tx.transactionId,
          pendingTransactionId: tx.pendingTransactionId ?? undefined,
          date: new Date(tx.date),
          amount: tx.amount.toString(),
          merchantName: tx.merchantName ?? undefined,
          name: tx.name,
          category: tx.category ? JSON.stringify(tx.category) : undefined,
          isPending: tx.isPending,
        };
        const repeat = repeated.get(tx.transactionId);
        if (repeat?.isSettled) {
          await this.replaceSettledRow(repeat.earlier, input);
          return;
        }
        // Each names the other, so that the import asks whichever comes first.
        if (repeat && !repeat.earlier.syncedToLedger) {
          await this.models.plaidTransaction.updateForAccount(
            this.db,
            repeat.earlier.id,
            accountRecord.id,
            { mayRepeatTransactionId: tx.transactionId },
          );
        }
        await this.models.plaidTransaction.create(this.db, {
          ...input,
          mayRepeatTransactionId: repeat?.earlier.transactionId,
        });

        totalAdded += 1;
      };
      const modify = async (tx: PlaidApiTransaction) => {
        const accountRecord = enabledAccounts.find(
          (account) => account.accountId === tx.accountId,
        );
        if (!accountRecord) return;
        const existing = await this.models.plaidTransaction.getByTransactionId(
          this.db,
          tx.transactionId,
        );
        if (!existing) {
          syncLogger.warn("Modified transaction not found in database", {
            transactionId: tx.transactionId,
          });
          return;
        }

        const updated = await this.models.plaidTransaction.updateForAccount(
          this.db,
          existing.id,
          accountRecord.id,
          {
            date: new Date(tx.date),
            amount: tx.amount.toString(),
            name: tx.name,
            isPending: tx.isPending,
            // A discarded one keeps only what tells it under another id.
            ...(!existing.discardedAt && {
              merchantName: tx.merchantName ?? null,
              category: tx.category ? JSON.stringify(tx.category) : null,
              // Kept once known: the import asks the ledger about it.
              ...(tx.pendingTransactionId && {
                pendingTransactionId: tx.pendingTransactionId,
              }),
            }),
          },
        );

        if (updated && !existing.discardedAt) totalModified += 1;
      };
      for (const { added, modified } of kept) {
        for (const tx of added) await settle(tx, () => add(tx));
        for (const tx of modified) await settle(tx, () => modify(tx));
      }

      if (accountsFailure) throw accountsFailure;
      if (refusedRows > 0)
        throw new InternalServerError(
          `${refusedRows} of the bank's transactions could not be stored here; the others were`,
        );

      const itemUpdated = await this.models.plaidItem.updateForBinding(
        this.db,
        itemId,
        { userId, ledgerRepoId },
        // Not its status: an error or a warning that Plaid has reported since the
        // sync began stays (w31-routine/754).
        { transactionsCursor: cursor ?? null },
      );
      if (!itemUpdated) {
        throw new BadUserInputError("Unauthorized access to Plaid Item");
      }
      if (asksAgain)
        await markBankAnswered({ models: this.models, db: this.db }, item);

      const hasChanges =
        totalAdded > 0 || totalModified > 0 || totalRemoved > 0;
      const log = {
        userId,
        plaidItemId: itemId,
        syncType,
        startedAt,
        status: "success",
        transactionsFetched: totalFetched,
        transactionsAdded: totalAdded,
        transactionsModified: totalModified,
        transactionsRemoved: totalRemoved,
        completedAt: new Date(),
      } as const;
      if (hasChanges) {
        await this.models.plaidSyncLog.create(this.db, log);

        syncLogger.debug("Transaction sync completed with changes", {
          itemId,
          userId,
          totalFetched,
          totalAdded,
          totalModified,
          totalRemoved,
        });
      } else {
        await this.recordRecovery(log);
        syncLogger.debug("Transaction sync completed with no changes", {
          itemId,
          userId,
        });
      }

      return {
        success: true,
        transactionsFetched: totalFetched,
        transactionsAdded: totalAdded,
        transactionsModified: totalModified,
        transactionsRemoved: totalRemoved,
        message: `Synced ${totalAdded} new transactions`,
      };
    } catch (error) {
      syncLogger.error("Transaction sync failed", {
        itemId,
        userId,
        error: summarizeHttpError(error),
      });

      // A preview writes nothing, its failure record included (w1/189).
      if (!dryRun) {
        await this.recordFailedSync({
          userId,
          plaidItemId: itemId,
          syncType,
          startedAt,
          status: "failed",
          // What it has written stays.
          transactionsFetched: totalFetched,
          transactionsAdded: totalAdded,
          transactionsModified: totalModified,
          transactionsRemoved: totalRemoved,
          errorMessage: error instanceof Error ? error.message : String(error),
          completedAt: new Date(),
        });
      }

      // A bank that has stopped is recorded as Plaid's ITEM ERROR webhook
      // records it (w2/m2/010). The code is only in Plaid's error
      // body; the SDK's message never names it. The caller, a preview's
      // included, is told so and how rather than answered with a server
      // failure (w2/m3/012). Any other code marks nothing: the bank may be
      // well, and the line above names the code.
      const plaidError = plaidErrorOf(error);
      if (item && plaidError && stopsBank(plaidError)) {
        if (!dryRun) {
          await markBankStopped(
            { models: this.models, db: this.db },
            item,
            plaidError,
          );
        }
        throw bankRefusal(bankErrorUpdate(plaidError));
      }

      // Preserve validation/authorization errors (BadUserInputError,
      // ForbiddenError, ...) as-is so they surface with their correct HTTP
      // status instead of being flattened into a 500.
      if (error instanceof DomainError) {
        throw error;
      }

      const failure = new InternalServerError(
        `Transaction sync failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      // Plaid's code says why; its SDK's message only has the HTTP status. The
      // SDK's error itself holds our secret, so it does not go along.
      if (plaidError) failure.cause = new Error(plaidError.errorCode);
      throw failure;
    }
  }

  /**
   * A row that is in the ledger, or was discarded, comes under a new id, and stays so.
   * A booked one keeps the id that its entry has, by which `lookalikesInLedger` knows
   * the entry as its own.
   */
  private async replaceSettledRow(
    earlier: PlaidTransaction,
    input: CreatePlaidTransactionInput,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.models.plaidTransaction.create(tx, {
        ...input,
        mayRepeatTransactionId: earlier.transactionId,
        syncedToLedger: true,
        ledgerEntryHash: earlier.ledgerEntryHash,
        discardedAt: earlier.discardedAt,
      });
      await this.models.plaidTransaction.deleteForAccount(
        tx,
        earlier.id,
        earlier.plaidAccountId,
      );
    });
  }

  async getUnsyncedTransactionsForCategorization(
    identity: Identity,
    accountId: string,
  ): Promise<TransactionToCategorize[]> {
    assertBankId(accountId, "accountId"); // w23-routine/218, w1/189
    const { userId } = identity;
    const account = await this.models.plaidAccount.getById(this.db, accountId);
    if (!account) {
      throw new BadUserInputError("PlaidAccount not found");
    }

    const item = await this.models.plaidItem.getById(
      this.db,
      account.plaidItemId,
    );
    if (!item || item.userId !== userId) {
      throw new BadUserInputError("Unauthorized access to PlaidAccount");
    }
    const ledgerId = await this.resolveLedgerId(item.ledgerRepoId);
    await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_TRANSACTION_CATEGORIES_SUGGEST,
      ledgerId,
      item.id,
    );

    const transactions =
      await this.models.plaidTransaction.getUnsyncedByAccountId(
        this.db,
        accountId,
      );

    syncLogger.debug("Fetched unsynced transactions for categorization", {
      count: transactions.length,
      accountId,
    });

    return mapToCategorizationFormat(transactions);
  }

  async submitTransactionsToLedger(
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
    transactionInputs: BankTransactionSubmissionInput[],
    filename?: string,
    dryRun = false,
  ): Promise<PlaidSubmitResult> {
    assertValidBankTransactionSubmission(transactionInputs, filename);
    const submit = () =>
      this.submitTransactionsOnce(
        identity,
        ledgerOwner,
        ledgerName,
        transactionInputs,
        filename,
        dryRun,
      );
    // A commit another write overtook wrote nothing, so the whole import runs
    // again on what landed, its staged-row and already-imported checks
    // included, as the entry writes do (w31-routine/007, w31-routine/433). A
    // preview commits nothing, so it cannot lose a race.
    if (dryRun) return submit();
    const ledgerId = createLedgerId(ledgerOwner, ledgerName);
    // Nobody takes a turn on a ledger they may not write to.
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SUBMIT,
      resource: bankConnectionResource(ledgerId, []),
    });
    return explainUnconfirmed(BANK_IMPORT_HINT, () =>
      retryLostEntryWriteRace(ledgerId, submit),
    );
  }

  private async submitTransactionsOnce(
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
    transactionInputs: BankTransactionSubmissionInput[],
    filename: string | undefined,
    dryRun: boolean,
  ): Promise<PlaidSubmitResult> {
    const { userId } = identity;
    const transactionIds = transactionInputs.map(
      (input) => input.transactionId,
    );

    const ledgerId = createLedgerId(ledgerOwner, ledgerName);
    const { transactions, accounts } =
      await this.loadAuthorizedTransactionBatch(
        identity,
        AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SUBMIT,
        ledgerId,
        transactionIds,
      );

    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const inputs = new Map(
      transactionInputs.map((input) => [input.transactionId, input]),
    );

    // Refused before the preview, so a dry run says what the write would, and
    // before the checks a booked row need not pass, such as its mapping.
    await this.assertNotAlreadyImported(
      favaApiClient,
      ledgerOwner,
      ledgerName,
      transactions,
      inputs,
      accounts,
    );

    const beancountTransactions: BeancountTransaction[] = [];
    for (const tx of transactions) {
      const input = inputs.get(tx.transactionId);
      if (!input) {
        throw new BadUserInputError(
          `Target account not provided for transaction ${tx.transactionId}`,
        );
      }

      const account = accounts.get(tx.plaidAccountId);
      const sourceAccount = input.sourceAccount ?? account?.ledgerAccount;
      if (!sourceAccount) {
        throw new BadUserInputError(
          `Account ${tx.plaidAccountId} not mapped to ledger account`,
        );
      }
      // A given sourceAccount passed this with the input; a stored one may not.
      assertBankLedgerAccount(sourceAccount);

      beancountTransactions.push(
        buildBeancountTransaction(
          tx,
          sourceAccount,
          input.targetAccount,
          stagedRowCurrency(tx, accounts),
        ),
      );
    }

    // A named file must already exist: a mistyped name would otherwise start
    // a file. Checked before the preview return, as the routes below are, so a
    // dry run refuses exactly what the write would.
    if (filename) {
      const existsResponse = await favaApiClient.ledgers.getLedgerFile(
        ledgerOwner,
        ledgerName,
        { path: filename },
      );
      if (!existsResponse.data.success || !existsResponse.data.data) {
        throw new BadUserInputError(
          `Target file "${filename}" not found in ledger`,
        );
      }
    }

    // A named file takes every row. With none, each row goes where the
    // ledger's options route its date, as `addLedgerEntries` sends a
    // transaction (w31-routine/678).
    const ledger = {
      client: favaApiClient,
      owner: ledgerOwner,
      repo: ledgerName,
    };
    const routes = filename
      ? transactions.map(() => ({ path: filename }))
      : await routeEntries({
          ...ledger,
          entries: transactions.map(({ date }) => ({
            type: "Transaction",
            date,
          })),
          wayAround: NAME_IMPORT_FILE_HINT,
        });

    // Everything above is validation and construction — ownership, ledger
    // access, already-synced checks, account mapping, and the target file — so
    // a preview here is the exact set the write would append, not an estimate.
    if (dryRun) {
      await ensureRoutedFiles({ ...ledger, routes });
      // The write is refused at the ledger service's commit when the owner's
      // directive limit is crossed; the preview refuses it the same way.
      await this.limitPreview?.assertRoom({
        ...ledger,
        adding: beancountTransactions.length,
      });
      return {
        success: true,
        addedCount: 0,
        dryRun: true,
        wouldAddCount: beancountTransactions.length,
        preview: beancountTransactions.map((item, index) => ({
          ...item,
          filename: routes[index].path,
        })),
      };
    }

    const addEntries = (check = false) =>
      unwrapFavaResponse(
        favaApiClient.entries.addBulkEntries(ledgerOwner, ledgerName, {
          entries: beancountTransactions.map((item, index) => ({
            type: "transaction",
            item,
            filename: routes[index].path,
          })),
          ...(check && { dryRun: true }),
        }),
        "add transactions to ledger",
        (cause) =>
          operationNotAllowedFromCause("add transactions to ledger", cause),
      ).catch((error: unknown) => {
        // The bank import takes no allowInvalid, so its refusals must not
        // offer one (w1/202).
        throw withoutAllowInvalidOffer(error);
      });
    if (!filename) {
      await ensureRoutedFiles({
        ...ledger,
        routes,
        check: () => addEntries(true),
      });
    }
    // A ledger service older than w23-routine/060 answers `null`.
    const written = (await addEntries()) as {
      entry_hashes?: string[];
      included_files?: string[];
    } | null;
    const files = [...new Set(routes.map(({ path }) => path))];

    const ledgerEntryHash = crypto
      .createHash("sha256")
      .update(JSON.stringify(beancountTransactions))
      .digest("hex");
    const internalIds = transactions.map((tx) => tx.id);
    const marked = await this.models.plaidTransaction.markAsSyncedForAccounts(
      this.db,
      internalIds,
      [...accounts.keys()],
      ledgerEntryHash,
    );
    if (marked !== internalIds.length) {
      throw new InternalServerError(
        "Transactions were written but their authorized sync state changed",
      );
    }

    syncLogger.info("Transactions submitted to ledger", {
      count: beancountTransactions.length,
      ledgerOwner,
      ledgerName,
      files,
    });

    return {
      success: true,
      addedCount: beancountTransactions.length,
      message: `Added ${beancountTransactions.length} transactions to ledger${includedFilesNote(written?.included_files ?? [])}`,
      entryHashes: written?.entry_hashes ?? [],
      files,
      ...(files.length === 1 && { targetFile: files[0] }),
    };
  }

  /**
   * Refuse a batch holding rows that are already booked, naming every one, so
   * that the caller drops them all at once (w31-routine/684).
   *
   * The staging flag is not the only record. A re-staged row (after a relink
   * or a cursor reset) is a new row for a transaction the ledger already
   * holds, under its own id. And Plaid gives a posted charge a new id, and
   * maybe another date and amount; its `pendingTransactionId` is the only
   * exact link to the entry an import of the pending row wrote
   * (w31-routine/675).
   *
   * Nor is a row that may repeat one from before its account's id changed at Plaid
   * (`findRepeatedTransactions`), while that one is in the ledger or in the batch.
   * Nothing tells the two apart, so the caller is asked to compare them
   * (w31-routine/777). The same goes for a row that looks like an entry that is there
   * (`findLookalikes`), as each one does after a bank was connected anew, when Plaid
   * sends the history again under new ids (w31-routine/779). The answer to both is
   * `allowDuplicate` on the row, or to discard it.
   *
   * When the ledger says neither by BQL nor by its journal what it holds, the caller
   * is asked too, and the same answer imports the row (w31-routine/781): no ledger is
   * shut out of importing, and the staging row's `syncedToLedger` flag stays the
   * primary guard (w5/941). A row that names an earlier one has no such guard, because
   * the flag is on another row, or went with the pending row in the sync that staged
   * this one, so it waits for the ledger.
   */
  private async assertNotAlreadyImported(
    client: Awaited<ReturnType<IFavaClientFactory["getPublicApiClient"]>>,
    owner: string,
    repo: string,
    transactions: PlaidTransaction[],
    inputs: ReadonlyMap<string, BankTransactionSubmissionInput>,
    accounts: ReadonlyMap<string, PlaidAccount>,
  ): Promise<void> {
    const synced = transactions.filter((tx) => tx.syncedToLedger);
    const unsynced = transactions.filter((tx) => !tx.syncedToLedger);
    const isAsked = (tx: PlaidTransaction) =>
      !inputs.get(tx.transactionId)?.allowDuplicate;
    const ledger = { client, owner, repo };
    const [held, lookalikes] = await Promise.all([
      importIdsInLedger(
        ledger,
        unsynced.flatMap((tx) => [
          tx.transactionId,
          ...(tx.pendingTransactionId ? [tx.pendingTransactionId] : []),
          ...(tx.mayRepeatTransactionId ? [tx.mayRepeatTransactionId] : []),
        ]),
      ),
      lookalikesInLedger(
        { models: this.models, db: this.db },
        ledger,
        unsynced.filter(isAsked),
        inputs,
        accounts,
      ),
    ]);
    const mayRepeat = unsynced.filter(
      (tx) => tx.mayRepeatTransactionId && isAsked(tx),
    );
    if (
      held === null &&
      synced.length === 0 &&
      (mayRepeat.length > 0 || unsynced.some((tx) => tx.pendingTransactionId))
    ) {
      const leaveOut =
        mayRepeat.length > 0
          ? ` Leave out these rows too, which the ledger may hold under an earlier id: ${mayRepeat.map((tx) => tx.transactionId).join(", ")}.`
          : "";
      throw new ServiceUnavailableError(
        "Bank import duplicate check",
        undefined,
        `Nothing was imported. Send the same import again. If it keeps failing, leave out the rows that have a \`pendingTransactionId\`: the ledger may already hold that pending charge.${leaveOut}`,
      );
    }
    const isHeld = (id?: string) => Boolean(id && held?.has(plaidImportId(id)));
    const inLedger = unsynced.filter((tx) => isHeld(tx.transactionId));
    const pendingInLedger = unsynced.filter(
      (tx) => !isHeld(tx.transactionId) && isHeld(tx.pendingTransactionId),
    );
    // Of two in one batch the older is named, which Plaid may no longer have.
    const inBatch = new Map(unsynced.map((tx) => [tx.transactionId, tx]));
    const maybeBooked = mayRepeat.filter((tx) => {
      const other = inBatch.get(tx.mayRepeatTransactionId!);
      return (
        !isHeld(tx.transactionId) &&
        !isHeld(tx.pendingTransactionId) &&
        (isHeld(tx.mayRepeatTransactionId) ||
          (other && other.createdAt > tx.createdAt))
      );
    });
    const unnamed = unsynced.filter(
      (tx) =>
        isAsked(tx) &&
        !isHeld(tx.transactionId) &&
        !isHeld(tx.pendingTransactionId) &&
        !maybeBooked.includes(tx),
    );
    const alike = unnamed.filter((tx) => lookalikes?.has(tx.transactionId));
    // A posted row whose pending one was not looked up waits for the ledger, as above.
    const notChecked =
      held && lookalikes
        ? []
        : unnamed.filter(
            (tx) => !alike.includes(tx) && (held || !tx.pendingTransactionId),
          );

    // The dashboard recognizes each sentence by its words, and tells them
    // apart by the ". " between them (`bank-write-refusal.ts`).
    const refusals: string[] = [];
    if (synced.length > 0) {
      refusals.push(`${nameBookedRows(synced)} already synced to ledger`);
    }
    if (inLedger.length > 0) {
      refusals.push(
        `${nameBookedRows(inLedger)} ` +
          (inLedger.length === 1
            ? `is already in the ledger (import-id ${plaidImportId(inLedger[0].transactionId)}); delete the staged row instead of submitting it again`
            : `are already in the ledger (import-id ${plaidImportId("<transactionId>")}); delete the staged rows instead of submitting them again`),
      );
    }
    if (pendingInLedger.length > 0) {
      const importIds = pendingInLedger
        .map((tx) => plaidImportId(tx.pendingTransactionId!))
        .join(", ");
      refusals.push(
        `${nameBookedRows(pendingInLedger)} ` +
          (pendingInLedger.length === 1
            ? `is the posted version of a pending charge that is already in the ledger (import-id ${importIds}); correct that entry and delete the staged row instead of submitting it`
            : `are the posted versions of pending charges that are already in the ledger (import-ids, in this order: ${importIds}); correct those entries and delete the staged rows instead of submitting them`),
      );
    }
    if (maybeBooked.length > 0) {
      const importIds = maybeBooked
        .map((tx) => plaidImportId(tx.mayRepeatTransactionId!))
        .join(", ");
      refusals.push(
        `${nameBookedRows(maybeBooked)} ` +
          (maybeBooked.length === 1
            ? `may be the same as one that the bank sent under another id, which is in the ledger or in this import (import-id ${importIds}); compare the two, and delete the staged row if they are the same`
            : `may be the same as ones that the bank sent under other ids, which are in the ledger or in this import (import-ids, in this order: ${importIds}); compare each pair, and delete the staged rows that are the same`),
      );
    }
    if (alike.length > 0) {
      // In the words above as far as a dashboard from before `possibleDuplicates`
      // reads them, which then says to compare the two.
      refusals.push(
        `${nameBookedRows(alike)} ` +
          (alike.length === 1
            ? "may be the same as one that the bank sent under another id, or that was entered by other means, which is in the ledger; compare the two, and delete the staged row if they are the same"
            : "may be the same as ones that the bank sent under other ids, or that were entered by other means, which are in the ledger; compare each pair, and delete the staged rows that are the same"),
      );
    }
    if (notChecked.length > 0) {
      // In those words again, for the same dashboard.
      refusals.push(
        `${nameBookedRows(notChecked)} ` +
          (notChecked.length === 1
            ? "may be the same as one that the bank sent under another id, or that was entered by other means: the ledger could not be checked for it, so look for it there, and delete the staged row if you find it"
            : "may be the same as ones that the bank sent under other ids, or that were entered by other means: the ledger could not be checked for them, so look for each there, and delete the staged rows that you find"),
      );
    }
    if (refusals.length === 0) return;
    const possibleDuplicates = [
      ...maybeBooked.map((tx) => {
        const earlier = inBatch.get(tx.mayRepeatTransactionId!);
        return {
          transactionId: tx.transactionId,
          importId: plaidImportId(tx.mayRepeatTransactionId!),
          // The pair has the same day, by `findRepeatedTransactions`.
          date: isoDay(tx.date),
          payee: earlier?.merchantName ?? null,
          narration: earlier?.name ?? null,
        };
      }),
      ...alike.map((tx) => {
        const { importIds, date, payee, narration } = lookalikes!.get(
          tx.transactionId,
        )!;
        return {
          transactionId: tx.transactionId,
          importId: importIds[0] ?? null,
          date,
          payee,
          narration,
        };
      }),
      // No entry is known. A dashboard from before `reason` needs a date.
      ...notChecked.map((tx) => ({
        transactionId: tx.transactionId,
        importId: null,
        date: isoDay(tx.date),
        payee: null,
        narration: null,
        reason: "NOT_CHECKED",
      })),
    ];
    throw new BadUserInputError(
      refusals.join(". "),
      undefined,
      [
        ...(synced.length + inLedger.length > 0 ? [ALREADY_IMPORTED_HINT] : []),
        ...(pendingInLedger.length > 0 ? [PENDING_ALREADY_IMPORTED_HINT] : []),
        ...(maybeBooked.length + alike.length > 0
          ? [MAY_BE_IMPORTED_HINT]
          : []),
        ...(notChecked.length > 0 ? [LEDGER_NOT_CHECKED_HINT] : []),
      ].join(" "),
      possibleDuplicates.length > 0 ? { possibleDuplicates } : undefined,
    );
  }

  async deleteTransactions(
    identity: Identity,
    ledgerId: string,
    transactionIds: string[],
    dryRun = false,
  ): Promise<PlaidDeleteResult> {
    if (transactionIds.length === 0) {
      throw new BadUserInputError("No transactions provided");
    }

    const { transactions, accounts } =
      await this.loadAuthorizedTransactionBatch(
        identity,
        AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_DELETE,
        ledgerId,
        transactionIds,
      );
    const synced = transactions.filter((tx) => tx.syncedToLedger);
    if (synced.length > 0) {
      throw new BadUserInputError(
        `${nameBookedRows(synced)} already synced to ledger and cannot be deleted`,
      );
    }

    // Ownership, ledger access and the already-synced refusal have all run, so
    // this lists exactly what the delete would remove.
    if (dryRun) {
      return {
        success: true,
        deletedCount: 0,
        dryRun: true,
        wouldDeleteCount: transactions.length,
        preview: transactions.map((tx) => ({
          transactionId: tx.transactionId,
          name: tx.name,
          amount: String(tx.amount),
        })),
      };
    }

    const internalIds = transactions.map((tx) => tx.id);
    const deleted = await this.models.plaidTransaction.deleteManyForAccounts(
      this.db,
      internalIds,
      [...accounts.keys()],
    );
    if (deleted !== internalIds.length) {
      throw new BadUserInputError("Unauthorized access to transaction");
    }

    syncLogger.info("Transactions deleted", {
      count: internalIds.length,
      ledgerId,
    });

    return {
      success: true,
      deletedCount: internalIds.length,
      message: `Deleted ${internalIds.length} transactions`,
    };
  }
}
