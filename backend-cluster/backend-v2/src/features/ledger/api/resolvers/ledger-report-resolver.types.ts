import { ArgsType, Field, Int, ObjectType } from "type-graphql";
import { GraphQLJSONObject } from "graphql-scalars";
import {
  BALANCE_CONVERSION_DESCRIPTION,
  REPORT_INTERVAL_DESCRIPTION,
} from "@/features/ledger/utils/report-conversion";
import { FAVA_TIME_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";

// Shared args/types used by both LedgerFinanceQueryResolver and LedgerDataQueryResolver.
// Defined here once to avoid TypeGraphQL duplicate-type errors.

@ArgsType()
export class BaseQueryArgs {
  @Field(() => String, { nullable: true })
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
}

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
