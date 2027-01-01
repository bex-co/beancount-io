import {
  BANK_NOT_FOUND_HINT,
  CALLER_ACCOUNT_NOT_FOUND_HINT,
  LEDGER_DELETED_WHILE_LINKING_HINT,
} from "@/shared/errors/lookup-hints";
import { HOST_DEFAULT_LIMIT } from "@/shared/host-page";
import { assertPageArgs } from "@/shared/page-info";
import { type DbExecutor } from "@/drizzle/drizzle";
import { assertBankId, assertBankIds } from "../utils/assert-bank-id";
import { assertBankLedgerAccount } from "../utils/assert-bank-account";
import { assertBankCurrency, stagedRowCurrency } from "../utils/bank-currency";
import { type IModels } from "@/foundation/models";
import { type IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import {
  BadUserInputError,
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
} from "@/shared/errors";
import { unwrapFavaResponse } from "@/foundation/fava";
import { isLedgerGone } from "@/features/ledger/operations/is-ledger-gone";
import { parseLedgerId } from "@/shared/str";
import type { Identity } from "@/server/api/identity";
import {
  assertCredentialCanAttempt,
  AUTHORIZATION_ACTIONS,
  bankConnectionResource,
  type AuthorizationAction,
  type IAuthorizationService,
} from "@/server/api/authorization";
import { logger } from "@/shared/logger";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { type IPlaidClient } from "./plaid-client";
import { PlaidSyncService } from "./plaid-sync-service";
import { PlaidWebhookService } from "./plaid-webhook-service";
import { encryptToken } from "../utils/encryption";
import {
  alreadyConnected,
  askBankError,
  bankErrorUpdate,
  bankRefusal,
  endedWithoutSignIn,
  signInUnsupported,
  stopsBank,
} from "../utils/bank-errors";
import { BankLinkUnreadableError, plaidErrorOf } from "../utils/plaid-error";
import { clearBankWarning, NO_WARNING } from "../utils/bank-warning";
import {
  markBankRepaired,
  markBankStopped,
  supersedeOlderNews,
} from "../utils/mark-bank-repaired";
import { readBankToken } from "../utils/read-bank-token";
import {
  alsoConnectedTo,
  alsoConnectedWarnings,
  rememberElsewhere,
  UNNAMED_INSTITUTION,
} from "../utils/same-bank";
import { mapToCategorizationFormat } from "../utils/plaid-mapper";
import {
  createAccount,
  reconcileAccounts,
  type RemovedPlaidAccount,
} from "../utils/reconcile-accounts";
import { LLMClient } from "@/features/llm/utils/llm-client";
import { categorizeTransactions } from "@/features/llm/utils/categorize-transactions";
import { estimateCategorizationTokens } from "@/features/llm/utils/categorize-transactions/estimate-tokens";
import { MAX_SUGGEST_TRANSACTIONS } from "@/features/llm/utils/suggest-categories-cap";
import {
  suggestAccountMapping as suggestAccountMappingWithLLM,
  type SuggestAccountMappingParams,
} from "@/features/llm/utils/suggest-account-mapping";
import { estimateAccountMappingTokens } from "@/features/llm/utils/suggest-account-mapping/estimate-tokens";
import {
  assertAssistedQuota,
  withAssistedQuota,
  type AssistedAiAllowance,
} from "@/features/llm/service/assisted-ai-quota";
import type {
  BankAccountMappingSuggestion,
  BankAccountToMap,
} from "@/features/llm/types";
import type { PlaidTransaction } from "../data/plaid-transaction-model/types";
import type { PlaidAccount } from "../data/plaid-account-model/types";
import type { PlaidItem } from "../data/plaid-item-model/types";
import type { PlaidSyncLog } from "../data/plaid-sync-log-model/types";
import type { PlaidSyncStatus } from "../types";

const itemServiceLogger = logger.child({ module: "plaid-item-service" });

/**
 * A connection's newest sync: how it ended, when (`completedAt`, else
 * `startedAt` for a log written without a completion time, as a failed sync
 * is), and how many transactions it staged.
 */
interface PlaidLastSyncResult {
  status: PlaidSyncStatus;
  timestamp: Date;
  transactionsAdded: number;
  errorMessage: string | null;
}

export interface PlaidItemResult {
  id: string;
  itemId: string;
  institutionId: string;
  institutionName: string;
  status: string;
  errorCode?: string;
  errorMessage?: string;
  /** `null` for a connection that never synced. */
  lastSync: PlaidLastSyncResult | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * What a disconnect takes beside the accounts, and where else it may end the bank
 * (w31-routine/775). Each is absent when it is not known.
 */
interface PlaidDisconnectImpact {
  /** Staged transactions that still wait for review. */
  waitingTransactions?: number;
  /** The caller's other ledgers with the same bank that the caller can read. */
  alsoConnectedTo?: string[];
}

export interface PlaidAccountResult {
  id: string;
  plaidItemId: string;
  accountId: string;
  accountName: string;
  accountType: string;
  accountSubtype?: string;
  mask?: string;
  ledgerAccount?: string;
  currency: string;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * An account plus the institution it belongs to. Used by ledger-wide pickers,
 * which need to group accounts by bank without a second query per Item.
 */
export interface PlaidAccountWithInstitutionResult extends PlaidAccountResult {
  institutionName: string;
}

export interface PlaidTransactionResult {
  id: string;
  plaidAccountId: string;
  transactionId: string;
  date: Date;
  amount: string;
  /** The one an import books the row in: its account's current setting. */
  currency: string;
  merchantName?: string;
  name: string;
  category?: string;
  isPending: boolean;
  /** The pending charge that this posted one replaces; null when Plaid names none. */
  pendingTransactionId: string | null;
  syncedToLedger: boolean;
  createdAt: Date;
  accountName: string;
  institutionName: string;
  ledgerAccount?: string;
}

/**
 * One staged row's suggested ledger account, paired with the row by its
 * Plaid `transactionId` (the staging queue can change between reads, so
 * `rowIndex` alone does not name the row on a later read). `source` is
 * `"ai"` for every row this service suggests.
 */
export interface PlaidCategorySuggestionResult {
  rowIndex: number;
  transactionId?: string | null;
  targetAccount: string;
  confidence: number;
  source: string;
  reasoning?: string;
}

export interface PlaidAccountReconcileResult {
  success: boolean;
  addedCount: number;
  removedCount: number;
  /** Set when accounts were deleted (w31-routine/776). */
  removedAccounts?: RemovedPlaidAccount[];
  /** Set only by a preview (w3-routine/m8): the diff a real reconcile would act on. */
  dryRun?: true;
  wouldAdd?: Array<{ accountId: string; accountName: string; mask?: string }>;
  wouldDelete?: Array<{
    accountId: string;
    accountName: string;
    ledgerAccount?: string;
  }>;
}

/**
 * What unlinking did, or would do.
 *
 * A `dryRun` answer is not a guess: every check the real path makes has already
 * run by the time it is produced, so what it reports is the decision the write
 * would have acted on (w3-routine/m8).
 */
export type PlaidUnlinkResult =
  | { dryRun: false; unlinked: true }
  | ({
      dryRun: true;
      wouldUnlink: true;
      institutionName: string;
      accountsSevered: number;
      accounts: Array<{
        id: string;
        accountName: string;
        ledgerAccount?: string;
      }>;
      /** The same in words, and what stays. */
      warnings: string[];
    } & PlaidDisconnectImpact);

/**
 * A page of the staging area: `limit` rows starting at page `page` (1-based).
 * With neither `page` nor `limit` every staged row comes back, which is what
 * the dashboard's Bank Sync table reads; `page` alone reads pages of
 * `HOST_DEFAULT_LIMIT` (30), matching the ledger catalog lists (w31-routine/072).
 */
export interface StagedPage {
  page?: number | null;
  limit?: number | null;
}

function pageOf<T>(rows: T[], { page, limit }: StagedPage): T[] {
  const hasPage = page !== undefined && page !== null;
  const hasLimit = limit !== undefined && limit !== null;
  if (!hasPage && !hasLimit) return rows;
  const size = hasLimit ? limit : HOST_DEFAULT_LIMIT;
  const start = ((page ?? 1) - 1) * size;
  return rows.slice(start, start + size);
}

export interface IPlaidItemService {
  getItems(identity: Identity, ledgerId: string): Promise<PlaidItemResult[]>;
  /**
   * One bank connection. With `ledgerId` (REST and MCP name it in the path)
   * the item must belong to that ledger; without it (GraphQL) the ledger is a
   * pinned credential's pin, else the caller's own item's. Either way a
   * missing or foreign item is the concealed "Bank connection not found".
   */
  getItem(
    identity: Identity,
    id: string,
    ledgerId?: string,
  ): Promise<PlaidItemResult & PlaidDisconnectImpact>;
  getAccounts(
    identity: Identity,
    itemId: string,
    ledgerId: string,
  ): Promise<PlaidAccountResult[]>;
  getAccountsForLedger(
    identity: Identity,
    ledgerId: string,
  ): Promise<PlaidAccountWithInstitutionResult[]>;
  getUnsyncedTransactions(
    identity: Identity,
    accountId: string | null | undefined,
    ledgerId: string,
    paging?: StagedPage,
  ): Promise<PlaidTransactionResult[]>;
  suggestCategories(
    identity: Identity,
    ledgerId: string,
    accountId?: string | null,
  ): Promise<PlaidCategorySuggestionResult[]>;
  suggestAccountMapping(
    identity: Identity,
    ledgerId: string,
    itemId: string,
  ): Promise<BankAccountMappingSuggestion[]>;
  createLinkToken(
    identity: Identity,
    ledgerId: string,
  ): Promise<{ linkToken: string }>;
  createUpdateModeLinkToken(
    identity: Identity,
    itemId: string,
    ledgerId: string,
    accountSelection?: boolean,
  ): Promise<{ linkToken: string }>;
  reconcileItemAccounts(
    identity: Identity,
    itemId: string,
    ledgerId: string,
    dryRun?: boolean,
  ): Promise<PlaidAccountReconcileResult>;
  /**
   * Link the bank that the user chose in Plaid's window. With `institutionId`,
   * the bank as that window named it, one that is linked to this ledger already
   * is refused before Plaid opens a second connection to it.
   */
  exchangePublicToken(
    identity: Identity,
    ledgerId: string,
    publicToken: string,
    institutionId?: string | null,
  ): Promise<PlaidItemResult>;
  updateAccountMapping(
    identity: Identity,
    accountId: string,
    ledgerAccount: string,
    ledgerId: string,
  ): Promise<boolean>;
  updateAccountCurrency(
    identity: Identity,
    accountId: string,
    currency: string,
    ledgerId: string,
  ): Promise<boolean>;
  refreshItemStatus(
    identity: Identity,
    itemId: string,
    ledgerId: string,
  ): Promise<PlaidItemResult>;
  unlinkItem(
    identity: Identity,
    itemId: string,
    ledgerId: string,
    dryRun?: boolean,
  ): Promise<PlaidUnlinkResult>;
}

/** A bank that is being linked. */
interface BankLink {
  userId: string;
  ledgerId: string;
  ledgerRepoId: number;
  /** Plaid's own ID of it. */
  itemId: string;
  /** As Plaid gave it, not sealed. */
  accessToken: string;
}

const accountGone = (userId: string) =>
  new NotFoundError("User", userId, CALLER_ACCOUNT_NOT_FOUND_HINT);
const ledgerGone = (ledgerId: string) =>
  new NotFoundError("Ledger", ledgerId, LEDGER_DELETED_WHILE_LINKING_HINT);
/** The bank of `institutionId` that a ledger has among `banks`. */
const linkedBank = (
  banks: PlaidItem[],
  ledgerRepoId: number,
  institutionId: string | null,
) =>
  banks.find(
    (bank) =>
      bank.institutionId === institutionId &&
      bank.ledgerRepoId === ledgerRepoId,
  );

export class PlaidItemService implements IPlaidItemService {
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
    // Bank Sync's three model calls are held against the caller's AI
    // allowance like Smart Import's (ADR 0011 D4).
    private readonly aiAllowance: AssistedAiAllowance,
  ) {}

  /**
   * Connection rows as every surface returns them, each with its newest sync
   * log (w31-routine/m1). One query for the whole list, so GraphQL's `lastSync`, the
   * REST and MCP rows, and `listBankConnections` read one value.
   */
  private async toItemResults(
    items: readonly PlaidItem[],
  ): Promise<PlaidItemResult[]> {
    if (items.length === 0) return [];
    const logs = await this.models.plaidSyncLog.getLatestByItemIds(
      this.db,
      items.map((item) => item.id),
    );
    return items.map((item) => toItemResult(item, logs.get(item.id)));
  }

  // One client per service so provider wiring changes have a single seam.
  // Construction never throws, configured or not (ADR 0011).
  private readonly llmClient = new LLMClient();

  private async authorizeBankAction(
    identity: Identity,
    action: AuthorizationAction,
    ledgerId: string,
    plaidItemIds: string | readonly string[] = [],
  ): Promise<{ ledgerRepoId: number }> {
    // The id reaches the policy evaluator and Postgres, neither of which can
    // hold U+0000, and an empty one would authorize as the whole ledger's bank
    // resource; refuse both as the caller's mistake (w23-routine/218, w1/189).
    assertBankIds([plaidItemIds].flat(), "itemId");
    await this.authorization.authorizeOrThrow({
      principal: identity,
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
      itemServiceLogger.error("Authorized bank ledger source unavailable", {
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
      itemServiceLogger.error("Bank ledger binding source unavailable", {
        ledgerRepoId,
        error: summarizeHttpError(error),
      });
      throw new ServiceUnavailableError("Bank ledger source");
    }
  }

  /**
   * One bank account, under the ledger the route names (w23-routine/024).
   *
   * The action is authorized against the ledger before any lookup, so a
   * credential without bank authority is FORBIDDEN whether or not the id
   * exists. A missing account, or one on another ledger or user, then answers
   * the same concealed "Bank connection not found" — the answer must not say
   * which ids exist. These used to look the account up first and answer
   * BAD_USER_INPUT "Account not found", sending an agent to fix an argument
   * when what it lacked was a scope.
   */
  private async authorizedAccount(
    identity: Identity,
    action: AuthorizationAction,
    ledgerId: string,
    accountId: string,
  ): Promise<{ account: PlaidAccount; item: PlaidItem; ledgerRepoId: number }> {
    assertBankId(accountId, "accountId");
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      action,
      ledgerId,
    );
    const account = await this.models.plaidAccount.getById(this.db, accountId);
    const item = account
      ? await this.models.plaidItem.getById(this.db, account.plaidItemId)
      : null;
    if (
      !account ||
      !item ||
      item.userId !== identity.userId ||
      item.ledgerRepoId !== ledgerRepoId
    ) {
      throw new NotFoundError(
        "Bank connection",
        undefined,
        BANK_NOT_FOUND_HINT,
      );
    }
    // The item-bound decision as well, so the PDP verifies the chain and the
    // audit record names the connection acted on.
    await this.authorizeBankAction(
      identity,
      action,
      ledgerId,
      account.plaidItemId,
    );
    return { account, item, ledgerRepoId };
  }

  /**
   * The ledger of one of the caller's own connections, for a read that names
   * none. A credential that could read no connection is refused before the
   * lookup, and another user's connection is missing to this caller, exactly
   * as an id that names nothing is.
   */
  private async ownItemLedgerId(
    identity: Identity,
    id: string,
  ): Promise<string> {
    assertCredentialCanAttempt(
      identity,
      AUTHORIZATION_ACTIONS.BANK_CONNECTION_READ,
    );
    const item = await this.models.plaidItem.getById(this.db, id);
    if (!item || item.userId !== identity.userId) {
      throw new NotFoundError(
        "Bank connection",
        undefined,
        BANK_NOT_FOUND_HINT,
      );
    }
    return this.resolveLedgerId(item.ledgerRepoId);
  }

  async getItems(
    identity: Identity,
    ledgerId: string,
  ): Promise<PlaidItemResult[]> {
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_CONNECTIONS_LIST,
      ledgerId,
    );
    const items = await this.models.plaidItem.getByLedgerRepoIdAndUserId(
      this.db,
      ledgerRepoId,
      identity.userId,
    );
    return this.toItemResults(items);
  }

  async getItem(
    identity: Identity,
    id: string,
    ledgerId?: string,
  ): Promise<PlaidItemResult & PlaidDisconnectImpact> {
    // Authorization runs before any lookup when the path names the ledger, so
    // a credential without bank authority is refused the same way whether or
    // not the id exists (w23-routine/004). GraphQL names none, so a pinned
    // credential is authorized against its pin the same way, and an unpinned
    // one is checked by itself before its item's ledger is looked up.
    assertBankId(id, "itemId");
    const targetLedgerId =
      ledgerId ??
      identity.ledgerScope ??
      (await this.ownItemLedgerId(identity, id));
    // The PDP checks the item belongs to the caller and to this ledger, and
    // conceals a mismatch as "Bank connection not found".
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_CONNECTION_READ,
      targetLedgerId,
      id,
    );
    const item = await this.models.plaidItem.getById(this.db, id);
    if (
      !item ||
      item.userId !== identity.userId ||
      item.ledgerRepoId !== ledgerRepoId
    ) {
      throw new NotFoundError(
        "Bank connection",
        undefined,
        BANK_NOT_FOUND_HINT,
      );
    }
    const [result] = await this.toItemResults([item]);
    return { ...result, ...(await this.disconnectImpact(identity, item)) };
  }

  async getAccounts(
    identity: Identity,
    itemId: string,
    ledgerId: string,
  ): Promise<PlaidAccountResult[]> {
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_READ,
      ledgerId,
      itemId,
    );
    const item = await this.models.plaidItem.getById(this.db, itemId);
    if (!item) {
      throw new BadUserInputError("Item not found");
    }
    if (item.userId !== identity.userId || item.ledgerRepoId !== ledgerRepoId) {
      throw new BadUserInputError("Unauthorized access to Item");
    }
    const accounts = await this.models.plaidAccount.getByItemId(
      this.db,
      itemId,
    );
    return accounts.map(toAccountResult);
  }

  /**
   * Every account in the ledger, each carrying its institution name.
   *
   * Deliberately backed by the same user-and-ledger-bound account query that
   * `getUnsyncedTransactionsForScope` uses for its ledger-wide branch, so an
   * account can never show up in the review queue while being missing from a
   * picker built off this query.
   */
  async getAccountsForLedger(
    identity: Identity,
    ledgerId: string,
  ): Promise<PlaidAccountWithInstitutionResult[]> {
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_READ,
      ledgerId,
    );
    const accounts =
      await this.models.plaidAccount.getEnabledByLedgerRepoIdAndUserId(
        this.db,
        ledgerRepoId,
        identity.userId,
      );
    return accounts.map((account) => ({
      ...toAccountResult(account),
      institutionName: account.institutionName,
    }));
  }

  /** Shared by getUnsyncedTransactions/suggestCategories so both see the same
   * transaction order for a given scope; a suggestion's `rowIndex` is a
   * position in this read, and its `transactionId` names the row outright. */
  private async getUnsyncedTransactionsForScope(
    identity: Identity,
    ledgerId: string,
    action: AuthorizationAction,
    accountId?: string | null,
  ): Promise<{
    transactions: PlaidTransaction[];
    accountsById: Map<string, PlaidAccount & { institutionName: string }>;
  }> {
    if (accountId !== undefined && accountId !== null) {
      const { account, item } = await this.authorizedAccount(
        identity,
        action,
        ledgerId,
        accountId,
      );
      const transactions =
        await this.models.plaidTransaction.getUnsyncedByAccountId(
          this.db,
          accountId,
        );
      return {
        transactions,
        accountsById: new Map([
          [account.id, { ...account, institutionName: item.institutionName }],
        ]),
      };
    }

    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      action,
      ledgerId,
    );
    const accounts =
      await this.models.plaidAccount.getEnabledByLedgerRepoIdAndUserId(
        this.db,
        ledgerRepoId,
        identity.userId,
      );
    const transactions =
      await this.models.plaidTransaction.getUnsyncedByAccountIds(
        this.db,
        accounts.map((a) => a.id),
      );
    return {
      transactions,
      accountsById: new Map(accounts.map((account) => [account.id, account])),
    };
  }

  private async getOpenLedgerAccounts(
    ledgerId: string,
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
  ): Promise<string[]> {
    const { userId } = identity;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const accounts = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerAccounts(ledgerOwner, ledgerName),
      "fetch ledger accounts",
    );
    return Object.entries(accounts ?? {})
      .filter(([, data]) => data.close_date == null)
      .map(([account]) => account);
  }

  /** Whether the ledger has a Beancount plugin that auto-declares accounts —
   * only then may the LLM suggest a brand-new account instead of being
   * restricted to the user's existing accounts. Mirrors the check in
   * `LLMService` (`categorizeTransactions`'s `autoAccounts` flag). */
  private async getAutoAccountsEnabled(
    ledgerId: string,
    identity: Identity,
    ledgerOwner: string,
    ledgerName: string,
  ): Promise<boolean> {
    const { userId } = identity;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const ledgerPlugins = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerPlugins(ledgerOwner, ledgerName),
      "fetch ledger plugins",
    );
    const autoAccountsPlugins = [
      "beancount.plugins.auto_accounts",
      "beancount.plugins.auto",
    ];
    return autoAccountsPlugins.some((plugin) => ledgerPlugins.includes(plugin));
  }

  async getUnsyncedTransactions(
    identity: Identity,
    accountId: string | null | undefined,
    ledgerId: string,
    paging: StagedPage = {},
  ): Promise<PlaidTransactionResult[]> {
    assertPageArgs(paging);
    const { transactions, accountsById } =
      await this.getUnsyncedTransactionsForScope(
        identity,
        ledgerId,
        AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_READ,
        accountId,
      );

    return pageOf(transactions, paging).map((tx) => {
      const account = accountsById.get(tx.plaidAccountId);
      return {
        id: tx.id,
        plaidAccountId: tx.plaidAccountId,
        transactionId: tx.transactionId,
        date: tx.date,
        amount: tx.amount,
        currency: stagedRowCurrency(tx, accountsById),
        merchantName: tx.merchantName,
        name: tx.name,
        category: tx.category,
        isPending: tx.isPending,
        pendingTransactionId: tx.pendingTransactionId ?? null,
        syncedToLedger: tx.syncedToLedger,
        createdAt: tx.createdAt,
        accountName: account?.accountName ?? "",
        institutionName: account?.institutionName ?? "",
        ledgerAccount: account?.ledgerAccount,
      };
    });
  }

  async suggestCategories(
    identity: Identity,
    ledgerId: string,
    accountId?: string | null,
  ): Promise<PlaidCategorySuggestionResult[]> {
    const { userId } = identity;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    const { transactions } = await this.getUnsyncedTransactionsForScope(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.BANK_TRANSACTION_CATEGORIES_SUGGEST,
      accountId,
    );

    if (transactions.length === 0) {
      return [];
    }
    await assertAssistedQuota(this.aiAllowance, userId);

    const rows = mapToCategorizationFormat(transactions);
    const existingAccounts = await this.getOpenLedgerAccounts(
      ledgerId,
      identity,
      ledgerOwner,
      ledgerName,
    );

    itemServiceLogger.info("AI categorization requested", {
      userId,
      ledgerId,
      accountId,
      transactionsCount: rows.length,
    });

    // One prompt per MAX_SUGGEST_TRANSACTIONS rows, in turn, each held against
    // the allowance and settled on its own: a first sync's thousands of rows
    // are not one oversized prompt, and a spent allowance stops the next batch.
    const suggestions: PlaidCategorySuggestionResult[] = [];
    for (
      let start = 0;
      start < rows.length;
      start += MAX_SUGGEST_TRANSACTIONS
    ) {
      const end = Math.min(start + MAX_SUGGEST_TRANSACTIONS, rows.length);
      const request = {
        transactions: rows.slice(start, end),
        existingAccounts,
        autoAccounts: false,
      };
      const result = await withAssistedQuota(
        this.aiAllowance,
        userId,
        {
          surface: "bankSuggestCategories",
          llmClient: this.llmClient,
          estimatedTokens: estimateCategorizationTokens(request),
        },
        (llmClient) => categorizeTransactions(llmClient, request),
      );
      for (const suggestion of result.suggestions) {
        // `rowIndex` counts the rows read above, so the server pairs it with
        // its transaction now; one outside this batch names no row it sent.
        const { rowIndex } = suggestion;
        if (!Number.isInteger(rowIndex) || rowIndex < start || rowIndex >= end)
          continue;
        suggestions.push({
          ...suggestion,
          transactionId: transactions[rowIndex].transactionId,
          source: "ai" as const,
        });
      }
    }

    itemServiceLogger.info("AI categorization completed", {
      userId,
      accountId,
      suggestionsCount: suggestions.length,
    });

    return suggestions;
  }

  async suggestAccountMapping(
    identity: Identity,
    ledgerId: string,
    itemId: string,
  ): Promise<BankAccountMappingSuggestion[]> {
    const { userId } = identity;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_ACCOUNT_MAPPING_SUGGEST,
      ledgerId,
      itemId,
    );
    const item = await this.models.plaidItem.getById(this.db, itemId);
    if (!item) {
      throw new BadUserInputError("Item not found");
    }
    if (item.userId !== identity.userId || item.ledgerRepoId !== ledgerRepoId) {
      throw new BadUserInputError("Unauthorized access to Item");
    }

    const accounts = await this.models.plaidAccount.getByItemId(
      this.db,
      itemId,
    );
    const unmappedAccounts = accounts.filter((a) => !a.ledgerAccount);
    if (unmappedAccounts.length === 0) {
      return [];
    }
    await assertAssistedQuota(this.aiAllowance, userId);

    const existingAccounts = await this.getOpenLedgerAccounts(
      ledgerId,
      identity,
      ledgerOwner,
      ledgerName,
    );
    const autoAccounts = await this.getAutoAccountsEnabled(
      ledgerId,
      identity,
      ledgerOwner,
      ledgerName,
    );

    itemServiceLogger.info("AI account mapping suggestion requested", {
      userId,
      ledgerId,
      itemId,
    });

    const { suggestions } = await this.mapAccountsWithLLM(userId, {
      institutionName: item.institutionName,
      accounts: unmappedAccounts.map(toAccountToMap),
      existingAccounts,
      autoAccounts,
    });

    itemServiceLogger.info("AI account mapping suggestion completed", {
      userId,
      itemId,
      suggestionsCount: suggestions.length,
    });

    return suggestions;
  }

  async createLinkToken(
    identity: Identity,
    ledgerId: string,
  ): Promise<{ linkToken: string }> {
    const { userId } = identity;
    await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_LINK_CREATE,
      ledgerId,
    );
    const linkToken = await this.plaidClient.createLinkToken(userId);
    itemServiceLogger.info("Link token created", { userId });
    return { linkToken };
  }

  /**
   * The token a bank action calls Plaid with. One that cannot be read is
   * logged as an error: the caller gets a 400, but the server is at fault.
   */
  private bankToken(item: PlaidItem): string {
    try {
      return readBankToken(item);
    } catch (err) {
      itemServiceLogger.error("Stored bank token cannot be read", {
        itemId: item.id,
        error: summarizeHttpError(err),
      });
      throw err;
    }
  }

  async createUpdateModeLinkToken(
    identity: Identity,
    itemId: string,
    ledgerId: string,
    accountSelection?: boolean,
  ): Promise<{ linkToken: string }> {
    const { userId } = identity;
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_LINK_UPDATE,
      ledgerId,
      itemId,
    );
    const item = await this.models.plaidItem.getById(this.db, itemId);
    if (
      !item ||
      item.userId !== identity.userId ||
      item.ledgerRepoId !== ledgerRepoId
    ) {
      throw new BadUserInputError("Unauthorized access to Item");
    }
    const accessToken = this.bankToken(item);
    // Plaid: what gives access to the accounts again is choosing them again.
    const accountSelectionEnabled =
      !!accountSelection || item.errorCode === "NO_ACCOUNTS";
    let linkToken: string;
    try {
      linkToken = await this.plaidClient.createUpdateModeLinkToken(
        userId,
        accessToken,
        { accountSelectionEnabled },
      );
    } catch (error) {
      const ended = endedWithoutSignIn(error);
      const refused = ended ? bankRefusal(ended) : signInUnsupported(error);
      if (!refused) throw error;
      itemServiceLogger.warn("Plaid lets nobody sign in to a bank again", {
        userId,
        itemId,
        error: summarizeHttpError(error),
      });
      if (ended)
        await this.models.plaidItem.updateForBinding(
          this.db,
          itemId,
          { userId, ledgerRepoId },
          ended,
        );
      throw refused;
    }
    itemServiceLogger.info("Update mode link token created", {
      userId,
      itemId,
      status: item.status,
      accountSelection: accountSelectionEnabled,
    });
    return { linkToken };
  }

  /**
   * Re-read the accounts Plaid shares for an Item and reconcile them against
   * what we store: create rows for newly shared accounts, delete rows for
   * accounts Plaid no longer shares.
   *
   * Deletion cascades to the account's `plaid_transactions` rows, which is
   * irreversible — so this must only ever run immediately after the user has
   * completed a Plaid Link update-mode session. That Account Select pane is the
   * user's explicit confirmation of which accounts they want; never call this
   * from a webhook, a cron job, or any other unattended path.
   */
  async reconcileItemAccounts(
    identity: Identity,
    itemId: string,
    ledgerId: string,
    dryRun = false,
  ): Promise<PlaidAccountReconcileResult> {
    const { userId } = identity;
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_RECONCILE,
      ledgerId,
      itemId,
    );
    const item = await this.models.plaidItem.getById(this.db, itemId);
    if (
      !item ||
      item.userId !== identity.userId ||
      item.ledgerRepoId !== ledgerRepoId
    ) {
      throw new BadUserInputError("Unauthorized access to Item");
    }

    const accessToken = this.bankToken(item);
    const askedAt = new Date();

    let result;
    try {
      result = await reconcileAccounts(
        {
          plaidClient: this.plaidClient,
          models: this.models,
          db: this.db,
        },
        { itemId, accessToken, allowDeletes: true, dryRun },
      );
    } catch (err) {
      if (err instanceof BadUserInputError) {
        throw err;
      }
      // Plaid rejects /accounts/get with ITEM_LOGIN_REQUIRED on a broken Item.
      // Surface something actionable instead of a 500.
      itemServiceLogger.warn("Failed to reconcile accounts", {
        userId,
        itemId,
        error: summarizeHttpError(err),
      });
      const error = plaidErrorOf(err);
      if (error && stopsBank(error)) throw bankRefusal(bankErrorUpdate(error));
      throw new BadUserInputError(
        "Could not read accounts from your bank. Reconnect this bank and try again.",
      );
    }

    itemServiceLogger.info("Plaid accounts reconciled", {
      userId,
      itemId,
      addedCount: result.addedAccounts.length,
      removedCount: result.removedCount,
    });

    // Best-effort, and deliberately outside the write transaction — a slow or
    // failing LLM call must not hold a lock or fail the reconcile.
    if (result.addedAccounts.length > 0) {
      await this.autoMapAccounts(
        identity,
        ledgerId,
        itemId,
        item.institutionName,
        result.addedAccounts,
      );
    }

    // The dashboard's Reconnect ends with this call and then reads the bank
    // again. With the accounts stored, what the bank missed can come in first.
    if (!dryRun) {
      await supersedeOlderNews(this.db, item, { askedAt, renewed: true });
      await clearBankWarning({ models: this.models, db: this.db }, item);
      await this.syncRepairedBank(item);
    }

    return {
      success: true,
      addedCount: result.addedAccounts.length,
      removedCount: result.removedCount,
      ...(result.removedAccounts
        ? { removedAccounts: result.removedAccounts }
        : {}),
      // Present only on a preview. `addedAccounts` is empty then, which is also
      // why the LLM auto-mapping above cannot fire on a dry run.
      ...(result.dryRun
        ? {
            dryRun: true as const,
            wouldAdd: result.wouldAdd,
            wouldDelete: result.wouldDelete,
          }
        : {}),
    };
  }

  /** Runs the sync that `markBankRepaired` queued, when it still waits. */
  private syncRepairedBank(item: PlaidItem): Promise<void> {
    const { plaidClient, favaClientFactory, models, db, authorization } = this;
    return new PlaidWebhookService(
      models,
      db,
      new PlaidSyncService(
        plaidClient,
        favaClientFactory,
        models,
        db,
        authorization,
      ),
      favaClientFactory,
      authorization,
    ).syncRepairedBank(item.itemId);
  }

  /** One account-mapping model call, held against the caller's AI allowance. */
  private mapAccountsWithLLM(
    userId: string,
    params: SuggestAccountMappingParams,
  ) {
    return withAssistedQuota(
      this.aiAllowance,
      userId,
      {
        surface: "bankAccountMapping",
        llmClient: this.llmClient,
        estimatedTokens: estimateAccountMappingTokens(params),
      },
      (llmClient) => suggestAccountMappingWithLLM(llmClient, params),
    );
  }

  /**
   * Ask the LLM for a ledger account per newly discovered Plaid account and
   * persist whatever it returns. Never throws — accounts simply stay unmapped
   * and the user maps them by hand.
   */
  private async autoMapAccounts(
    identity: Identity,
    ledgerId: string,
    itemId: string,
    institutionName: string,
    accounts: PlaidAccount[],
  ): Promise<void> {
    const { userId } = identity;
    try {
      await this.authorization.authorizeOrThrow({
        principal: identity,
        action: AUTHORIZATION_ACTIONS.BANK_ACCOUNT_MAPPING_SUGGEST,
        resource: bankConnectionResource(ledgerId, itemId),
      });
      // A spent allowance is refused here and caught below like any other
      // failure: the accounts stay unmapped for the user to map by hand.
      await assertAssistedQuota(this.aiAllowance, userId);
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const existingAccounts = await this.getOpenLedgerAccounts(
        ledgerId,
        identity,
        ledgerOwner,
        ledgerName,
      );
      const autoAccounts = await this.getAutoAccountsEnabled(
        ledgerId,
        identity,
        ledgerOwner,
        ledgerName,
      );

      itemServiceLogger.info("AI account mapping suggestion requested", {
        userId,
        itemId,
      });

      const { suggestions } = await this.mapAccountsWithLLM(userId, {
        institutionName,
        accounts: accounts.map(toAccountToMap),
        existingAccounts,
        autoAccounts,
      });

      for (const suggestion of suggestions) {
        await this.models.plaidAccount.updateForItem(
          this.db,
          suggestion.accountId,
          itemId,
          { ledgerAccount: suggestion.suggestedAccount },
        );
      }

      itemServiceLogger.info("AI account mapping suggestion completed", {
        userId,
        itemId,
        suggestionsCount: suggestions.length,
      });
    } catch (err) {
      itemServiceLogger.warn(
        "Failed to auto-suggest account mapping, accounts remain unmapped",
        { itemId, error: summarizeHttpError(err) },
      );
    }
  }

  async exchangePublicToken(
    identity: Identity,
    ledgerId: string,
    publicToken: string,
    institutionId?: string | null,
  ): Promise<PlaidItemResult> {
    const { userId } = identity;
    // Checked before burning the (one-time-use) publicToken with Plaid, so a
    // rejected request doesn't waste it.
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_LINK_EXCHANGE,
      ledgerId,
    );

    const banks = await this.models.plaidItem.getByUserId(this.db, userId);
    // Plaid opens no connection for a token that is never exchanged.
    const duplicate =
      institutionId && linkedBank(banks, ledgerRepoId, institutionId);
    if (duplicate) throw alreadyConnected(duplicate);

    const { accessToken, itemId } =
      await this.plaidClient.exchangePublicToken(publicToken);
    const link = { userId, ledgerId, ledgerRepoId, itemId, accessToken };

    let itemDetails;
    try {
      itemDetails = await this.plaidClient.getItem(accessToken);
    } catch (error) {
      void this.endUnlinked(link, institutionId, banks);
      throw error;
    }

    let institutionName = "Unknown";
    if (itemDetails.institutionId) {
      try {
        const institution = await this.plaidClient.getInstitution(
          itemDetails.institutionId,
        );
        institutionName = institution.name;
      } catch (err) {
        itemServiceLogger.warn("Failed to get institution name", {
          institutionId: itemDetails.institutionId,
          error: summarizeHttpError(err),
        });
      }
    }

    const item = await this.storeBank(
      link,
      { institutionId: itemDetails.institutionId, institutionName },
      banks,
    );
    if (!item) {
      await this.endLink(link);
      throw accountGone(userId);
    }
    // Asked once the bank is stored, and not before: a clean-up begins when the
    // ledger is gone. So it sees this bank, or the ledger is gone by now.
    const { institutionId: linkedInstitution } = itemDetails;
    if (await this.isLedgerOfLinkGone(link)) {
      await this.undoLink(link, linkedInstitution, item.id);
      throw ledgerGone(ledgerId);
    }

    try {
      await this.linkAccounts(identity, ledgerId, item, accessToken);
    } finally {
      // Also after a failure, which a deletion may have caused.
      await this.assertStillLinked(link, linkedInstitution, item.id);
    }

    // A webhook sync can already have logged against the new row while the
    // accounts were mapped, so read it like every other row.
    const [result] = await this.toItemResults([item]);
    return result;
  }

  /**
   * Insert a bank that Plaid has connected, or end it there. Null when its user
   * has no account any more. `banks` are those that the user had before.
   */
  private async storeBank(
    link: BankLink,
    institution: { institutionId: string | null; institutionName: string },
    banks: PlaidItem[],
  ): Promise<PlaidItem | null> {
    const { userId, ledgerRepoId, itemId, accessToken } = link;
    const { institutionId, institutionName } = institution;
    let isInserted = false;
    try {
      return await this.db.transaction(async (tx) => {
        // The deletion of the user's account waits for this bank and ends it, or
        // it came first and the user is gone.
        const existingItems = await this.models.plaidItem.getByUserId(
          tx,
          userId,
          { lockUser: true },
        );
        if (!existingItems) return null;
        const existingActiveItem = linkedBank(
          existingItems,
          ledgerRepoId,
          institutionId,
        );
        if (existingActiveItem) {
          // It stays connected at Plaid: see `endUnlinked`.
          itemServiceLogger.warn(
            "Attempted to create duplicate institution connection",
            {
              userId,
              ledgerRepoId,
              institutionId,
              institutionName,
              existingItemId: existingActiveItem.id,
              plaidItemId: itemId,
            },
          );
          throw alreadyConnected(existingActiveItem);
        }

        const item = await this.models.plaidItem.create(tx, {
          userId,
          ledgerRepoId,
          itemId,
          accessToken: encryptToken(accessToken),
          institutionId: institutionId || UNNAMED_INSTITUTION,
          institutionName,
        });
        isInserted = true;
        return item;
      });
    } catch (error) {
      if (isInserted) {
        // Only the commit failed, and the database may have done it all the same.
        itemServiceLogger.warn(
          "Could not tell whether a new bank was stored; it may be stored, and if not, it stays connected at Plaid",
          {
            userId,
            ledgerRepoId,
            plaidItemId: itemId,
            error: summarizeHttpError(error),
          },
        );
      } else if (!(error instanceof ConflictError)) {
        void this.endUnlinked(link, institutionId, banks);
      }
      throw error;
    }
  }

  /** Store the accounts of a bank that was just linked, and map them. */
  private async linkAccounts(
    identity: Identity,
    ledgerId: string,
    item: PlaidItem,
    accessToken: string,
  ): Promise<void> {
    const accounts = await this.plaidClient.getAccounts(accessToken);
    const createdAccounts = [];
    for (const account of accounts) {
      // A sync that Plaid's first notification started can have stored it
      // already, and the bank is linked all the same (w31-routine/756).
      const stored =
        (await createAccount(this.db, this.models, item.id, account)) ??
        (await this.models.plaidAccount.getByItemId(this.db, item.id)).find(
          ({ accountId }) => accountId === account.accountId,
        );
      if (stored) createdAccounts.push(stored);
    }

    itemServiceLogger.info("Plaid Item created", {
      userId: identity.userId,
      itemId: item.itemId,
      institutionName: item.institutionName,
      accountsCount: accounts.length,
    });

    if (createdAccounts.length > 0) {
      await this.autoMapAccounts(
        identity,
        ledgerId,
        item.id,
        item.institutionName,
        createdAccounts,
      );
    }
  }

  /**
   * Refuse a link whose row was deleted before it was finished. Whoever deleted
   * it may not have seen it, and then did not end the bank: this ends it.
   */
  private async assertStillLinked(
    link: BankLink,
    institutionId: string | null,
    rowId: string,
  ): Promise<void> {
    if ((await this.models.plaidItem.getById(this.db, rowId)) !== null) return;
    await this.undoLink(link, institutionId);
    if (!(await this.models.user.getById(this.db, link.userId)))
      throw accountGone(link.userId);
    if (await this.isLedgerOfLinkGone(link)) throw ledgerGone(link.ledgerId);
    throw new NotFoundError("Bank connection", undefined, BANK_NOT_FOUND_HINT);
  }

  /** False also when nobody can say: the bank may be fine, and stays. */
  private async isLedgerOfLinkGone({
    ledgerId,
    ledgerRepoId,
    itemId,
  }: BankLink): Promise<boolean> {
    try {
      return await isLedgerGone(
        this.favaClientFactory.getAdminClient(),
        ledgerRepoId,
      );
    } catch (error) {
      itemServiceLogger.warn(
        "Could not tell whether the ledger of a new bank is still there; if it was just deleted, the bank stays behind",
        {
          ledgerId,
          ledgerRepoId,
          plaidItemId: itemId,
          error: summarizeHttpError(error),
        },
      );
      return false;
    }
  }

  /**
   * End a connection that Plaid opened for a bank that was then not linked. Its
   * user does not wait for that.
   *
   * It stays when the user has the same bank linked already, or may have. At
   * Capital One, Bank of America, US Bank, USAA and Citi, ending one connection
   * "will also remove your app" at the bank, and Plaid does not say that another
   * connection goes on working after that.
   *
   * @see https://plaid.com/documents/oauth-institution-ux.pdf ("Removing items")
   */
  private async endUnlinked(
    link: BankLink,
    institutionId: string | null | undefined,
    banks: PlaidItem[],
  ): Promise<void> {
    const mayShareAccess = banks.some(
      (bank) => !institutionId || bank.institutionId === institutionId,
    );
    if (!mayShareAccess) return this.endLink(link);
    itemServiceLogger.warn(
      "A bank that was not linked stays connected at Plaid: ending it could cut off another connection of its user",
      {
        userId: link.userId,
        ledgerRepoId: link.ledgerRepoId,
        institutionId,
        plaidItemId: link.itemId,
      },
    );
  }

  /**
   * Take back a bank whose ledger or account was deleted while it was linked: end
   * it, by the rule of `endUnlinked`, and then delete its row, if it has one. Never
   * throws: its user is to read why it was not linked.
   *
   * The user's other banks are read now. With a deleted account they are gone too,
   * and nothing keeps this one.
   */
  private async undoLink(
    link: BankLink,
    institutionId: string | null,
    rowId?: string,
  ): Promise<void> {
    const { userId, ledgerRepoId, itemId: plaidItemId } = link;
    const context = { userId, ledgerRepoId, plaidItemId };
    try {
      const banks = await this.models.plaidItem.getByUserId(this.db, userId);
      await this.endUnlinked(
        link,
        institutionId,
        banks.filter(({ itemId }) => itemId !== plaidItemId),
      );
    } catch (error) {
      itemServiceLogger.warn(
        "A bank that was not linked stays connected at Plaid: its user's other banks could not be read",
        { ...context, error: summarizeHttpError(error) },
      );
    }
    if (!rowId) return;
    try {
      await this.models.plaidItem.deleteForBinding(this.db, rowId, {
        userId,
        ledgerRepoId,
      });
    } catch (error) {
      itemServiceLogger.error(
        "Failed to delete a bank whose ledger was deleted while it was linked; its row stays",
        { ...context, itemId: rowId, error: summarizeHttpError(error) },
      );
    }
  }

  /** End a bank at Plaid that was not linked. Never throws. */
  private async endLink(link: BankLink): Promise<void> {
    const { userId, ledgerRepoId, itemId: plaidItemId, accessToken } = link;
    try {
      await this.plaidClient.removeItem(accessToken);
    } catch (error) {
      itemServiceLogger.warn(
        "Failed to remove a bank that was not linked from Plaid; it may still be connected there",
        {
          userId,
          ledgerRepoId,
          plaidItemId,
          error: summarizeHttpError(error),
        },
      );
    }
  }

  async updateAccountMapping(
    identity: Identity,
    accountId: string,
    ledgerAccount: string,
    ledgerId: string,
  ): Promise<boolean> {
    assertBankLedgerAccount(ledgerAccount);
    const { item } = await this.authorizedAccount(
      identity,
      AUTHORIZATION_ACTIONS.BANK_ACCOUNT_MAPPING_UPDATE,
      ledgerId,
      accountId,
    );
    const updated = await this.models.plaidAccount.updateForItem(
      this.db,
      accountId,
      item.id,
      { ledgerAccount },
    );
    if (!updated)
      throw new NotFoundError(
        "Bank connection",
        undefined,
        BANK_NOT_FOUND_HINT,
      );
    itemServiceLogger.info("Account mapping updated", {
      identity,
      accountId,
      ledgerAccount,
    });
    return true;
  }

  async updateAccountCurrency(
    identity: Identity,
    accountId: string,
    currency: string,
    ledgerId: string,
  ): Promise<boolean> {
    assertBankCurrency(currency);
    const { item } = await this.authorizedAccount(
      identity,
      AUTHORIZATION_ACTIONS.BANK_ACCOUNT_CURRENCY_UPDATE,
      ledgerId,
      accountId,
    );
    const updated = await this.models.plaidAccount.updateForItem(
      this.db,
      accountId,
      item.id,
      { currency },
    );
    if (!updated)
      throw new NotFoundError(
        "Bank connection",
        undefined,
        BANK_NOT_FOUND_HINT,
      );
    itemServiceLogger.info("Account currency updated", {
      identity,
      accountId,
      currency,
    });
    return true;
  }

  async refreshItemStatus(
    identity: Identity,
    itemId: string,
    ledgerId: string,
  ): Promise<PlaidItemResult> {
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_CONNECTION_STATUS_REFRESH,
      ledgerId,
      itemId,
    );
    const item = await this.models.plaidItem.getById(this.db, itemId);
    if (
      !item ||
      item.userId !== identity.userId ||
      item.ledgerRepoId !== ledgerRepoId
    ) {
      throw new BadUserInputError("Unauthorized access to Item");
    }
    const accessToken = this.bankToken(item);
    const askedAt = new Date();
    const error = await askBankError(this.plaidClient, accessToken);
    if (!error)
      await supersedeOlderNews(this.db, item, { askedAt, renewed: false });

    if (!error && item.status !== "active") {
      await markBankRepaired({ models: this.models, db: this.db }, item);
    } else {
      const updated = error
        ? await markBankStopped(
            { models: this.models, db: this.db },
            item,
            error,
          )
        : await this.models.plaidItem.updateForBinding(
            this.db,
            itemId,
            { userId: identity.userId, ledgerRepoId },
            // Plaid names no error for a bank whose access is about to end.
            { status: "active", ...NO_WARNING, keepWarning: true },
          );
      if (!updated) throw new BadUserInputError("Unauthorized access to Item");
    }

    itemServiceLogger.info("Item status refreshed from Plaid", {
      identity,
      itemId,
      oldStatus: item.status,
      error,
    });

    const updatedItem = await this.models.plaidItem.getById(this.db, itemId);
    if (!updatedItem) {
      throw new BadUserInputError("Failed to fetch updated item");
    }
    const [result] = await this.toItemResults([updatedItem]);
    return result;
  }

  /** What cannot be read is undefined: the rest is told all the same. */
  private async disconnectImpact(
    identity: Identity,
    item: PlaidItem,
  ): Promise<PlaidDisconnectImpact> {
    const { models, db, favaClientFactory, authorization } = this;
    let waitingTransactions: number | undefined;
    try {
      waitingTransactions = await models.plaidTransaction.countUnsyncedByItemId(
        db,
        item.id,
      );
    } catch (error) {
      itemServiceLogger.error("Could not count a bank's staged transactions", {
        itemId: item.id,
        error: summarizeHttpError(error),
      });
    }
    return {
      waitingTransactions,
      alsoConnectedTo: await alsoConnectedTo(
        { models, db, favaClientFactory, authorization },
        identity,
        item,
      ),
    };
  }

  async unlinkItem(
    identity: Identity,
    itemId: string,
    ledgerId: string,
    dryRun = false,
  ): Promise<PlaidUnlinkResult> {
    const { userId } = identity;
    const { ledgerRepoId } = await this.authorizeBankAction(
      identity,
      AUTHORIZATION_ACTIONS.BANK_CONNECTION_UNLINK,
      ledgerId,
      itemId,
    );
    const item = await this.models.plaidItem.getById(this.db, itemId);
    if (
      !item ||
      item.userId !== identity.userId ||
      item.ledgerRepoId !== ledgerRepoId
    ) {
      throw new BadUserInputError("Unauthorized access to Item");
    }
    // Every check above has run, so a preview here reflects the real decision
    // rather than a guess: the item exists, the caller may write to the ledger,
    // and the item belongs to it. What is left to report is the blast radius.
    if (dryRun) {
      const accounts = await this.models.plaidAccount.getByItemId(
        this.db,
        itemId,
      );
      const impact = await this.disconnectImpact(identity, item);
      const { waitingTransactions: waiting } = impact;
      itemServiceLogger.info("Plaid Item unlink previewed", { userId, itemId });
      return {
        dryRun: true,
        wouldUnlink: true,
        institutionName: item.institutionName,
        accountsSevered: accounts.length,
        accounts: accounts.map((account) => ({
          id: account.id,
          accountName: account.accountName,
          ledgerAccount: account.ledgerAccount ?? undefined,
        })),
        ...impact,
        warnings: [
          `Disconnecting deletes the bank's account mappings and ${waiting ?? "all"} transaction${waiting === 1 ? "" : "s"} still waiting for review. Entries in the ledger stay.`,
          ...alsoConnectedWarnings(
            item.institutionName,
            impact.alsoConnectedTo,
          ),
        ],
      };
    }

    try {
      await this.plaidClient.removeItem(readBankToken(item));
      await rememberElsewhere({ models: this.models, db: this.db }, item);
    } catch (err) {
      // Removing the Item at Plaid needs the token. Unlinking goes on without
      // it: a bank whose token is lost could otherwise never be linked again.
      itemServiceLogger.warn(
        err instanceof BankLinkUnreadableError
          ? "Unlinking a bank whose stored token cannot be read: it stays connected at Plaid"
          : "Failed to remove Item from Plaid; it may still be connected there",
        {
          itemId,
          plaidItemId: item.itemId,
          error: summarizeHttpError(err),
        },
      );
    }
    const deleted = await this.models.plaidItem.deleteForBinding(
      this.db,
      itemId,
      { userId: identity.userId, ledgerRepoId },
    );
    if (!deleted) throw new BadUserInputError("Unauthorized access to Item");
    itemServiceLogger.info("Plaid Item unlinked", { userId, itemId });
    return { dryRun: false, unlinked: true };
  }
}

function toItemResult(
  item: PlaidItem,
  lastSyncLog: PlaidSyncLog | undefined,
): PlaidItemResult {
  return {
    id: item.id,
    itemId: item.itemId,
    institutionId: item.institutionId,
    institutionName: item.institutionName,
    status: item.status,
    errorCode: item.errorCode,
    errorMessage: item.errorMessage,
    lastSync: lastSyncLog
      ? {
          status: lastSyncLog.status,
          timestamp: lastSyncLog.completedAt ?? lastSyncLog.startedAt,
          transactionsAdded: lastSyncLog.transactionsAdded,
          errorMessage: lastSyncLog.errorMessage ?? null,
        }
      : null,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

function toAccountResult(account: {
  id: string;
  plaidItemId: string;
  accountId: string;
  accountName: string;
  accountType: string;
  accountSubtype?: string;
  mask?: string;
  ledgerAccount?: string;
  currency: string;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}): PlaidAccountResult {
  return {
    id: account.id,
    plaidItemId: account.plaidItemId,
    accountId: account.accountId,
    accountName: account.accountName,
    accountType: account.accountType,
    accountSubtype: account.accountSubtype,
    mask: account.mask,
    ledgerAccount: account.ledgerAccount,
    currency: account.currency,
    enabled: account.enabled,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

/** A bank account as the account-mapping prompt names it. */
function toAccountToMap(account: PlaidAccount): BankAccountToMap {
  return {
    accountId: account.id,
    accountName: account.accountName,
    accountType: account.accountType,
    accountSubtype: account.accountSubtype,
    mask: account.mask,
  };
}
