import { parseLedgerId } from "@/shared/str";
import { unwrapFavaResponse } from "@/foundation/fava";
import { filterNullish } from "@/shared/tools";
import { InternalServerError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import {
  authorizeLedger,
  AuthorizedLedgerService,
} from "@/features/ledger/utils/authorize-ledger";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization/authorization-contract";
import {
  composeHoldings,
  HOLDINGS_PRICE_CURRENCIES_QUERY,
  HOLDINGS_PRICES_QUERY,
  holdingsDetailQuery,
  valueHoldingRows,
  resolveHoldingsConversion,
} from "@/features/ledger/utils/holdings";
import type {
  HoldingsGrouping,
  HoldingsResult,
} from "@/features/ledger/utils/holdings";
import {
  mapRegisterRows,
  REGISTER_CONVERSION_MODES,
  resolveRegisterConversion,
  selectRegisterRoot,
} from "@/features/ledger/utils/register";
import type { RegisterResult } from "@/features/ledger/utils/register";
import {
  composeGains,
  lotEntryAccounts,
  refuseBoundsOutsideTime,
  resolveGainsBounds,
  unevenTotalEntries,
} from "@/features/ledger/utils/gains";
import type { GainsResult } from "@/features/ledger/utils/gains";
import {
  accountPredicate,
  assertValidAccountPattern,
  rootsOf,
} from "@/features/ledger/utils/account-matcher";
import type { SummarySource } from "@/features/ledger/utils/report-summaries";
import { unknownAccountWarnings } from "@/features/ledger/utils/unknown-account";
import { BadUserInputError, echoValue } from "@/shared/errors";
import type {
  OverviewPublic,
  IncomeStatementDataPublic,
  BalanceSheetDataPublic,
  DateAndBalancePublic,
  TrialBalanceDataPublic,
} from "@/foundation/fava";
import {
  DirectiveType,
  type AccountJournalClosingPublic,
  type AccountJournalEntryPublic,
  type BeancountOptionsPublic,
  type FavaApiClient,
  type JournalBalancePublic,
  type JournalCommodityPublic,
  type JournalCustomPublic,
  type JournalDateRangePublic,
  type JournalOpenPublic,
  type JournalQueryResponsePublic,
  type JournalTransactionPublic,
} from "@/foundation/fava";

type ShellCell = string | number | boolean | null | Record<string, unknown>;
type JournalEntry = JournalQueryResponsePublic["items"][number];

/** Entry sources the capital-gains report reads at once. */
const ENTRY_SOURCE_BATCH = 8;

/**
 * Beancount 3 currency syntax (case-sensitive): uppercase-starting code or
 * futures contract after `/`. Used to filter `JournalCustomPublic` tokens for
 * `fava-option "conversion-currencies"` so an unquoted non-string value such
 * as `80`, a date, or an account that Fava 1.31 refuses (w31-routine/427)
 * never leaks through the flattened journal DTO.
 */
const BEANCOUNT_CURRENCY =
  /^(?:[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?|\/(?=[A-Z0-9'._-]*[A-Z])[A-Z0-9'._-]*[A-Z0-9])$/;

/**
 * Currency/commodity codes declared by a non-transaction journal entry,
 * matching the ledger service's `collectLedgerCommodities` (`cost-valuation.ts`):
 * `commodity`, `open` currency constraints, `balance` amounts, `custom` amount
 * values, and `custom "fava-option" "conversion-currencies"` listings.
 */
function currenciesNamedByEntry(entry: JournalEntry): string[] {
  switch (entry.directive_type) {
    case DirectiveType.Commodity: {
      const currency = (entry as JournalCommodityPublic).currency;
      return typeof currency === "string" && currency !== "" ? [currency] : [];
    }
    case DirectiveType.Open: {
      const currencies = (entry as JournalOpenPublic).currencies;
      return Array.isArray(currencies)
        ? currencies.filter(
            (currency): currency is string =>
              typeof currency === "string" && currency !== "",
          )
        : [];
    }
    case DirectiveType.Balance: {
      const currency = (entry as JournalBalancePublic).amount?.currency;
      return typeof currency === "string" && currency !== "" ? [currency] : [];
    }
    case DirectiveType.Custom: {
      const custom = entry as JournalCustomPublic;
      const found: string[] = [];
      const values: unknown[] = Array.isArray(custom.values)
        ? custom.values
        : [];
      for (const value of values) {
        if (
          typeof value === "object" &&
          value !== null &&
          "currency" in value &&
          typeof (value as { currency: unknown }).currency === "string" &&
          (value as { currency: string }).currency !== ""
        ) {
          found.push((value as { currency: string }).currency);
        }
      }
      if (
        custom.type === "fava-option" &&
        typeof values[0] === "string" &&
        values[0].replace(/-/g, "_") === "conversion_currencies" &&
        typeof values[1] === "string"
      ) {
        for (const token of values[1].trim().split(" ")) {
          if (BEANCOUNT_CURRENCY.test(token)) found.push(token);
        }
      }
      return found;
    }
    default:
      return [];
  }
}

type BaseParams = { ledgerId: string; identity: Identity | undefined };
type ConversionParams = {
  account?: string;
  filter?: string;
  time?: string;
  conversion?: string;
  interval?: string;
};
// The trial balance is hierarchy-only: no `interval` (w23-routine/159).
type TrialBalanceParams = Omit<ConversionParams, "interval">;

export interface ILedgerFinanceService {
  getOverview(params: BaseParams & ConversionParams): Promise<OverviewPublic>;

  getIncomeStatement(
    params: BaseParams & ConversionParams,
  ): Promise<IncomeStatementDataPublic>;

  getBalanceSheet(
    params: BaseParams & ConversionParams,
  ): Promise<BalanceSheetDataPublic>;

  getTrialBalance(
    params: BaseParams & TrialBalanceParams,
  ): Promise<TrialBalanceDataPublic>;

  getHoldings(params: HoldingsParams): Promise<HoldingsResult>;

  getRegister(params: RegisterParams): Promise<RegisterResult>;

  getCapitalGains(params: GainsParams): Promise<GainsResult>;

  /**
   * The same reports with what an agent summary adds to them, read under the
   * one authorization.
   */
  getOverviewForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<SummarySource<OverviewPublic>>;

  getIncomeStatementForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<SummarySource<IncomeStatementDataPublic>>;

  getBalanceSheetForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<SummarySource<BalanceSheetDataPublic>>;
}

export type HoldingsParams = BaseParams & {
  account?: string;
  conversion?: string;
  groupBy?: HoldingsGrouping;
};

export type RegisterParams = BaseParams & {
  account: string;
  time?: string;
  conversion?: string;
};

export type GainsParams = BaseParams & {
  account?: string;
  time?: string;
  fromDate?: string;
  toDate?: string;
};

export class LedgerFinanceService
  extends AuthorizedLedgerService
  implements ILedgerFinanceService
{
  private async getClient(ledgerId: string, identity: Identity | undefined) {
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
      this.authDeps,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );
    return { favaApiClient, ledgerOwner, ledgerName };
  }

  async getOverview(
    params: BaseParams & ConversionParams,
  ): Promise<OverviewPublic> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerOverview(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger overview",
    );
  }

  async getIncomeStatement(
    params: BaseParams & ConversionParams,
  ): Promise<IncomeStatementDataPublic> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerIncomeStatement(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger income statement",
    );
  }

  async getBalanceSheet(
    params: BaseParams & ConversionParams,
  ): Promise<BalanceSheetDataPublic> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerBalanceSheet(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger balance sheet",
    );
  }

  async getTrialBalance(
    params: BaseParams & TrialBalanceParams,
  ): Promise<TrialBalanceDataPublic> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerTrialBalance(
        ledgerOwner,
        ledgerName,
        filterNullish(rest),
      ),
      "get ledger trial balance",
    );
  }

  async getHoldings(params: HoldingsParams): Promise<HoldingsResult> {
    const { ledgerId, identity, account, conversion, groupBy } = params;
    if (account !== undefined) assertValidAccountPattern(account);
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    const options = await this.reportOptions(
      favaApiClient,
      ledgerOwner,
      ledgerName,
    );
    const operating = options?.operating_currency ?? [];
    const target = resolveHoldingsConversion(conversion, operating);
    let preloadedPriceCurrencies: ShellCell[][] | undefined;
    if (conversion !== undefined && target !== null) {
      preloadedPriceCurrencies = await this.assertLedgerNamesCurrency(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        target,
        operating,
      );
    }
    // The detail rows, the price directives and the posting price
    // currencies are independent reads.
    const [queryResult, priceResult, priceCurrencyResult] = await Promise.all([
      unwrapFavaResponse(
        favaApiClient.shell.queryShellPost(ledgerOwner, ledgerName, {
          query: holdingsDetailQuery(),
        }),
        "get ledger holdings",
      ),
      unwrapFavaResponse(
        favaApiClient.shell.queryShellPost(ledgerOwner, ledgerName, {
          query: HOLDINGS_PRICES_QUERY,
        }),
        "get ledger prices",
      ),
      preloadedPriceCurrencies === undefined
        ? unwrapFavaResponse(
            favaApiClient.shell.queryShellPost(ledgerOwner, ledgerName, {
              query: HOLDINGS_PRICE_CURRENCIES_QUERY,
            }),
            "get ledger price currencies",
          )
        : Promise.resolve(undefined),
    ]);
    const result = queryResult.result;
    if (!("types" in result && "rows" in result)) {
      throw new InternalServerError("Holdings query returned no table");
    }
    const asOf = new Date().toISOString().slice(0, 10);
    const prices =
      "rows" in priceResult.result
        ? (priceResult.result.rows as ShellCell[][])
        : [];
    const valued = valueHoldingRows({
      columns: result.types.map((col) => col.name),
      rows: result.rows as ShellCell[][],
      prices,
      conversionTarget: target,
      asOf,
    });
    const priceCurrencies =
      preloadedPriceCurrencies ??
      (priceCurrencyResult && "rows" in priceCurrencyResult.result
        ? (priceCurrencyResult.result.rows as ShellCell[][])
        : []);
    return composeHoldings({
      ...valued,
      prices,
      priceCurrencies,
      operatingCurrencies: operating,
      groupBy: groupBy ?? "account",
      account,
      roots: rootsOf(options),
      positionRoots: [
        options?.name_assets ?? "Assets",
        options?.name_liabilities ?? "Liabilities",
      ],
      conversionTarget: target,
      asOf,
    });
  }

  /**
   * Refuse a conversion to a currency the ledger never names (w1/204,
   * w31-routine/039, w31-routine/488). Interpolated into the BQL price lookup,
   * a typo or a lowercase `usd` found no price and answered `valuation: "partial"`
   * as if it were a real target; on an empty register root, the early return
   * skipped the ledger service's check altogether. The statements check
   * `operating_currency` plus `collectLedgerCommodities` in the ledger service
   * (w23-routine/156, w5/1227), so this checks the fast path first (operating,
   * booked posting/cost currencies, price pairs) and only falls back to the
   * remaining declaration sources (`fava-option "conversion-currencies"`,
   * `commodity`, `open`, `balance`, `custom`, and posting `@`/`@@` prices) on
   * a miss. Returns the fetched posting-price currency rows when queried so
   * `getHoldings` can reuse them without running the query twice.
   */
  private async assertLedgerNamesCurrency(
    favaApiClient: Pick<FavaApiClient, "reports" | "journal" | "shell">,
    ledgerOwner: string,
    ledgerName: string,
    target: string,
    operating: readonly string[],
    allowedModes: readonly string[] = [],
  ): Promise<ShellCell[][] | undefined> {
    if (operating.includes(target)) return undefined;
    const [currencies, pairs] = await Promise.all([
      unwrapFavaResponse(
        favaApiClient.reports.getLedgerCurrencies(ledgerOwner, ledgerName),
        "get ledger currencies",
      ),
      unwrapFavaResponse(
        favaApiClient.reports.getLedgerCommodities(ledgerOwner, ledgerName),
        "get ledger commodities",
      ),
    ]);
    const known = new Set([
      ...operating,
      ...currencies,
      ...pairs.flatMap((pair) => [pair.base, pair.quote]),
    ]);
    if (known.has(target)) return undefined;

    const [favaOptions, declaredEntries, priceCurrencyResult] =
      await Promise.all([
        unwrapFavaResponse(
          favaApiClient.reports.getLedgerFavaOptions(ledgerOwner, ledgerName),
          "get ledger fava options",
        ),
        this.pageAll((offset) =>
          unwrapFavaResponse(
            favaApiClient.journal.getJournal(ledgerOwner, ledgerName, {
              directive_types: [
                DirectiveType.Commodity,
                DirectiveType.Open,
                DirectiveType.Balance,
                DirectiveType.Custom,
              ],
              limit: 1000,
              offset,
            }),
            "get ledger currency directives",
          ),
        ),
        unwrapFavaResponse(
          favaApiClient.shell.queryShellPost(ledgerOwner, ledgerName, {
            query: HOLDINGS_PRICE_CURRENCIES_QUERY,
          }),
          "get ledger price currencies",
        ).catch((error: unknown) => {
          // The query text is fixed and valid; a 400 here means the ledger
          // itself has a parse error, so let empty-root register still settle
          // conversions from the journal/options without turning them into a
          // BQL error. Non-400 failures still surface.
          if (error instanceof BadUserInputError) return undefined;
          throw error;
        }),
      ]);

    for (const currency of favaOptions.conversion_currencies ?? []) {
      if (currency) known.add(currency);
    }
    for (const entry of declaredEntries) {
      for (const currency of currenciesNamedByEntry(entry)) {
        known.add(currency);
      }
    }
    const priceCurrencies =
      priceCurrencyResult && "rows" in priceCurrencyResult.result
        ? (priceCurrencyResult.result.rows as ShellCell[][])
        : undefined;
    if (priceCurrencies) {
      for (const [cell] of priceCurrencies) {
        if (typeof cell === "string" && cell !== "") known.add(cell);
      }
    }
    if (known.has(target)) return priceCurrencies;

    const shown = [...known].sort();
    const quotedModes = ['"units"', ...allowedModes.map((mode) => `"${mode}"`)];
    const choices =
      quotedModes.length === 1
        ? `${quotedModes[0]} or a currency in this ledger`
        : `${quotedModes.join(", ")}, or a currency in this ledger`;
    throw new BadUserInputError(
      `Unsupported conversion "${echoValue(target)}": pass ${choices}${
        shown.length === 0
          ? ""
          : ` (${shown.slice(0, 10).join(", ")}${shown.length > 10 ? ", …" : ""})`
      }.`,
    );
  }

  async getRegister(params: RegisterParams): Promise<RegisterResult> {
    const { ledgerId, identity, account, time, conversion } = params;
    if (account === undefined || account.trim() === "") {
      throw new BadUserInputError(
        "Register needs an account. Name the account to list, such as Assets:Checking.",
        "account",
      );
    }
    assertValidAccountPattern(account);
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    const [options, postings, entries] = await Promise.all([
      this.reportOptions(favaApiClient, ledgerOwner, ledgerName),
      unwrapFavaResponse(
        favaApiClient.reports.getLedgerPostingsPerAccount(
          ledgerOwner,
          ledgerName,
          filterNullish({ time }),
        ),
        "get ledger postings per account",
      ),
      this.entryAccounts(favaApiClient, ledgerOwner, ledgerName, time),
    ]);
    const operating = options?.operating_currency ?? [];
    const roots = rootsOf(options);
    const root = selectRegisterRoot(
      account,
      postings.map((row) => row.account),
      entries.balances,
      entries.others,
      roots,
    );
    const target = resolveRegisterConversion(conversion, operating);
    if (root === null) {
      if (
        conversion !== undefined &&
        target !== null &&
        !(REGISTER_CONVERSION_MODES as readonly string[]).includes(target)
      ) {
        await this.assertLedgerNamesCurrency(
          favaApiClient,
          ledgerOwner,
          ledgerName,
          target,
          operating,
          REGISTER_CONVERSION_MODES,
        );
      }
      return { account: null, rows: [] };
    }
    const { items, closing } = await this.registerItems(
      favaApiClient,
      ledgerOwner,
      ledgerName,
      root,
      time,
      target,
    );
    if (items.length === 0) return { account: null, rows: [] };
    return { account: root, rows: mapRegisterRows(items, root, closing) };
  }

  getOverviewForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<SummarySource<OverviewPublic>> {
    return this.summarySource(
      params,
      (client, owner, name, rest) =>
        unwrapFavaResponse(
          client.reports.getLedgerOverview(owner, name, filterNullish(rest)),
          "get ledger overview",
        ),
      (data) => data.net_worth_data,
    );
  }

  getIncomeStatementForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<SummarySource<IncomeStatementDataPublic>> {
    return this.summarySource(
      params,
      (client, owner, name, rest) =>
        unwrapFavaResponse(
          client.reports.getLedgerIncomeStatement(
            owner,
            name,
            filterNullish(rest),
          ),
          "get ledger income statement",
        ),
      (data) => data.net_profit_data,
    );
  }

  getBalanceSheetForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<SummarySource<BalanceSheetDataPublic>> {
    return this.summarySource(
      params,
      (client, owner, name, rest) =>
        unwrapFavaResponse(
          client.reports.getLedgerBalanceSheet(
            owner,
            name,
            filterNullish(rest),
          ),
          "get ledger balance sheet",
        ),
      (data) => data.net_worth_data,
    );
  }

  /**
   * A report read beside the options read, under one authorization and one
   * client (w1/216): a month whose balances all named USD, IRAUSD and VACHR
   * reported in IRAUSD, the first key, on a USD ledger. `totalsOf` is the
   * series that holds no amount when `account` matched nothing.
   */
  private async summarySource<T>(
    params: BaseParams & ConversionParams,
    read: (
      client: FavaApiClient,
      ledgerOwner: string,
      ledgerName: string,
      rest: Omit<BaseParams & ConversionParams, "ledgerId" | "identity">,
    ) => Promise<T>,
    totalsOf: (data: T) => readonly DateAndBalancePublic[],
  ): Promise<SummarySource<T>> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    const [data, options] = await Promise.all([
      read(favaApiClient, ledgerOwner, ledgerName, rest),
      this.reportOptions(favaApiClient, ledgerOwner, ledgerName),
    ]);
    return {
      data,
      operatingCurrencies: options?.operating_currency ?? [],
      warnings: await unknownAccountWarnings(
        favaApiClient,
        ledgerOwner,
        ledgerName,
        { account: rest.account },
        totalsOf(data),
      ),
    };
  }

  /** One options read: roots for the account matcher, operating currency. */
  private reportOptions(
    favaApiClient: Pick<FavaApiClient, "reports">,
    ledgerOwner: string,
    ledgerName: string,
  ): Promise<BeancountOptionsPublic> {
    return unwrapFavaResponse(
      favaApiClient.reports.getLedgerOptions(ledgerOwner, ledgerName),
      "get ledger options",
    );
  }

  /** Every page of a `{ items, total }` journal read, in order. */
  private async pageAll<T>(
    fetch: (offset: number) => Promise<{ items: T[]; total: number }>,
  ): Promise<T[]> {
    const all: T[] = [];
    let offset = 0;
    for (;;) {
      const page = await fetch(offset);
      all.push(...page.items);
      offset += page.items.length;
      if (page.items.length === 0 || offset >= page.total) break;
    }
    return all;
  }

  /**
   * The accounts the window's entries other than transactions name, all
   * pages: `balances` assert one, `others` are named by an open, close,
   * note, document or pad (both sides of a pad), as Fava's
   * `group_entries_by_account` files them for `bea report register`. A
   * window keeps the opens still active at its start, as its clamp does. A
   * custom entry's account values are left out: the journal gives its values
   * without their types (w31-routine/316).
   */
  private async entryAccounts(
    favaApiClient: Pick<FavaApiClient, "journal">,
    ledgerOwner: string,
    ledgerName: string,
    time: string | undefined,
  ): Promise<{ balances: string[]; others: string[] }> {
    const items = await this.pageAll((offset) =>
      unwrapFavaResponse(
        favaApiClient.journal.getJournal(ledgerOwner, ledgerName, {
          ...filterNullish({ time }),
          directive_types: [
            DirectiveType.Balance,
            DirectiveType.Open,
            DirectiveType.Close,
            DirectiveType.Note,
            DirectiveType.Document,
            DirectiveType.Pad,
          ],
          limit: 1000,
          offset,
        }),
        "get ledger entry accounts",
      ),
    );
    const balances: string[] = [];
    const others: string[] = [];
    for (const item of items) {
      const named = [
        "account" in item ? item.account : undefined,
        "source_account" in item ? item.source_account : undefined,
      ].filter((name): name is string => typeof name === "string");
      (item.directive_type === DirectiveType.Balance ? balances : others).push(
        ...named,
      );
    }
    return { balances, others };
  }

  async getCapitalGains(params: GainsParams): Promise<GainsResult> {
    const { ledgerId, identity, account, time, fromDate, toDate } = params;
    const { start, end } = resolveGainsBounds(fromDate, toDate);
    if (account !== undefined) assertValidAccountPattern(account);
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    // Lots opened before the window are still lots, so the inventory reads
    // the whole journal; `time` only decides which reductions are reported,
    // by the entries its own read keeps (w1/307). Its clamp's opening
    // summaries never reach the journal, so they cannot stand in.
    const [options, { transactions }, windowed] = await Promise.all([
      this.reportOptions(favaApiClient, ledgerOwner, ledgerName),
      this.journalTransactions(favaApiClient, ledgerOwner, ledgerName),
      time
        ? this.journalTransactions(favaApiClient, ledgerOwner, ledgerName, time)
        : null,
    ]);
    // The period is the one the ledger read `time` as, relative words and
    // fiscal years included; a ledger that does not report it is not checked.
    if (windowed?.dateRange) {
      refuseBoundsOutsideTime(windowed.dateRange, { start, end });
    }
    const roots = rootsOf(options);
    const gains = {
      transactions,
      window:
        windowed === null
          ? null
          : new Set(windowed.transactions.map((entry) => entry.entry_hash)),
      account,
      inScope: accountPredicate(account, roots, lotEntryAccounts(transactions)),
      roots,
      start,
      end,
    };
    const sources = await this.entrySources(
      favaApiClient,
      ledgerOwner,
      ledgerName,
      unevenTotalEntries(gains),
    );
    return composeGains({ ...gains, sources });
  }

  /**
   * The source text of each of `hashes`, for the `@@` totals whose written
   * places the journal does not carry (w1/614). A few at a time: a report
   * reads one per sale whose lots its total does not divide.
   */
  private async entrySources(
    favaApiClient: Pick<FavaApiClient, "journal">,
    ledgerOwner: string,
    ledgerName: string,
    hashes: readonly string[],
  ): Promise<Map<string, string>> {
    const sources = new Map<string, string>();
    for (let at = 0; at < hashes.length; at += ENTRY_SOURCE_BATCH) {
      const batch = hashes.slice(at, at + ENTRY_SOURCE_BATCH);
      const contexts = await Promise.all(
        batch.map((hash) =>
          unwrapFavaResponse(
            favaApiClient.journal.getContext(ledgerOwner, ledgerName, hash),
            "get capital gains entry source",
          ),
        ),
      );
      batch.forEach((hash, index) => sources.set(hash, contexts[index]!.slice));
    }
    return sources;
  }

  /**
   * The transactions in `time`'s window, or all of them; newest-first, all
   * pages. `dateRange` is the window the ledger read `time` as.
   */
  private async journalTransactions(
    favaApiClient: Pick<FavaApiClient, "journal">,
    ledgerOwner: string,
    ledgerName: string,
    time?: string,
  ): Promise<{
    transactions: JournalTransactionPublic[];
    dateRange: JournalDateRangePublic | null;
  }> {
    let dateRange: JournalDateRangePublic | null = null;
    const items = await this.pageAll(async (offset) => {
      const page = await unwrapFavaResponse(
        favaApiClient.journal.getJournal(ledgerOwner, ledgerName, {
          ...filterNullish({ time }),
          directive_types: [DirectiveType.Transaction],
          limit: 1000,
          offset,
        }),
        "get ledger transactions",
      );
      dateRange = page.date_range ?? null;
      return page;
    });
    return {
      transactions: items.flatMap((item) =>
        item.directive_type === DirectiveType.Transaction
          ? [item as JournalTransactionPublic]
          : [],
      ),
      dateRange,
    };
  }

  /**
   * The root's journal items, newest-first, all pages, read as a register:
   * a window's opening summaries without their plugs, and the closing
   * valuation when a quote moved the holdings after the last row
   * (w31-routine/483).
   */
  private async registerItems(
    favaApiClient: Pick<FavaApiClient, "journal">,
    ledgerOwner: string,
    ledgerName: string,
    root: string,
    time: string | undefined,
    target: string | null,
  ): Promise<{
    items: AccountJournalEntryPublic[];
    closing: AccountJournalClosingPublic | null;
  }> {
    let closing: AccountJournalClosingPublic | null = null;
    const items = await this.pageAll(async (offset) => {
      const page = await unwrapFavaResponse(
        favaApiClient.journal.getAccountJournal(ledgerOwner, ledgerName, {
          account: root,
          ...filterNullish({ time }),
          with_children: true,
          // Unconverted is `units`, sent as such: omitted, the ledger fell
          // back to `at_cost` and `units` answered cost totals (w1/204).
          conversion: target ?? "units",
          register: true,
          directive_types: [DirectiveType.Transaction, DirectiveType.Balance],
          limit: 1000,
          offset,
        }),
        "get ledger register",
      );
      closing = page.closing ?? null;
      return page;
    });
    return { items, closing };
  }
}
