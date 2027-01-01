import { ArgsType, Field, Int, ObjectType } from "type-graphql";
import { GraphQLJSONObject } from "graphql-scalars";
import {
  BALANCE_CONVERSION_DESCRIPTION,
  REPORT_INTERVAL_DESCRIPTION,
} from "@/features/ledger/utils/report-conversion";
import { ACCOUNT_TOTALS_DESCRIPTION } from "@/features/ledger/utils/account-filter-description";
import { FAVA_TIME_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";
import type {
  DateAndBalancePublic,
  MissingPriceDatePublic,
} from "@/foundation/fava";

// Shared args/types used by both LedgerFinanceQueryResolver and LedgerDataQueryResolver.
// Defined here once to avoid TypeGraphQL duplicate-type errors.

@ArgsType()
export class BaseQueryArgs {
  // The reports' text; a read whose `account` does something else redeclares it.
  @Field(() => String, {
    nullable: true,
    description: ACCOUNT_TOTALS_DESCRIPTION,
  })
  account?: string;

  @Field(() => String, { nullable: true })
  filter?: string;

  @Field(() => String, { nullable: true, description: FAVA_TIME_DESCRIPTION })
  time?: string;
}

@ArgsType()
export class ConversionArgs extends BaseQueryArgs {
  // No default: an omitted conversion values in the ledger's operating
  // currency, as on REST and MCP (w21/202).
  @Field(() => String, {
    nullable: true,
    description: BALANCE_CONVERSION_DESCRIPTION,
  })
  conversion?: string;

  @Field(() => String, {
    defaultValue: "monthly",
    description: REPORT_INTERVAL_DESCRIPTION,
  })
  interval?: string;
}

// The trial balance is hierarchy-only: no `interval` (w23-routine/159).
@ArgsType()
export class TrialBalanceArgs extends BaseQueryArgs {
  @Field(() => String, {
    nullable: true,
    description: BALANCE_CONVERSION_DESCRIPTION,
  })
  conversion?: string;
}

/**
 * One interval of a report series. The ledger service answers up to 3,660 of
 * them in each series (`MAX_REPORT_INTERVALS`), so a row's fields resolve as
 * plain properties (`simpleResolvers`) rather than through the global
 * middlewares. Those act on root fields only, yet TypeGraphQL ran every field
 * of every row through their async chain: 85% of the 0.85 s a 20-year daily
 * overview took to resolve, during which no other request was served
 * (w31-routine/392). The other series rows (`DateAndBalanceWithAccountBalance`,
 * `IntervalTotalItem`) resolve the same way.
 */
@ObjectType({ simpleResolvers: true })
export class DateAndBalance {
  @Field(() => String)
  date: string;

  @Field(() => GraphQLJSONObject)
  balance: Record<string, string>;

  @Field(() => [MissingPriceDate], {
    nullable: true,
    description:
      "Days a currency conversion left some of this balance unconverted before its pair's first price. Absent when there are none; a pair with no price at any date is not listed. Balance series carry it; netProfitData, linechartData and intervalTotalsData do not.",
  })
  missingPriceDates?: MissingPriceDate[];
}

/**
 * A day an amount in a series row stayed in `from` because `to`'s first
 * price is later: the ledger service's `missing_price_dates` entry, which the
 * REST and MCP summaries gather into each `missingPrices` leg's `dates` and
 * `firstPriceDate` (w31-routine/480).
 */
@ObjectType({ simpleResolvers: true })
export class MissingPriceDate {
  @Field(() => String, { description: "The currency the amount stayed in" })
  from: string;

  @Field(() => String, {
    description: "The conversion currency it was not valued in",
  })
  to: string;

  @Field(() => String, {
    description:
      "The day the amount was valued on: an income or expenses posting's own date, or for a balance the row's end, or today in the interval that holds it",
  })
  date: string;

  @Field(() => String, {
    description:
      "The first day the ledger has a `from` price in `to`: a direct one, or for units held at a cost, one through the cost's currency",
  })
  firstPriceDate: string;
}

/** A row's `missing_price_dates` in GraphQL's field names. */
export function missingPriceDates(
  dated: readonly MissingPriceDatePublic[] | undefined,
): { missingPriceDates?: MissingPriceDate[] } {
  return dated?.length
    ? {
        missingPriceDates: dated.map((entry) => ({
          from: entry.from,
          to: entry.to,
          date: entry.date,
          firstPriceDate: entry.first_price_date,
        })),
      }
    : {};
}

/** A `DateAndBalance` row from the ledger service's. */
export function dateAndBalance(row: DateAndBalancePublic): DateAndBalance {
  return {
    date: row.date,
    balance: row.balance,
    ...missingPriceDates(row.missing_price_dates),
  };
}

/** The description every flow row's `missingPriceDates` field carries. */
export const MISSING_PRICE_DATES_DESCRIPTION =
  "Days a currency conversion left an amount in this row unconverted before its pair's first price. Absent when there are none; a pair with no price at any date is not listed.";

@ObjectType()
export class LedgerAttributes {
  @Field(() => [String])
  accounts: string[];

  @Field(() => [String])
  tags: string[];

  @Field(() => [String])
  years: string[];

  @Field(() => [String])
  links: string[];

  @Field(() => [String])
  payees: string[];

  @Field(() => [String])
  currencies: string[];
}

@ObjectType()
export class LedgerOptions {
  @Field(() => String)
  title: string;

  @Field(() => String)
  nameAssets: string;

  @Field(() => String)
  nameEquity: string;

  @Field(() => String)
  nameExpenses: string;

  @Field(() => String)
  nameIncome: string;

  @Field(() => String)
  nameLiabilities: string;

  @Field(() => String)
  accountCurrentConversions: string;

  @Field(() => String)
  accountCurrentEarnings: string;

  @Field(() => Boolean)
  renderCommas: boolean;

  @Field(() => [String])
  operatingCurrency: Array<string>;
}

@ObjectType()
export class FiscalYearEnd {
  @Field(() => Int)
  month: number;

  @Field(() => Int)
  day: number;
}

@ObjectType()
export class FavaOptions {
  @Field(() => Boolean)
  accountJournalIncludeChildren: boolean;

  @Field(() => Boolean)
  autoReload: boolean;

  @Field(() => [String])
  collapsePattern: string[];

  @Field(() => [String])
  conversionCurrencies: string[];

  @Field(() => Int)
  currencyColumn: number;

  @Field(() => String)
  defaultPage: string;

  @Field(() => FiscalYearEnd)
  fiscalYearEnd: FiscalYearEnd;

  @Field(() => Int)
  indent: number;

  @Field(() => Boolean)
  invertIncomeLiabilitiesEquity: boolean;

  @Field(() => String, { nullable: true })
  language: string | null;

  @Field(() => String, { nullable: true })
  locale: string | null;

  @Field(() => Boolean)
  showAccountsWithZeroBalance: boolean;

  @Field(() => Boolean)
  showAccountsWithZeroTransactions: boolean;

  @Field(() => Boolean)
  showClosedAccounts: boolean;

  @Field(() => Int)
  sidebarShowQueries: number;

  @Field(() => String)
  unrealized: string;

  @Field(() => Int)
  upcomingEvents: number;

  @Field(() => Int)
  uptodateIndicatorGreyLookbackDays: number;

  @Field(() => Boolean)
  useExternalEditor: boolean;
}

@ObjectType()
export class BcioOptions {
  @Field(() => String)
  defaultFile: string;

  @Field(() => String, { nullable: true })
  transactionFile: string | null;

  @Field(() => String, { nullable: true })
  accountFile: string | null;

  @Field(() => String, { nullable: true })
  priceFile: string | null;

  @Field(() => String, { nullable: true })
  balanceFile: string | null;

  @Field(() => String, { nullable: true })
  noteFile: string | null;

  @Field(() => String, { nullable: true })
  padFile: string | null;

  @Field(() => String, { nullable: true })
  budgetFile: string | null;

  @Field(() => String, { nullable: true })
  receiptBaseFolder: string | null;

  @Field(() => String, { nullable: true })
  receiptStorage: string | null;

  @Field(() => String, { nullable: true })
  documentFile: string | null;
}
