import {
  Arg,
  Args,
  ArgsType,
  Ctx,
  Field,
  ObjectType,
  Query,
  Resolver,
} from "type-graphql";
import { GAINS_ACCOUNT_DESCRIPTION } from "@/features/ledger/utils/account-filter-description";
import { REGISTER_ROWS_DESCRIPTION } from "@/features/ledger/utils/register";
import { FAVA_TIME_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";
import { AllowAnonymous } from "@/server/graphql/authenticated";
import { IContext } from "@/server/graphql/context";
import { filterNullish } from "@/shared/tools";
import { BadUserInputError, echoValue } from "@/shared/errors";
import { resolveGroupBy } from "@/features/ledger/utils/query-param-alias";
import { GraphQLJSONObject } from "graphql-scalars";
import {
  DateAndBalance,
  ConversionArgs,
  MISSING_PRICE_DATES_DESCRIPTION,
  MissingPriceDate,
  missingPriceDates,
  TrialBalanceArgs,
} from "./ledger-report-resolver.types";
import type { ILedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";

interface ApiTreeNode {
  account: string;
  balance: Record<string, string>;
  balance_children: Record<string, string>;
  children: ApiTreeNode[];
  has_txns: boolean;
  cost?: Record<string, string> | null;
  cost_children?: Record<string, string> | null;
}

/** An interval of a flow series; resolves as `DateAndBalance` does. */
@ObjectType({ simpleResolvers: true })
class DateAndBalanceWithAccountBalance {
  @Field(() => String)
  date: string;

  @Field(() => GraphQLJSONObject)
  balance: Record<string, string>;

  @Field(() => GraphQLJSONObject)
  accountBalances: Record<string, Record<string, string>>;

  @Field(() => [MissingPriceDate], {
    nullable: true,
    description: MISSING_PRICE_DATES_DESCRIPTION,
  })
  missingPriceDates?: MissingPriceDate[];
}

@ObjectType()
class SerializableTreeNode {
  @Field(() => String)
  account: string;

  @Field(() => GraphQLJSONObject)
  balance: Record<string, string>;

  @Field(() => GraphQLJSONObject)
  balanceChildren: Record<string, string>;

  @Field(() => [GraphQLJSONObject])
  children: SerializableTreeNode[];

  @Field(() => Boolean)
  hasTxns: boolean;

  @Field(() => GraphQLJSONObject, { nullable: true })
  cost?: Record<string, string>;

  @Field(() => GraphQLJSONObject, { nullable: true })
  costChildren?: Record<string, string>;
}

@ObjectType()
class LedgerOverview {
  @Field(() => [DateAndBalance])
  netWorthData: DateAndBalance[];

  @Field(() => [DateAndBalance])
  assetsData: DateAndBalance[];

  @Field(() => SerializableTreeNode)
  assetsHierarchyData: SerializableTreeNode;

  @Field(() => [DateAndBalance])
  liabilitiesData: DateAndBalance[];

  @Field(() => SerializableTreeNode)
  liabilitiesHierarchyData: SerializableTreeNode;

  @Field(() => [DateAndBalanceWithAccountBalance])
  incomeIntervalData: DateAndBalanceWithAccountBalance[];

  @Field(() => SerializableTreeNode)
  incomeHierarchyData: SerializableTreeNode;

  @Field(() => [DateAndBalance])
  incomeData: DateAndBalance[];

  @Field(() => [DateAndBalanceWithAccountBalance])
  expensesIntervalData: DateAndBalanceWithAccountBalance[];

  @Field(() => SerializableTreeNode)
  expensesHierarchyData: SerializableTreeNode;

  @Field(() => [DateAndBalance])
  expensesData: DateAndBalance[];
}

@ObjectType()
class BalanceSheetData {
  @Field(() => [DateAndBalance])
  netWorthData: DateAndBalance[];

  @Field(() => [DateAndBalance])
  assetsData: DateAndBalance[];

  @Field(() => [DateAndBalance])
  liabilitiesData: DateAndBalance[];

  @Field(() => [DateAndBalance])
  equityData: DateAndBalance[];

  @Field(() => SerializableTreeNode)
  assetsHierarchyData: SerializableTreeNode;

  @Field(() => SerializableTreeNode)
  liabilitiesHierarchyData: SerializableTreeNode;

  @Field(() => SerializableTreeNode)
  equityHierarchyData: SerializableTreeNode;

  @Field(() => [String], {
    nullable: true,
    description:
      "Posted accounts omitted because they sit outside the entry file's roots.",
  })
  unrootedAccounts?: string[];
}

@ObjectType()
class IncomeStatementData {
  @Field(() => [DateAndBalance])
  netProfitData: DateAndBalance[];

  @Field(() => [DateAndBalanceWithAccountBalance])
  incomeData: DateAndBalanceWithAccountBalance[];

  @Field(() => [DateAndBalanceWithAccountBalance])
  expensesData: DateAndBalanceWithAccountBalance[];

  @Field(() => SerializableTreeNode)
  incomeHierarchyData: SerializableTreeNode;

  @Field(() => SerializableTreeNode)
  expensesHierarchyData: SerializableTreeNode;

  @Field(() => [String], {
    nullable: true,
    description:
      "Posted accounts omitted because they sit outside the entry file's roots.",
  })
  unrootedAccounts?: string[];
}

@ObjectType()
class TrialBalanceData {
  @Field(() => SerializableTreeNode)
  incomeHierarchyData: SerializableTreeNode;

  @Field(() => SerializableTreeNode)
  liabilitiesHierarchyData: SerializableTreeNode;

  @Field(() => SerializableTreeNode)
  equityHierarchyData: SerializableTreeNode;

  @Field(() => SerializableTreeNode)
  expensesHierarchyData: SerializableTreeNode;

  @Field(() => SerializableTreeNode)
  assetsHierarchyData: SerializableTreeNode;

  @Field(() => [SerializableTreeNode], {
    nullable: true,
    description:
      "Trees for posted accounts outside the entry file's five roots, sorted by root.",
  })
  otherHierarchyData?: SerializableTreeNode[];

  @Field(() => GraphQLJSONObject, {
    nullable: true,
    description:
      "What valuing leaves the roots unbalanced by, negated per currency (a holding's unrealized gain, a currency's translation, at cost a priced exchange's conversion). All roots plus this and roundingResidual sum to zero. {} when there is none. The equity tree leaves the time filter's conversion booking and opening plugs to it. Null under units and units_by_cost, with ledger errors, and while a root holds a commodity the conversion could not value.",
  })
  valuationAdjustment: Record<string, string> | null;

  @Field(() => GraphQLJSONObject, {
    nullable: true,
    description:
      "The rest of what the roots leave unbalanced, negated per currency. It is the rounding Beancount's tolerance accepted in transactions no price weighs (two 3.333 USD legs against -6.67 USD leave 0.004 USD), valued like the roots. With a time filter it counts earlier transactions too, unless the opening plugs stay. {} when there is none. Null whenever valuationAdjustment is.",
  })
  roundingResidual: Record<string, string> | null;
}

@ArgsType()
class IncomeStatementArgs extends ConversionArgs {}

@ArgsType()
class HoldingsArgs {
  @Field(() => String, { nullable: true })
  account?: string;

  // No default: an omitted conversion values in the operating currency
  // when the ledger declares exactly one, else each group's held
  // currency — as on REST and MCP.
  @Field(() => String, { nullable: true })
  conversion?: string;

  // No defaultValue: a defaulted groupBy would false-split against an
  // explicit group_by, so the default applies after the fold (w23-routine/144).
  @Field(() => String, { nullable: true })
  groupBy?: string;

  // Twin (w23-routine/144): the read echoes group_by.
  @Field(() => String, {
    nullable: true,
    description: "Alias of groupBy, as the read echoes it.",
  })
  group_by?: string;
}

@ObjectType()
class HoldingsMoney {
  @Field(() => String)
  number: string;

  @Field(() => String)
  currency: string;
}

@ObjectType()
class HoldingsGroup {
  @Field(() => String, { nullable: true })
  account?: string;

  @Field(() => [String], { nullable: true })
  accounts?: string[];

  @Field(() => String)
  commodity: string;

  @Field(() => HoldingsMoney)
  units: HoldingsMoney;

  // Null when part of the group was bought with a price but no cost (w1/253),
  // or when its long and short lots net to zero units (w1/292).
  @Field(() => HoldingsMoney, { nullable: true })
  averageCost: HoldingsMoney | null;

  @Field(() => HoldingsMoney, { nullable: true })
  costBasis: HoldingsMoney | null;

  @Field(() => HoldingsMoney)
  marketValue: HoldingsMoney;

  @Field(() => HoldingsMoney, { nullable: true })
  price?: HoldingsMoney | null;
}

@ObjectType()
class MissingPriceLeg {
  @Field(() => String)
  from: string;

  @Field(() => String)
  to: string;
}

@ObjectType()
class HoldingsData {
  @Field(() => String)
  groupBy: string;

  @Field(() => [HoldingsGroup])
  groups: HoldingsGroup[];

  @Field(() => GraphQLJSONObject)
  totals: {
    cost_basis: Record<string, string>;
    market_value: Record<string, string>;
  };

  @Field(() => Boolean, {
    description:
      "False when a group's cost basis is unknown; totals.cost_basis then leaves it out",
  })
  costBasisComplete: boolean;

  @Field(() => String)
  valuation: string;

  @Field(() => [MissingPriceLeg])
  missingPrices: MissingPriceLeg[];

  @Field(() => [String])
  missingPriceSummary: string[];

  @Field(() => String)
  asOf: string;
}

@ArgsType()
class RegisterArgs {
  @Field(() => String)
  account: string;

  @Field(() => String, { nullable: true, description: FAVA_TIME_DESCRIPTION })
  time?: string;

  // No default: an omitted conversion values in the operating currency
  // when the ledger declares exactly one, else each row's held
  // currencies — as on REST and MCP.
  @Field(() => String, { nullable: true })
  conversion?: string;
}

/** A lot label (w1/408, w1/409): what tells two lots with one cost and date apart. */
const LOT_LABEL_DESCRIPTION =
  'The lot\'s label ({100 USD, "grant-1"}), null without one; it tells apart lots with the same cost and date, such as two grants vested on one day.';

@ObjectType()
class RegisterCost {
  @Field(() => String)
  number: string;

  @Field(() => String)
  currency: string;

  @Field(() => String)
  date: string;

  @Field(() => String, {
    nullable: true,
    description: LOT_LABEL_DESCRIPTION,
  })
  label?: string | null;
}

@ObjectType()
class RegisterPosting {
  @Field(() => String)
  account: string;

  @Field(() => HoldingsMoney)
  amount: HoldingsMoney;

  @Field(() => RegisterCost, { nullable: true })
  cost?: RegisterCost | null;
}

@ObjectType()
class RegisterAssertion {
  @Field(() => String)
  account: string;

  @Field(() => String)
  number: string;

  @Field(() => String)
  currency: string;
}

@ObjectType()
class RegisterRow {
  @Field(() => String)
  date: string;

  @Field(() => String, { description: REGISTER_ROWS_DESCRIPTION })
  entry: string;

  @Field(() => String, { nullable: true })
  payee?: string | null;

  @Field(() => String, { nullable: true })
  narration?: string | null;

  @Field(() => [RegisterPosting])
  postings: RegisterPosting[];

  @Field(() => GraphQLJSONObject)
  change: Record<string, string>;

  @Field(() => GraphQLJSONObject)
  balance: Record<string, string>;

  @Field(() => RegisterAssertion, {
    nullable: true,
    description:
      "A balance row's asserted account and amount; the row moves nothing, so it has no postings. Null on transaction rows.",
  })
  asserted?: RegisterAssertion | null;

  @Field(() => HoldingsMoney, {
    nullable: true,
    description:
      "A failed balance assertion's accumulated minus asserted amount; null when the check passed and on transaction rows.",
  })
  difference?: HoldingsMoney | null;
}

@ObjectType()
class RegisterData {
  @Field(() => String, { nullable: true })
  account?: string | null;

  @Field(() => [RegisterRow])
  rows: RegisterRow[];
}

@ArgsType()
class CapitalGainsArgs {
  @Field(() => String, {
    nullable: true,
    description: GAINS_ACCOUNT_DESCRIPTION,
  })
  account?: string;

  @Field(() => String, { nullable: true, description: FAVA_TIME_DESCRIPTION })
  time?: string;

  @Field(() => String, { nullable: true })
  fromDate?: string;

  @Field(() => String, { nullable: true })
  toDate?: string;
}

@ObjectType()
class GainsRow {
  @Field(() => String)
  account: string;

  @Field(() => String)
  commodity: string;

  @Field(() => String, { nullable: true })
  acquired?: string | null;

  @Field(() => String, {
    nullable: true,
    description: LOT_LABEL_DESCRIPTION,
  })
  label?: string | null;

  @Field(() => String)
  sold: string;

  @Field(() => Number, { nullable: true })
  heldDays?: number | null;

  @Field(() => Boolean, { nullable: true })
  longHeld?: boolean | null;

  @Field(() => HoldingsMoney)
  quantity: HoldingsMoney;

  @Field(() => HoldingsMoney)
  proceeds: HoldingsMoney;

  @Field(() => HoldingsMoney)
  basis: HoldingsMoney;

  @Field(() => HoldingsMoney)
  gain: HoldingsMoney;
}

@ObjectType()
class GainsUnpricedReduction {
  @Field(() => String)
  date: string;

  @Field(() => String, {
    description:
      "The reducing transaction's entry hash; getEntryContext returns its file, line and text.",
  })
  entryHash: string;

  @Field(() => String)
  account: string;

  @Field(() => String)
  commodity: string;

  @Field(() => String, { nullable: true })
  acquired?: string | null;

  @Field(() => String, {
    nullable: true,
    description: LOT_LABEL_DESCRIPTION,
  })
  label?: string | null;

  @Field(() => HoldingsMoney)
  quantity: HoldingsMoney;

  @Field(() => HoldingsMoney, {
    description: "The lot's booked cost per unit.",
  })
  cost: HoldingsMoney;
}

@ObjectType()
class GainsLotDatedAfterSale {
  @Field(() => String)
  date: string;

  @Field(() => String, {
    description:
      "The sale's entry hash; getEntryContext returns its file, line and text.",
  })
  entryHash: string;

  @Field(() => String)
  account: string;

  @Field(() => String)
  commodity: string;

  @Field(() => String, {
    description: "The lot's date, which is after the sale.",
  })
  acquired: string;

  @Field(() => String, {
    nullable: true,
    description: LOT_LABEL_DESCRIPTION,
  })
  label?: string | null;
}

@ObjectType()
class GainsData {
  @Field(() => [GainsRow], {
    description:
      "One row per closed lot. An entry that undoes a sale is a row that takes it back: quantity, proceeds, basis and gain are negative, sold is the day it was undone, and acquired, heldDays, longHeld and its total are the undone sale's.",
  })
  rows: GainsRow[];

  @Field(() => [GainsUnpricedReduction], {
    description:
      "Lot reductions without a price that may have booked a gain the rows and totals leave out, because no proceeds were stated: a sale to cash, a lot sold and bought back at another cost in one transaction, a split with cash for a fraction, a merger paid partly in cash. One that carries its basis along is not listed: a split, an own-account transfer, a return of capital, a ticker change, a stock-for-stock merger. Adding @ PRICE to the posting reports all its units as sold; where only a part was, record the split or the transfer whole and sell that part in a transaction of its own. A negative quantity undoes a sale, which stays counted until that entry has the sale's price; an undone purchase is no sale and needs none.",
  })
  unpricedReductions: GainsUnpricedReduction[];

  @Field(() => [GainsLotDatedAfterSale], {
    description:
      "Sales of a lot dated after them, which only a hand edit writes: each one's row has no holding period (heldDays and longHeld null) and its gain totals under holding_unknown, never a negative hold. Correct the lot's date where the lot was acquired.",
  })
  lotsDatedAfterSale: GainsLotDatedAfterSale[];

  @Field(() => [String], {
    description:
      "One line when account leaves no row and no unpriced reduction, but sales or lot reductions without a price in the period post to an account it matches, such as the one that took the gain: it names up to five accounts to ask for. Otherwise empty.",
  })
  warnings: string[];

  @Field(() => GraphQLJSONObject)
  totals: {
    one_year_or_less: Record<string, string>;
    more_than_one_year: Record<string, string>;
    holding_unknown: Record<string, string>;
  };
}

@Resolver()
export class LedgerFinanceQueryResolver {
  constructor(private readonly financeService: ILedgerFinanceService) {}

  @AllowAnonymous()
  @Query(() => LedgerOverview, {
    description: "Get the overview of a specific ledger",
  })
  async getLedgerOverview(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Args() args: ConversionArgs,
    @Ctx() ctx: IContext,
  ): Promise<LedgerOverview> {
    const data = await this.financeService.getOverview({
      ledgerId,
      identity: ctx.identity,
      ...filterNullish({
        account: args.account,
        filter: args.filter,
        time: args.time,
        conversion: args.conversion,
        interval: args.interval,
      }),
    });
    return {
      netWorthData: data.net_worth_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      assetsData: data.assets_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      assetsHierarchyData: this.mapTreeNode(data.assets_hierarchy_data),
      liabilitiesData: data.liabilities_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      liabilitiesHierarchyData: this.mapTreeNode(
        data.liabilities_hierarchy_data,
      ),
      incomeData: data.income_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      incomeIntervalData: data.income_interval_data.map((item) => ({
        date: item.date,
        balance: item.balance,
        accountBalances: item.account_balances,
        ...missingPriceDates(item.missing_price_dates),
      })),
      expensesData: data.expenses_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      expensesIntervalData: data.expenses_interval_data.map((item) => ({
        date: item.date,
        balance: item.balance,
        accountBalances: item.account_balances,
        ...missingPriceDates(item.missing_price_dates),
      })),
      expensesHierarchyData: this.mapTreeNode(data.expenses_hierarchy_data),
      incomeHierarchyData: this.mapTreeNode(data.income_hierarchy_data),
    };
  }

  @AllowAnonymous()
  @Query(() => IncomeStatementData, {
    description: "Get the income statement of a specific ledger",
  })
  async getLedgerIncomeStatement(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Args() args: IncomeStatementArgs,
    @Ctx() ctx: IContext,
  ): Promise<IncomeStatementData> {
    const data = await this.financeService.getIncomeStatement({
      ledgerId,
      identity: ctx.identity,
      ...filterNullish({
        account: args.account,
        filter: args.filter,
        time: args.time,
        conversion: args.conversion,
        interval: args.interval,
      }),
    });
    return {
      netProfitData: data.net_profit_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      incomeData: data.income_data.map((item) => ({
        date: item.date,
        balance: item.balance,
        accountBalances: item.account_balances,
        ...missingPriceDates(item.missing_price_dates),
      })),
      expensesData: data.expenses_data.map((item) => ({
        date: item.date,
        balance: item.balance,
        accountBalances: item.account_balances,
        ...missingPriceDates(item.missing_price_dates),
      })),
      incomeHierarchyData: this.mapTreeNode(data.income_hierarchy_data),
      expensesHierarchyData: this.mapTreeNode(data.expenses_hierarchy_data),
      ...(data.unrooted_accounts?.length && {
        unrootedAccounts: data.unrooted_accounts,
      }),
    };
  }

  @AllowAnonymous()
  @Query(() => BalanceSheetData, {
    description:
      "Get the balance sheet of a specific ledger, including report-only current earnings in equity and its interval series under the configured account names",
  })
  async getLedgerBalanceSheet(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Args() args: ConversionArgs,
    @Ctx() ctx: IContext,
  ): Promise<BalanceSheetData> {
    const data = await this.financeService.getBalanceSheet({
      ledgerId,
      identity: ctx.identity,
      ...filterNullish({
        account: args.account,
        filter: args.filter,
        time: args.time,
        conversion: args.conversion,
        interval: args.interval,
      }),
    });
    return {
      netWorthData: data.net_worth_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      assetsData: data.assets_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      liabilitiesData: data.liabilities_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      equityData: data.equity_data.map((item) => ({
        date: item.date,
        balance: item.balance,
      })),
      assetsHierarchyData: this.mapTreeNode(data.assets_hierarchy_data),
      liabilitiesHierarchyData: this.mapTreeNode(
        data.liabilities_hierarchy_data,
      ),
      equityHierarchyData: this.mapTreeNode(data.equity_hierarchy_data),
      ...(data.unrooted_accounts?.length && {
        unrootedAccounts: data.unrooted_accounts,
      }),
    };
  }

  @AllowAnonymous()
  @Query(() => TrialBalanceData, {
    description: "Get the trial balance of a specific ledger",
  })
  async getLedgerTrialBalance(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Args() args: TrialBalanceArgs,
    @Ctx() ctx: IContext,
  ): Promise<TrialBalanceData> {
    const data = await this.financeService.getTrialBalance({
      ledgerId,
      identity: ctx.identity,
      ...filterNullish({
        account: args.account,
        filter: args.filter,
        time: args.time,
        conversion: args.conversion,
      }),
    });
    return {
      incomeHierarchyData: this.mapTreeNode(data.income_hierarchy_data),
      liabilitiesHierarchyData: this.mapTreeNode(
        data.liabilities_hierarchy_data,
      ),
      equityHierarchyData: this.mapTreeNode(data.equity_hierarchy_data),
      expensesHierarchyData: this.mapTreeNode(data.expenses_hierarchy_data),
      assetsHierarchyData: this.mapTreeNode(data.assets_hierarchy_data),
      ...(data.other_hierarchy_data?.length && {
        otherHierarchyData: data.other_hierarchy_data.map((tree) =>
          this.mapTreeNode(tree),
        ),
      }),
      // A ledger service older than w1/291 (w1/305) sends no line.
      valuationAdjustment: data.valuation_adjustment ?? null,
      roundingResidual: data.rounding_residual ?? null,
    };
  }

  @AllowAnonymous()
  @Query(() => HoldingsData, {
    description: "Get the holdings of a specific ledger",
  })
  async getLedgerHoldings(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Args() args: HoldingsArgs,
    @Ctx() ctx: IContext,
  ): Promise<HoldingsData> {
    const groupBy =
      resolveGroupBy({
        primary: args.group_by,
        legacy: args.groupBy,
      }) ?? "account";
    if (groupBy !== "account" && groupBy !== "commodity") {
      throw new BadUserInputError(
        `Unsupported groupBy "${echoValue(groupBy)}": pass "account" or "commodity".`,
      );
    }
    const data = await this.financeService.getHoldings({
      ledgerId,
      identity: ctx.identity,
      ...filterNullish({
        account: args.account,
        conversion: args.conversion,
        groupBy,
      }),
    });
    return {
      groupBy: data.group_by,
      groups: data.groups.map((group) => ({
        account: group.account,
        accounts: group.accounts,
        commodity: group.commodity,
        units: group.units,
        averageCost: group.average_cost,
        costBasis: group.cost_basis,
        marketValue: group.market_value,
        price: group.price,
      })),
      totals: data.totals,
      costBasisComplete: data.cost_basis_complete,
      valuation: data.valuation,
      missingPrices: data.missing_prices,
      missingPriceSummary: data.missing_price_summary,
      asOf: data.as_of,
    };
  }

  @AllowAnonymous()
  @Query(() => RegisterData, {
    description: "Get the register of a specific ledger account",
  })
  async getLedgerRegister(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Args() args: RegisterArgs,
    @Ctx() ctx: IContext,
  ): Promise<RegisterData> {
    const data = await this.financeService.getRegister({
      ledgerId,
      identity: ctx.identity,
      account: args.account,
      ...filterNullish({
        time: args.time,
        conversion: args.conversion,
      }),
    });
    return {
      account: data.account,
      rows: data.rows,
    };
  }

  @AllowAnonymous()
  @Query(() => GainsData, {
    description: `Get the realized capital gains of a specific ledger. \`account\`: ${GAINS_ACCOUNT_DESCRIPTION}`,
  })
  async getLedgerCapitalGains(
    @Arg("ledgerId", () => String) ledgerId: string,
    @Args() args: CapitalGainsArgs,
    @Ctx() ctx: IContext,
  ): Promise<GainsData> {
    const data = await this.financeService.getCapitalGains({
      ledgerId,
      identity: ctx.identity,
      ...filterNullish({
        account: args.account,
        time: args.time,
        fromDate: args.fromDate,
        toDate: args.toDate,
      }),
    });
    return {
      rows: data.rows.map((row) => ({
        account: row.account,
        commodity: row.commodity,
        acquired: row.acquired,
        label: row.label,
        sold: row.sold,
        heldDays: row.held_days,
        longHeld: row.long_held,
        quantity: row.quantity,
        proceeds: row.proceeds,
        basis: row.basis,
        gain: row.gain,
      })),
      totals: data.totals,
      unpricedReductions: data.unpriced_reductions.map((item) => ({
        date: item.date,
        entryHash: item.entry_hash,
        account: item.account,
        commodity: item.commodity,
        acquired: item.acquired,
        label: item.label,
        quantity: item.quantity,
        cost: item.cost,
      })),
      lotsDatedAfterSale: data.lots_dated_after_sale.map((item) => ({
        date: item.date,
        entryHash: item.entry_hash,
        account: item.account,
        commodity: item.commodity,
        acquired: item.acquired,
        label: item.label,
      })),
      warnings: data.warnings,
    };
  }

  private mapTreeNode(node: ApiTreeNode): SerializableTreeNode {
    return {
      account: node.account,
      balance: node.balance,
      balanceChildren: node.balance_children,
      children: node.children.map((child) => this.mapTreeNode(child)),
      hasTxns: node.has_txns,
      cost: node.cost ? node.cost : undefined,
      costChildren: node.cost_children ? node.cost_children : undefined,
    };
  }
}
