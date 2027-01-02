import { parseLedgerId } from "@/shared/str";
import { BadUserInputError } from "@/shared/errors";
import { fetchLedgerSize, unwrapFavaResponse } from "@/foundation/fava";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { IAuthorizationService } from "@/server/api/authorization";
import type { LedgerLimits } from "@/features/ledger/operations/ledger-limits-lookup";
import { logger } from "@/shared/logger";
import { filterNullish } from "@/shared/tools";
import type { Identity } from "@/server/api/identity";
import {
  authorizeLedger,
  AuthorizedLedgerService,
  ledgerPermits,
} from "@/features/ledger/utils/authorize-ledger";
import type {
  AttributesPublic,
  CommodityPairWithPricesPublic,
  EventPublic,
  DocumentPublic,
  TransactionPublic,
  BeancountErrorPublic,
  AccountLastEntryPublic,
  EntriesCountPerTypePublic,
  PostingsPerAccountPublic,
  AccountReportPublic,
  DateAndBalanceWithAccountBalancePublic,
  ManagedPriceSourcePublic,
  FavaApiClient,
} from "@/foundation/fava";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization/authorization-contract";
import { ERROR_PAGE_MAX } from "@/features/ledger/utils/error-page";
import type { SummarySource } from "@/features/ledger/utils/report-summaries";
import { unknownAccountWarnings } from "@/features/ledger/utils/unknown-account";

type BaseParams = { ledgerId: string; identity: Identity | undefined };
type FilterParams = { account?: string; filter?: string; time?: string };
type ConversionParams = FilterParams & {
  conversion?: string;
  interval?: string;
};
type AccountReportParams = ConversionParams & { accountName: string };
type ErrorPageParams = { limit?: number | null; offset?: number | null };

/** A page of the ledger's errors and how many it has in all. */
type ErrorPage = { errors: BeancountErrorPublic[]; total: number };

const sizeLogger = logger.child({ module: "ledger-size-read" });

/**
 * A ledger's size against its owner's size limit (w7/m10). Each part is null
 * when it cannot be known right now, so a reader shows what it has rather
 * than an error.
 */
export interface LedgerSizePublic {
  /** Uncompressed bytes of every file in `main`, as the limit measures it. */
  bytes: number | null;
  /** The commit measured. */
  sha: string | null;
  /**
   * The owner's plan limit in KB (1 MB = 1024 KB); -1 is unlimited. Null to a
   * caller who cannot write to the ledger: each value is one plan, so it
   * would tell any reader the owner's subscription (w3-routine/701).
   */
  maxRepoSizeKb: number | null;
}

/** The owner's per-ledger limits, from the one tier resolution writes use. */
export type OwnerLimitsLookup = (ledgerOwner: string) => Promise<LedgerLimits>;

export interface ILedgerDataService {
  getAttributes(params: BaseParams): Promise<AttributesPublic>;

  /**
   * Commodity pairs and their prices. A `time` window keeps each pair's
   * points inside it and drops a pair left with none, as Fava's filtered
   * `prices()`; the pairs themselves come from the whole ledger.
   */
  getCommodities(
    params: BaseParams & Pick<FilterParams, "time">,
  ): Promise<CommodityPairWithPricesPublic[]>;

  getEvents(params: BaseParams & FilterParams): Promise<EventPublic[]>;

  getDocuments(params: BaseParams & FilterParams): Promise<DocumentPublic[]>;

  getPayeeTransactions(
    params: BaseParams & { payee: string },
  ): Promise<TransactionPublic | null>;

  getNarrationTransactions(
    params: BaseParams & { narration: string },
  ): Promise<TransactionPublic | null>;

  getPayeeAccounts(params: BaseParams & { payee: string }): Promise<string[]>;

  /**
   * What `bean-check` fails on. The engine's warnings (a one-posting entry,
   * closing an account with a balance) are left out unless asked for: every
   * client counted them as errors on a ledger `bean-check` accepts, and the
   * bell, Notifications and the agent's checks all read this (w21/188).
   */
  getErrors(
    params: BaseParams & { includeWarnings?: boolean },
  ): Promise<BeancountErrorPublic[]>;

  /**
   * One page of {@link getErrors}, in its file and line order, with `total`
   * counting every error (w31-routine/470). Without `limit` the page runs to
   * the end of the list.
   */
  getErrorPage(params: BaseParams & ErrorPageParams): Promise<ErrorPage>;

  /**
   * Status of every managed price include the ledger names (ADR 015 §8):
   * feed identity, revision, newest price date, fetched/next-refresh times,
   * freshness and the last refresh error. Empty for a ledger with no managed include.
   */
  getManagedPrices(params: BaseParams): Promise<ManagedPriceSourcePublic[]>;

  /**
   * Re-fetch every managed price feed the ledger names, except one checked in
   * the last 30 seconds, and return the status (ADR 015 §5). Never touches the repository; a failed
   * re-fetch keeps the last validated revision and reports its error.
   */
  refreshManagedPrices(params: BaseParams): Promise<ManagedPriceSourcePublic[]>;

  getCurrencies(params: BaseParams): Promise<string[]>;

  getSourceFiles(params: BaseParams): Promise<string[]>;

  getTags(params: BaseParams): Promise<string[]>;

  getYears(params: BaseParams): Promise<string[]>;

  getLinks(params: BaseParams): Promise<string[]>;

  getNarrations(params: BaseParams): Promise<string[]>;

  getPayees(params: BaseParams): Promise<string[]>;

  getAccountLastEntries(
    params: BaseParams & FilterParams,
  ): Promise<AccountLastEntryPublic[]>;

  getEntriesCountPerType(
    params: BaseParams & FilterParams,
  ): Promise<EntriesCountPerTypePublic[]>;

  /** The ledger's size against its owner's size limit. */
  getLedgerSize(params: BaseParams): Promise<LedgerSizePublic>;

  getPostingsPerAccount(
    params: BaseParams & FilterParams,
  ): Promise<PostingsPerAccountPublic[]>;

  /**
   * One account's balances and changes. `warnings` has a line when the ledger
   * has no such account, whose report is otherwise that of an idle one
   * (w31-routine/812).
   */
  getAccountReport(
    params: BaseParams & AccountReportParams,
  ): Promise<AccountReportPublic & { warnings: string[] }>;

  getIntervalTotals(
    params: BaseParams & AccountReportParams,
  ): Promise<DateAndBalanceWithAccountBalancePublic[]>;
  getIntervalTotalsForSummary(
    params: BaseParams & AccountReportParams,
  ): Promise<SummarySource<DateAndBalanceWithAccountBalancePublic[]>>;
}

export class LedgerDataService
  extends AuthorizedLedgerService
  implements ILedgerDataService
{
  constructor(
    favaClientFactory: IFavaClientFactory,
    authorization: IAuthorizationService,
    /** Absent where no tier lookup is wired: the limit then reads as unknown. */
    private readonly ownerLimits?: OwnerLimitsLookup,
  ) {
    super(favaClientFactory, authorization);
  }

  private async getClient(
    ledgerId: string,
    identity: Identity | undefined,
    action:
      | typeof AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ
      | typeof AUTHORIZATION_ACTIONS.LEDGER_FILES_READ
      | typeof AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE = AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  ) {
    // Every verb but the managed price refresh is a read. The seam runs on
    // every call (ADR 0006 D4); the refresh alone asks for write capability.
    await authorizeLedger(identity, ledgerId, action, this.authDeps);
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );
    return { favaApiClient, ledgerOwner, ledgerName };
  }

  async getAttributes(params: BaseParams): Promise<AttributesPublic> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerAttributes(ledgerOwner, ledgerName),
      "get ledger filter options",
    );
  }

  async getCommodities(
    params: BaseParams & Pick<FilterParams, "time">,
  ): Promise<CommodityPairWithPricesPublic[]> {
    const { ledgerId, identity, time } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerCommodities(ledgerOwner, ledgerName, {
        time,
      }),
      "get ledger commodities",
    );
  }

  async getEvents(params: BaseParams & FilterParams): Promise<EventPublic[]> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerEvents(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger events",
    );
  }

  async getDocuments(
    params: BaseParams & FilterParams,
  ): Promise<DocumentPublic[]> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerDocuments(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger documents",
    );
  }

  async getPayeeTransactions(
    params: BaseParams & { payee: string },
  ): Promise<TransactionPublic | null> {
    const { ledgerId, identity, payee } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerPayeeTransactions(
        ledgerOwner,
        ledgerName,
        { payee },
      ),
      "get ledger payee transactions",
    );
  }

  async getNarrationTransactions(
    params: BaseParams & { narration: string },
  ): Promise<TransactionPublic | null> {
    const { ledgerId, identity, narration } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerNarrationTransactions(
        ledgerOwner,
        ledgerName,
        { narration },
      ),
      "get ledger narration transactions",
    );
  }

  async getPayeeAccounts(
    params: BaseParams & { payee: string },
  ): Promise<string[]> {
    const { ledgerId, identity, payee } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerPayeeAccounts(ledgerOwner, ledgerName, {
        payee,
      }),
      "get ledger payee accounts",
    );
  }

  async getErrors(
    params: BaseParams & { includeWarnings?: boolean },
  ): Promise<BeancountErrorPublic[]> {
    const { ledgerId, identity, includeWarnings = false } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    const errors = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerErrors(ledgerOwner, ledgerName),
      "get ledger errors",
    );
    return includeWarnings
      ? errors
      : errors.filter((error) => error.severity !== "warning");
  }

  async getErrorPage(params: BaseParams & ErrorPageParams): Promise<ErrorPage> {
    const { ledgerId, identity, limit, offset } = params;
    // GraphQL's Int arguments arrive unchecked; REST and MCP parse the same
    // bounds in their schemas.
    if (
      limit != null &&
      (!Number.isInteger(limit) || limit < 1 || limit > ERROR_PAGE_MAX)
    ) {
      throw new BadUserInputError(
        `limit must be an integer from 1 to ${ERROR_PAGE_MAX}`,
        "limit",
      );
    }
    if (offset != null && (!Number.isInteger(offset) || offset < 0)) {
      throw new BadUserInputError(
        "offset must be a non-negative integer",
        "offset",
      );
    }
    const errors = await this.getErrors({ ledgerId, identity });
    const start = offset ?? 0;
    return {
      errors: errors.slice(start, limit == null ? undefined : start + limit),
      total: errors.length,
    };
  }

  async getManagedPrices(
    params: BaseParams,
  ): Promise<ManagedPriceSourcePublic[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerManagedPrices(ledgerOwner, ledgerName),
      "get ledger managed prices",
    );
  }

  async refreshManagedPrices(
    params: BaseParams,
  ): Promise<ManagedPriceSourcePublic[]> {
    const { ledgerId, identity } = params;
    // Write capability, not read — why is on its op-class entry.
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.refreshLedgerManagedPrices(ledgerOwner, ledgerName),
      "refresh ledger managed prices",
    );
  }

  async getCurrencies(params: BaseParams): Promise<string[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerCurrencies(ledgerOwner, ledgerName),
      "get ledger currencies",
    );
  }

  /**
   * The ledger's Beancount source files (`main.bean` plus everything it
   * transitively `include`s) — i.e. the set of valid targets for a new entry.
   */
  async getSourceFiles(params: BaseParams): Promise<string[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerSourceFiles(ledgerOwner, ledgerName),
      "get ledger source files",
    );
  }

  async getTags(params: BaseParams): Promise<string[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerTags(ledgerOwner, ledgerName),
      "get ledger tags",
    );
  }

  async getYears(params: BaseParams): Promise<string[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerYears(ledgerOwner, ledgerName),
      "get ledger years",
    );
  }

  async getLinks(params: BaseParams): Promise<string[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerLinks(ledgerOwner, ledgerName),
      "get ledger links",
    );
  }

  async getNarrations(params: BaseParams): Promise<string[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerNarrations(ledgerOwner, ledgerName),
      "get ledger narrations",
    );
  }

  async getPayees(params: BaseParams): Promise<string[]> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerPayees(ledgerOwner, ledgerName),
      "get ledger payees",
    );
  }

  async getAccountLastEntries(
    params: BaseParams & FilterParams,
  ): Promise<AccountLastEntryPublic[]> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerAccountLastEntries(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger account last entries",
    );
  }

  async getEntriesCountPerType(
    params: BaseParams & FilterParams,
  ): Promise<EntriesCountPerTypePublic[]> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerEntriesCountPerType(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger entries by type",
    );
  }

  async getLedgerSize(params: BaseParams): Promise<LedgerSizePublic> {
    const { ledgerId, identity } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    // Each part reads as unknown, not an error, when it cannot be had now.
    const orNull = <T>(read: Promise<T>, what: string) =>
      read.catch((err: unknown) => {
        sizeLogger.warn(`${what} unavailable`, { ledgerId, err });
        return null;
      });
    // The limit only matters to who can grow the ledger, and its value names
    // the owner's plan: a reader, signed in or not, is not told it, and costs
    // no tier lookup. The size stays, since a reader can read every file it
    // counts (w3-routine/701).
    const writerLimits = async () => {
      if (!this.ownerLimits) return null;
      const canWrite = await ledgerPermits(
        identity,
        ledgerId,
        AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
        this.authDeps,
      );
      return canWrite ? this.ownerLimits(ledgerOwner) : null;
    };
    const [size, limits] = await Promise.all([
      orNull(
        fetchLedgerSize(favaApiClient, ledgerOwner, ledgerName),
        "ledger size",
      ),
      orNull(writerLimits(), "ledger owner's limits"),
    ]);
    return {
      bytes: size?.bytes ?? null,
      sha: size?.sha ?? null,
      maxRepoSizeKb: limits?.maxRepoSizeKb ?? null,
    };
  }

  async getPostingsPerAccount(
    params: BaseParams & FilterParams,
  ): Promise<PostingsPerAccountPublic[]> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerPostingsPerAccount(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger postings per account",
    );
  }

  async getAccountReport(
    params: BaseParams & AccountReportParams,
  ): Promise<AccountReportPublic & { warnings: string[] }> {
    const { ledgerId, identity, accountName, ...rest } = params;
    // Empty or whitespace-only accountName strings pass REST/MCP string schemas
    // and GraphQL's non-null String, so guard here for all three surfaces before
    // authorizing or calling the ledger (w31-routine/040).
    if (accountName.trim() === "") {
      throw new BadUserInputError("accountName is required", "accountName");
    }
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    const report = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerAccountReport(
        ledgerOwner,
        ledgerName,
        filterNullish({ ...rest, account_name: accountName }) as {
          account_name: string;
        },
      ),
      "get ledger account report",
    );
    const warnings = await unknownAccountWarnings(
      favaApiClient,
      ledgerOwner,
      ledgerName,
      { account: rest.account, accountName },
      report.account_balance_data,
    );
    return { ...report, warnings };
  }

  async getIntervalTotals(
    params: BaseParams & AccountReportParams,
  ): Promise<DateAndBalanceWithAccountBalancePublic[]> {
    const { ledgerId, identity, ...rest } = params;
    this.assertNotBlankIntervalAccountName(rest.accountName);
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return this.readIntervalTotals(
      favaApiClient,
      ledgerOwner,
      ledgerName,
      rest,
    );
  }

  /** Interval totals and what their summary adds, under one authorization. */
  async getIntervalTotalsForSummary(
    params: BaseParams & AccountReportParams,
  ): Promise<SummarySource<DateAndBalanceWithAccountBalancePublic[]>> {
    const { ledgerId, identity, ...rest } = params;
    this.assertNotBlankIntervalAccountName(rest.accountName);
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    const [data, options] = await Promise.all([
      this.readIntervalTotals(favaApiClient, ledgerOwner, ledgerName, rest),
      unwrapFavaResponse(
        favaApiClient.reports.getLedgerOptions(ledgerOwner, ledgerName),
        "get ledger options",
      ),
    ]);
    return {
      data,
      operatingCurrencies: options?.operating_currency ?? [],
      warnings: await unknownAccountWarnings(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        { account: rest.account, accountName: rest.accountName },
        data,
      ),
    };
  }

  private assertNotBlankIntervalAccountName(accountName: string): void {
    // Omitted or empty accountName means all accounts (GraphQL types
    // accountName as String!), whereas a non-empty whitespace-only string
    // passes REST/MCP/GraphQL schemas and silently yields all-zero intervals
    // unless refused before authorizing or calling the ledger (w31-routine/045).
    if (accountName && accountName.trim() === "") {
      throw new BadUserInputError(
        "accountName must not be blank",
        "accountName",
      );
    }
  }

  private readIntervalTotals(
    favaApiClient: Pick<FavaApiClient, "reports">,
    ledgerOwner: string,
    ledgerName: string,
    params: Omit<BaseParams & AccountReportParams, "ledgerId" | "identity">,
  ): Promise<DateAndBalanceWithAccountBalancePublic[]> {
    const { accountName, ...rest } = params;
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerIntervalTotals(
        ledgerOwner,
        ledgerName,
        filterNullish({ ...rest, account_name: accountName }) as {
          account_name: string;
        },
      ),
      "get ledger interval totals",
    );
  }
}
