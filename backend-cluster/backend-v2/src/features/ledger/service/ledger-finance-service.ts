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
  resolveGainsBounds,
} from "@/features/ledger/utils/gains";
import type { GainsResult } from "@/features/ledger/utils/gains";
import { assertValidAccountPattern } from "@/features/ledger/utils/account-matcher";
import { BadUserInputError, echoValue } from "@/shared/errors";
import type {
  OverviewPublic,
  IncomeStatementDataPublic,
  BalanceSheetDataPublic,
  TrialBalanceDataPublic,
} from "@/foundation/fava";
import {
  DirectiveType,
  type AccountJournalClosingPublic,
  type AccountJournalEntryPublic,
  type BeancountOptionsPublic,
  type FavaApiClient,
  type JournalTransactionPublic,
} from "@/foundation/fava";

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
   * The same reports with the ledger's operating currencies, read under the
   * one authorization: an agent summary's headline currency defers to them
   * (w1/216).
   */
  getOverviewForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<WithOperatingCurrencies<OverviewPublic>>;

  getIncomeStatementForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<WithOperatingCurrencies<IncomeStatementDataPublic>>;

  getBalanceSheetForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<WithOperatingCurrencies<BalanceSheetDataPublic>>;
}

/** A report and the ledger's declared `operating_currency`, in order. */
export type WithOperatingCurrencies<T> = {
  data: T;
  operatingCurrencies: string[];
};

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
    if (conversion !== undefined && target !== null) {
      await this.assertLedgerNamesCurrency(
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
      unwrapFavaResponse(
        favaApiClient.shell.queryShellPost(ledgerOwner, ledgerName, {
          query: HOLDINGS_PRICE_CURRENCIES_QUERY,
        }),
        "get ledger price currencies",
      ),
    ]);
    const result = queryResult.result;
    if (!("types" in result && "rows" in result)) {
      throw new InternalServerError("Holdings query returned no table");
    }
    type Cell = string | number | boolean | null | Record<string, unknown>;
    const asOf = new Date().toISOString().slice(0, 10);
    const prices =
      "rows" in priceResult.result ? (priceResult.result.rows as Cell[][]) : [];
    const valued = valueHoldingRows({
      columns: result.types.map((col) => col.name),
      rows: result.rows as Cell[][],
      prices,
      conversionTarget: target,
      asOf,
    });
    return composeHoldings({
      ...valued,
      prices,
      priceCurrencies:
        "rows" in priceCurrencyResult.result
          ? (priceCurrencyResult.result.rows as Cell[][])
          : [],
      operatingCurrencies: operating,
      groupBy: groupBy ?? "account",
      account,
      roots: this.rootsOf(options),
      positionRoots: [
        options?.name_assets ?? "Assets",
        options?.name_liabilities ?? "Liabilities",
      ],
      conversionTarget: target,
      asOf,
    });
  }

  /**
   * Refuse a conversion to a currency the ledger never names (w1/204, w31-routine/039).
   * Interpolated into the BQL price lookup, a typo or a lowercase `usd` found
   * no price and answered `valuation: "partial"` as if it were a real target;
   * on an empty register root, the early return skipped the ledger service's
   * check altogether. The statements refuse the same values in the ledger
   * service (w23-routine/156), so the set is read here: posting and cost currencies,
   * both sides of every price pair, and the operating currencies.
   */
  private async assertLedgerNamesCurrency(
    favaApiClient: Pick<FavaApiClient, "reports">,
    ledgerOwner: string,
    ledgerName: string,
    target: string,
    operating: readonly string[],
    allowedModes: readonly string[] = [],
  ): Promise<void> {
    if (operating.includes(target)) return;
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
    if (known.has(target)) return;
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

  private rootsOf(options: BeancountOptionsPublic): string[] {
    return [
      options.name_assets,
      options.name_liabilities,
      options.name_equity,
      options.name_income,
      options.name_expenses,
    ].filter((root): root is string => typeof root === "string");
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
    const roots = this.rootsOf(options);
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
  ): Promise<WithOperatingCurrencies<OverviewPublic>> {
    return this.withOperatingCurrencies(params, (client, owner, name, rest) =>
      unwrapFavaResponse(
        client.reports.getLedgerOverview(owner, name, filterNullish(rest)),
        "get ledger overview",
      ),
    );
  }

  getIncomeStatementForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<WithOperatingCurrencies<IncomeStatementDataPublic>> {
    return this.withOperatingCurrencies(params, (client, owner, name, rest) =>
      unwrapFavaResponse(
        client.reports.getLedgerIncomeStatement(
          owner,
          name,
          filterNullish(rest),
        ),
        "get ledger income statement",
      ),
    );
  }

  getBalanceSheetForSummary(
    params: BaseParams & ConversionParams,
  ): Promise<WithOperatingCurrencies<BalanceSheetDataPublic>> {
    return this.withOperatingCurrencies(params, (client, owner, name, rest) =>
      unwrapFavaResponse(
        client.reports.getLedgerBalanceSheet(owner, name, filterNullish(rest)),
        "get ledger balance sheet",
      ),
    );
  }

  /**
   * A report read beside the options read, under one authorization and one
   * client (w1/216): a month whose balances all named USD, IRAUSD and VACHR
   * reported in IRAUSD, the first key, on a USD ledger.
   */
  private async withOperatingCurrencies<T>(
    params: BaseParams & ConversionParams,
    read: (
      client: FavaApiClient,
      ledgerOwner: string,
      ledgerName: string,
      rest: Omit<BaseParams & ConversionParams, "ledgerId" | "identity">,
    ) => Promise<T>,
  ): Promise<WithOperatingCurrencies<T>> {
    const { ledgerId, identity, ...rest } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
    );
    const [data, options] = await Promise.all([
      read(favaApiClient, ledgerOwner, ledgerName, rest),
      this.reportOptions(favaApiClient, ledgerOwner, ledgerName),
    ]);
    return { data, operatingCurrencies: options?.operating_currency ?? [] };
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
    const [options, transactions, windowed] = await Promise.all([
      this.reportOptions(favaApiClient, ledgerOwner, ledgerName),
      this.journalTransactions(favaApiClient, ledgerOwner, ledgerName),
      time
        ? this.journalTransactions(favaApiClient, ledgerOwner, ledgerName, time)
        : null,
    ]);
    return composeGains({
      transactions,
      window:
        windowed === null
          ? null
          : new Set(windowed.map((entry) => entry.entry_hash)),
      account,
      roots: this.rootsOf(options),
      start,
      end,
    });
  }

  /** The transactions in `time`'s window, or all of them; newest-first, all pages. */
  private async journalTransactions(
    favaApiClient: Pick<FavaApiClient, "journal">,
    ledgerOwner: string,
    ledgerName: string,
    time?: string,
  ): Promise<JournalTransactionPublic[]> {
    const items = await this.pageAll((offset) =>
      unwrapFavaResponse(
        favaApiClient.journal.getJournal(ledgerOwner, ledgerName, {
          ...filterNullish({ time }),
          directive_types: [DirectiveType.Transaction],
          limit: 1000,
          offset,
        }),
        "get ledger transactions",
      ),
    );
    return items.flatMap((item) =>
      item.directive_type === DirectiveType.Transaction
        ? [item as JournalTransactionPublic]
        : [],
    );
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
