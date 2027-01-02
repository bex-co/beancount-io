import { parseLedgerId } from "@/shared/str";
import type {
  OverviewPublic,
  IncomeStatementDataPublic,
  BalanceSheetDataPublic,
  TrialBalanceDataPublic,
} from "@/foundation/ledger-api-types";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import {
  accountBalanceSeries,
  accountHierarchy,
  balanceAsOf,
  buildPriceMap,
  clampDirectives,
  balanceSheetCap,
  closeCurrentEarnings,
  collectLedgerCommodities,
  filterDirectivesAsync,
  intervalTotals,
  localTodayStr,
  parseTimeWindow,
  parseFavaOptions,
  periodEquityView,
  postedAccountsOutsideRoots,
  stockKeptEntries,
  resolveConversion,
  TimeFilterParseError,
  AdvancedFilterParseError,
  trialBalanceLines,
  valuesCurrency,
  windowEndInclusive,
  type FiscalYearEndOption,
  type IntervalKey,
  type IntervalWindow,
  type PriceMap,
  type ReportAccounts,
} from "@/foundation/rustledger";
import { isValidLeafAccount } from "@/foundation/rustledger/stock-account-names";
import {
  loadCachedFileMapForRepo,
  type GiteaCommitClient,
} from "@/foundation/clients/load-cached-ledger-file-map";
import type { CacheHelper } from "@/shared/cache";
import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import { buildLedgerSnapshot } from "./ledger-snapshot";

type BaseParams = { ledgerId: string; userId: string | undefined };
type ConversionParams = {
  account?: string;
  filter?: string;
  time?: string;
  conversion?: string;
  interval?: string;
};

/**
 * A statement's interval totals and account trees. Income and expenses are
 * flows: each posting is valued on its own date, in the trees and the rows
 * alike, so the rows add up to the trees at every interval (w1/m49).
 */
function statementBuilders(
  directives: DirectiveJson[],
  key: IntervalKey,
  target: string,
  priceMap: PriceMap,
  roots: ReportAccounts["roots"],
  window: IntervalWindow | undefined,
  valuationDate: string | undefined,
  fiscalYearEnd: FiscalYearEndOption,
) {
  const flowRoots = [roots.income, roots.expenses];
  return {
    periodic: (prefixes: string[]) =>
      intervalTotals(directives, key, prefixes, target, priceMap, window, {
        flowRoots,
        fiscalYearEnd,
      }),
    tree: (root: string) =>
      accountHierarchy(directives, root, target, priceMap, valuationDate, {
        flowRoots,
      }),
  };
}

export class LedgerFinanceService {
  constructor(
    private readonly giteaClientFactory: IGiteaClientFactory,
    private readonly cacheHelper: CacheHelper,
  ) {}

  async getOverview(
    params: BaseParams & ConversionParams,
  ): Promise<OverviewPublic> {
    const { ledgerId, userId, account, filter, time, conversion, interval } =
      params;

    const {
      directives: rawDirectives,
      priceMap,
      valuationDate,
      window,
      operatingCurrencies,
      allCommodities,
      roots,
      fiscalYearEnd,
    } = await this.loadReportDirectives(ledgerId, userId, {
      account,
      filter,
      time,
    });
    const { directives, target } = resolveConversion(
      conversion,
      rawDirectives,
      operatingCurrencies,
      allCommodities,
    );
    const key = (interval ?? "month") as IntervalKey;
    const today = localTodayStr();
    const cumulative = (prefixes: string[]) =>
      accountBalanceSeries(
        directives,
        key,
        prefixes,
        target,
        priceMap,
        window,
        { today, fiscalYearEnd },
      );
    const { periodic, tree } = statementBuilders(
      directives,
      key,
      target,
      priceMap,
      roots,
      window,
      valuationDate,
      fiscalYearEnd,
    );
    return {
      as_of: balanceAsOf(directives, key, window, { today, fiscalYearEnd }),
      net_worth_data: cumulative([roots.assets, roots.liabilities]),
      assets_data: cumulative([roots.assets]),
      assets_hierarchy_data: tree(roots.assets),
      liabilities_data: cumulative([roots.liabilities]),
      liabilities_hierarchy_data: tree(roots.liabilities),
      expenses_interval_data: periodic([roots.expenses]),
      expenses_hierarchy_data: tree(roots.expenses),
      expenses_data: cumulative([roots.expenses]),
      income_interval_data: periodic([roots.income]),
      income_hierarchy_data: tree(roots.income),
      income_data: cumulative([roots.income]),
    };
  }

  async getIncomeStatement(
    params: BaseParams & ConversionParams,
  ): Promise<IncomeStatementDataPublic> {
    const { ledgerId, userId, account, filter, time, conversion, interval } =
      params;

    const {
      directives: rawDirectives,
      priceMap,
      valuationDate,
      window,
      operatingCurrencies,
      allCommodities,
      roots,
      fiscalYearEnd,
    } = await this.loadReportDirectives(ledgerId, userId, {
      account,
      filter,
      time,
    });
    const { directives, target } = resolveConversion(
      conversion,
      rawDirectives,
      operatingCurrencies,
      allCommodities,
    );
    const key = (interval ?? "month") as IntervalKey;
    const { periodic, tree } = statementBuilders(
      directives,
      key,
      target,
      priceMap,
      roots,
      window,
      valuationDate,
      fiscalYearEnd,
    );
    const unrooted = postedAccountsOutsideRoots(
      directives,
      Object.values(roots),
    );
    return {
      net_profit_data: periodic([roots.income, roots.expenses]).map((row) => ({
        date: row.date,
        balance: row.balance,
      })),
      income_data: periodic([roots.income]),
      expenses_data: periodic([roots.expenses]),
      income_hierarchy_data: tree(roots.income),
      expenses_hierarchy_data: tree(roots.expenses),
      ...(unrooted.length > 0 && { unrooted_accounts: unrooted }),
    };
  }

  async getBalanceSheet(
    params: BaseParams & ConversionParams,
  ): Promise<BalanceSheetDataPublic> {
    const { ledgerId, userId, account, filter, time, conversion, interval } =
      params;

    const {
      directives: rawDirectives,
      priceMap,
      valuationDate,
      window,
      operatingCurrencies,
      allCommodities,
      roots,
      clamp,
      unrealizedAccount,
      fiscalYearEnd,
    } = await this.loadReportDirectives(ledgerId, userId, {
      account,
      filter,
      time,
    });
    const { directives, target } = resolveConversion(
      conversion,
      rawDirectives,
      operatingCurrencies,
      allCommodities,
    );
    // Conversions and unrealized gains, as Fava's `Tree.cap` adds them, on
    // the clamped stream and the whole one alike (w21/710).
    const equityDirectives = closeCurrentEarnings(
      balanceSheetCap(
        directives,
        clamp,
        `${roots.equity}:${unrealizedAccount}`,
        window?.end,
      ),
      clamp,
    );
    const key = (interval ?? "month") as IntervalKey;
    const cumulative = (prefixes: string[]) =>
      accountBalanceSeries(
        directives,
        key,
        prefixes,
        target,
        priceMap,
        window,
        { fiscalYearEnd },
      );
    const unrooted = postedAccountsOutsideRoots(
      directives,
      Object.values(roots),
    );
    return {
      net_worth_data: cumulative([roots.assets, roots.liabilities]),
      assets_data: cumulative([roots.assets]),
      liabilities_data: cumulative([roots.liabilities]),
      equity_data: accountBalanceSeries(
        equityDirectives,
        key,
        [roots.equity],
        target,
        priceMap,
        window,
        { fiscalYearEnd },
      ),
      assets_hierarchy_data: accountHierarchy(
        directives,
        roots.assets,
        target,
        priceMap,
        valuationDate,
      ),
      liabilities_hierarchy_data: accountHierarchy(
        directives,
        roots.liabilities,
        target,
        priceMap,
        valuationDate,
      ),
      equity_hierarchy_data: accountHierarchy(
        equityDirectives,
        roots.equity,
        target,
        priceMap,
        valuationDate,
      ),
      ...(unrooted.length > 0 && { unrooted_accounts: unrooted }),
    };
  }

  async getTrialBalance(
    params: BaseParams & ConversionParams,
  ): Promise<TrialBalanceDataPublic> {
    const { ledgerId, userId, account, filter, time, conversion } = params;

    // The engine computes the account hierarchies directly, valuing each
    // in the target currency via the price map, over the (possibly clamped)
    // directive stream.
    const {
      directives: rawDirectives,
      unclamped,
      priceMap,
      valuationDate,
      window,
      operatingCurrencies,
      allCommodities,
      roots,
      clamp,
      ledgerErrors,
    } = await this.loadReportDirectives(ledgerId, userId, {
      account,
      filter,
      time,
    });
    // Resolve fava's conversion keyword into the value `target` the lot-aware
    // accountHierarchy applies: "at_cost"/"at_value"/"units" keywords, or a
    // currency code (default = the operating currency).
    const { directives, target } = resolveConversion(
      conversion,
      rawDirectives,
      operatingCurrencies,
      allCommodities,
    );
    // Income and expenses value each posting on its own date, as the income
    // statement does; the valuation line takes the translation (w1/m49).
    const tree = (root: string, stream = directives) =>
      accountHierarchy(stream, root, target, priceMap, valuationDate, {
        flowRoots: [roots.income, roots.expenses],
      });
    // Valued, the trees net through two lines, valuation and the
    // rounding the ledger's tolerance accepted (w1/305), and the clamp's
    // conversion booking and opening plugs fold into the first, as `bea`'s
    // do: with and without `time` the equity tree is the booked equity and
    // the lines are the same (w1/291, w1/296). `units` values nothing and
    // keeps the clamp's entries.
    const valued = target !== "units" && target !== "units_by_cost";
    const view = valued
      ? periodEquityView(directives, clamp, (currency) =>
          valuesCurrency(currency, target, priceMap, valuationDate),
        )
      : { directives, keptPlugs: true };
    const booked = view.directives;
    const trees = {
      income_hierarchy_data: tree(roots.income),
      liabilities_hierarchy_data: tree(roots.liabilities),
      equity_hierarchy_data: tree(roots.equity, booked),
      expenses_hierarchy_data: tree(roots.expenses),
      assets_hierarchy_data: tree(roots.assets),
    };
    const unrooted = postedAccountsOutsideRoots(booked, Object.values(roots));
    const otherRoots = new Set(
      unrooted.map((account) => account.split(":", 1)[0]),
    );
    const otherTrees = otherRoots.size
      ? tree("", booked).children.filter(({ account }) =>
          otherRoots.has(account),
        )
      : [];
    // Without their plugs, the opening legs carry the earlier transactions'
    // rounding too, so it is counted from the ledger's start.
    const rounded =
      window && !view.keptPlugs
        ? unclamped.filter(({ date }) => date < window.end)
        : booked;
    // Withheld with ledger errors: they would absorb an unbalanced entry.
    const lines =
      valued && !ledgerErrors
        ? trialBalanceLines(
            [...Object.values(trees), ...otherTrees],
            rounded,
            target,
            priceMap,
            valuationDate,
          )
        : null;
    return {
      ...trees,
      ...(otherTrees.length > 0 && { other_hierarchy_data: otherTrees }),
      valuation_adjustment: lines?.valuation_adjustment ?? null,
      rounding_residual: lines?.rounding_residual ?? null,
    };
  }

  private async loadSnapshot(
    ledgerId: string,
    userId: string | undefined,
    filter?: string,
  ) {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { files, entryPoint, repoPaths } = await loadCachedFileMapForRepo(
      client as GiteaCommitClient,
      this.cacheHelper,
      ledgerOwner,
      ledgerName,
    );
    const snapshot = await buildLedgerSnapshot(
      files,
      entryPoint,
      repoPaths,
      filter,
    );
    return {
      ...snapshot,
      // Fava 1.31 uses Beancount's gains account. Keep explicitly configured
      // legacy Fava accounts when the ledger leaves the Beancount option unset.
      unrealizedAccount:
        snapshot.reportAccounts.unrealizedAccount ??
        legacyUnrealizedAccount(snapshot.directives),
    };
  }

  /**
   * Load the directive stream for a balance-summing report, applying Fava's
   * full `get_filtered(account, filter, time)`:
   *
   *  - account/filter are the pure directive-in/out filters
   *    ({@link filterDirectives}).
   *  - `time` (when set) applies the `TimeFilter` summarization via
   *    {@link clampDirectives} — synthesizing the opening/retained-earnings/
   *    conversion entries beancount's `summarize.clamp_opt` produces — and
   *    returns the `[begin, end)` window so the chart series use `complete=false`
   *    interval boundaries ({@link IntervalWindow}).
   *
   * This replaces the former Python-fava fallback: the engine now handles every
   * filter combination in-process.
   */
  private async loadReportDirectives(
    ledgerId: string,
    userId: string | undefined,
    selectors: { account?: string; filter?: string; time?: string },
  ): Promise<{
    directives: DirectiveJson[];
    /** The account- and advanced-filtered stream, before the time clamp. */
    unclamped: DirectiveJson[];
    priceMap: PriceMap;
    operatingCurrencies: readonly string[];
    /** Every commodity in the FULL snapshot (w23-routine/156 conversion check). */
    allCommodities: Set<string>;
    roots: ReportAccounts["roots"];
    clamp: ReportAccounts["clamp"];
    /** The equity account leaf for unrealized gains. */
    unrealizedAccount: string;
    /** The `fiscal-year-end` option as `MM-DD`, for the fiscal intervals. */
    fiscalYearEnd: FiscalYearEndOption;
    window?: IntervalWindow;
    /** Price date for tree balances; latest prices when absent. */
    valuationDate?: string;
    /** Whether the ledger has an error bean-check fails on (not a warning). */
    ledgerErrors: boolean;
  }> {
    const {
      directives,
      errors,
      options,
      reportAccounts,
      fiscalYearEnd,
      unrealizedAccount,
    } = await this.loadSnapshot(ledgerId, userId, selectors.filter);
    const ledgerErrors = errors.some((error) => error.severity !== "warning");
    const { roots, clamp } = reportAccounts;
    const operatingCurrencies = options.operating_currencies ?? [];
    // Fava values every report against the FULL ledger's price map
    // (`FilteredLedger.ledger.prices`), NOT the filtered/clamped stream — a
    // `time` filter that truncates future `Price` directives must not lose them
    // for at-cost valuation. Build the price map once from the unfiltered
    // snapshot and thread it through.
    const priceMap = buildPriceMap(directives);
    // Conversion targets validate against the FULL snapshot's commodities
    // (w23-routine/156) — like the price map, a filter must not hide a currency.
    const allCommodities = collectLedgerCommodities(directives);
    try {
      // Apply account + advanced filters first (Fava's filter order), leaving
      // the time filter for the clamp so we can also capture its date window.
      // A transaction the engine could not book is in no balance (w21/678).
      // Stock keeps a failed sale with no postings, so its month is still in
      // the span, and leaves out one it refuses before booking (w31-routine/312).
      // Prices and commodities above keep the full stream.
      const filtered = await filterDirectivesAsync(
        stockKeptEntries(directives),
        {
          account: selectors.account,
          filter: selectors.filter,
        },
      );
      // Fava applies the TimeFilter only when `time` is truthy (`if time:`); the
      // dashboard sends an empty string for "no time filter", so treat that (and
      // undefined) as no filter rather than trying to parse "".
      if (!selectors.time) {
        return {
          directives: filtered,
          unclamped: filtered,
          priceMap,
          operatingCurrencies,
          allCommodities,
          roots,
          clamp,
          unrealizedAccount,
          fiscalYearEnd,
          ledgerErrors,
        };
      }
      const window = parseTimeWindow(selectors.time, fiscalYearEnd);
      // Thread the derived clamp account names so the synthesized opening/
      // retained-earnings/conversion entries land under the ledger's actual
      // equity root and the income-statement predicate uses the real
      // income/expenses roots.
      const clamped = clampDirectives(
        filtered,
        window.begin,
        window.end,
        reportAccounts.clamp,
      );
      return {
        directives: clamped,
        unclamped: filtered,
        priceMap,
        operatingCurrencies,
        allCommodities,
        roots,
        clamp,
        unrealizedAccount,
        fiscalYearEnd,
        window,
        valuationDate: windowEndInclusive(window),
        ledgerErrors,
      };
    } catch (error) {
      if (
        error instanceof TimeFilterParseError ||
        error instanceof AdvancedFilterParseError
      ) {
        throw new BadUserInputError(error.message);
      }
      throw error;
    }
  }
}

/**
 * Fava's legacy `unrealized` option, Beancount's default when it is absent.
 * The option is free text, so a value that is no account name falls back too,
 * as an invalid `account_unrealized_gains` does.
 */
function legacyUnrealizedAccount(directives: DirectiveJson[]): string {
  const fallback = "Earnings:Unrealized";
  const legacy = parseFavaOptions(directives, fallback).unrealized;
  return isValidLeafAccount(legacy) ? legacy : fallback;
}
