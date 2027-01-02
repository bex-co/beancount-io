import { shapeQuery, statementQuerySchema } from "./reports-handler";
import {
  OVERVIEW_AS_OF_DESCRIPTION,
  SUMMARY_PRECISION_DESCRIPTION,
  summarizeIntervalTotals,
  summarizeOverview,
  withWarnings,
} from "@/features/ledger/utils/report-summaries";
import { z } from "@/shared/zod-openapi-setup";
import { resolveEntryHash } from "@/features/ledger/utils/entry-hash-alias";
import { resolveGroupBy } from "@/features/ledger/utils/query-param-alias";
import { REGISTER_ROWS_DESCRIPTION } from "@/features/ledger/utils/register";
import {
  ACCOUNT_REPORT_FILTER_DESCRIPTION,
  ACCOUNT_TOTALS_DESCRIPTION,
  ENTRIES_COUNT_ACCOUNT_DESCRIPTION,
  GAINS_ACCOUNT_DESCRIPTION,
  INTERVAL_ACCOUNT_NAME_DESCRIPTION,
  LAST_ENTRIES_ACCOUNT_DESCRIPTION,
  LAST_ENTRIES_FILTER_DESCRIPTION,
  POSTINGS_COUNT_ACCOUNT_DESCRIPTION,
  REPORT_ACCOUNT_NAME_DESCRIPTION,
  REPORT_UNKNOWN_ACCOUNT_DESCRIPTION,
  SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION,
} from "@/features/ledger/utils/account-filter-description";
import {
  accountQuery,
  ledgerIdOf,
  ledgerPathSchema,
  filterQuerySchema as filterQuery,
} from "./schemas";
import { v1Route } from "@/server/rest/v1-route";
import type { ServiceLayer } from "@/foundation/composition";
import type { Identity } from "@/server/api/identity";
import type { LedgerSizePublic } from "@/features/ledger/service/ledger-data-service";
import {
  BALANCE_CONVERSION_DESCRIPTION,
  REPORT_INTERVAL_DESCRIPTION,
} from "@/features/ledger/utils/report-conversion";

/**
 * Analysis reads: what happened in this ledger.
 *
 * The vocabulary reads (`vocabulary-handler.ts`) say what a ledger *contains*;
 * these say what it *did* — a trial balance, an account's report, totals per
 * interval, the transactions behind a payee, the context around one entry.
 *
 * Seventeen reads are listed here for REST/MCP. Remaining family members keep
 * reasons that survived re-reading (w3-routine/m7/t001): two journals and a plaintext
 * journal are already covered by the paged `/journal` endpoint, two ledger-list
 * reads are client-side filtering over `GET /v1/ledgers`, `journalEntries` is a
 * legacy resolver on the removal path, and `getLedgerOverview` really is eleven
 * chart series assembled for one screen.
 *
 * Parameters reuse `/journal`'s names — `account`, `filter`, `time`,
 * `interval`, `conversion` — because a verb should behave the same everywhere,
 * and that includes what its arguments are called (ADR 0008 D5a).
 */

/** Filtering plus period grouping and currency conversion. */
const conversionQuery = filterQuery.extend({
  account: accountQuery(ACCOUNT_TOTALS_DESCRIPTION),
  interval: z.string().optional().openapi({
    description: REPORT_INTERVAL_DESCRIPTION,
    example: "month",
  }),
  conversion: z.string().optional().openapi({
    description: BALANCE_CONVERSION_DESCRIPTION,
    example: "USD",
  }),
});

// The trial balance is hierarchy-only: no `interval` (w23-routine/159). An
// advertised grouping there would be accepted and ignored; the strict
// query refuses one outright.
const trialBalanceQuery = conversionQuery.omit({ interval: true });

/**
 * The services this family reaches, and no more.
 *
 * Narrowed rather than taking `AppLayers` so both surfaces can pass what they
 * already hold — the REST route has `layers.services`, an MCP resource has
 * `toolCtx.services`, and neither has to fake the other's wrapper.
 */
type AnalysisServices = Pick<
  ServiceLayer,
  "ledgerData" | "ledgerFinance" | "ledgerJournal" | "ledgerAccount"
>;

type ReadParams = {
  ledgerId: string;
  identity: Identity | undefined;
  query: Record<string, string | undefined>;
};

/**
 * One analysis read.
 *
 * Kept as data for the reason m6's vocabulary list is: both surfaces build from
 * this one array, so a REST route and its MCP template cannot resolve through
 * different service calls. Unlike m6's, these differ in their query shape, so
 * each entry carries its own schema — the list still has one entry per verb,
 * which is what makes the two adapters provably parallel.
 */
export interface AnalysisRead {
  readonly segment: string;
  readonly summary: string;
  readonly description: string;
  readonly query: z.ZodObject;
  /**
   * The MCP template's path suffix, e.g. `/{payee}`. Empty when arguments
   * travel as query parameters, including a required explicit empty narration.
   *
   * The resource adapter advertises the remaining arguments as RFC 6570 query
   * expansions; this read's schema still decides which are required.
   */
  readonly uriPath: string;
  /** Existing MCP path forms accepted by the same read and validation. */
  readonly uriPathAliases?: readonly string[];
  /**
   * REST query keys (such as an alias of a required MCP path parameter) that
   * must not be advertised or accepted as MCP query parameters.
   */
  readonly mcpOmitQueryNames?: readonly string[];
  /** MCP-only title override when MCP shapes the resource differently from REST. */
  readonly mcpSummary?: string;
  /** MCP-only description override (e.g., ADR 019 directory wording or field policy). */
  readonly mcpDescription?: string;
  /**
   * What REST says on a query parameter, by its name. A template has no
   * per-parameter descriptions, so the MCP one says it in its own.
   */
  readonly mcpArguments?: Readonly<Record<string, string>>;
  /** MCP-only response projection when directory policy withholds fields from MCP. */
  readonly mcpProject?: (result: unknown) => unknown;
  readonly fetch: (
    services: AnalysisServices,
    params: ReadParams,
  ) => Promise<unknown>;
}

export const ANALYSIS_READS: readonly AnalysisRead[] = [
  {
    segment: "overview",
    summary: "Get the ledger overview",
    description:
      "Net worth now and over time. `shape=summary` (the default) returns the net-worth series in one currency; `shape=fava` returns the account hierarchies and income/expense series the dashboard charts. Each point of `series` is valued at its own date's prices. What a point cannot value, such as shares before their first price, is left out of its `netWorth` and named in its `otherCurrencies`, so a rise from that point to the next can be a price or an exchange arriving rather than a gain. " +
      `${OVERVIEW_AS_OF_DESCRIPTION} ${SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION} ${SUMMARY_PRECISION_DESCRIPTION}`,
    mcpArguments: { account: ACCOUNT_TOTALS_DESCRIPTION },
    query: statementQuerySchema.extend(shapeQuery.shape),
    uriPath: "",
    fetch: async (s, { ledgerId, identity, query }) => {
      const { shape, ...rest } = query;
      if (shape === "fava") {
        return s.ledgerFinance.getOverview({ ledgerId, identity, ...rest });
      }
      // The headline currency defers to the operating one (w1/216).
      const { data, operatingCurrencies, warnings } =
        await s.ledgerFinance.getOverviewForSummary({
          ledgerId,
          identity,
          ...rest,
        });
      return withWarnings(
        summarizeOverview(data, rest.conversion, operatingCurrencies),
        warnings,
      );
    },
  },
  {
    segment: "documents",
    summary: "List ledger documents",
    description:
      "Document directives with account, time, and Fava-expression filters.",
    query: filterQuery,
    uriPath: "",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getDocuments({ ledgerId, identity, ...query }),
  },
  {
    segment: "trial-balance",
    summary: "Get the trial balance",
    description:
      "Each account's balance per currency, as signed trees under the five roots the ledger configures (Assets, Liabilities, Equity, Income, Expenses by default). Debits are positive and credits negative. Posted accounts outside those roots are returned as additional trees in `other_hierarchy_data`. No debit or credit totals are returned. Valued in a currency or at cost or value, all roots plus two lines sum to zero. `valuation_adjustment` is what valuing leaves unbalanced, negated (a holding's unrealized gain, a currency's translation, at cost a priced exchange's conversion). The equity tree leaves the time filter's conversion booking and opening plugs to it. `rounding_residual` is the rounding Beancount's tolerance accepted in transactions no price weighs (two `3.333 USD` legs against `-6.67 USD` leave `0.004 USD`), valued like the roots. With a time filter it counts earlier transactions too, unless the opening plugs stay. Both are null under `units` and `units_by_cost`, with ledger errors, and while a root holds a commodity the conversion could not value.",
    mcpArguments: { account: ACCOUNT_TOTALS_DESCRIPTION },
    query: trialBalanceQuery,
    uriPath: "",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerFinance.getTrialBalance({
        ledgerId,
        identity,
        ...query,
      }),
  },
  {
    segment: "holdings",
    summary: "Get holdings",
    description:
      "Lots grouped by account or commodity — units, average cost, cost basis, market value — valued at today's quotes. `conversion` takes a currency or `units` (default: the operating currency when the ledger declares exactly one, else each group's held currency); `account` names a parent account or a regular expression. Cash (an uncosted balance in an operating currency or a currency lots are costed in; with no operating currency declared, also any posting-price or price-directive quote currency), balances outside Assets and Liabilities, with or without a cost (an expense such as `100 EUR @ 1.1 USD`, or a network fee paid with its lot, is a flow, not a position), and fully-sold groups are left out, but long and short lots still held that net to zero units stay, with a null `average_cost`; a position bought with a price but no cost is a holding whose group has a null `cost_basis` and `average_cost`, and `cost_basis_complete` is false. A quote of zero values a group at nothing; groups without a quote value at cost and are named in `missing_prices`. A group merged from lots costed in different currencies shows the latest of their quotes.",
    query: z
      .object({
        account: filterQuery.shape.account,
        conversion: z.string().optional().openapi({
          description:
            "Convert money columns to this currency, or `units` for each group's held currency (default: the operating currency when the ledger declares exactly one)",
          example: "USD",
        }),
        groupBy: z.enum(["account", "commodity"]).optional().openapi({
          description: "Group lots by account or by commodity",
          example: "commodity",
        }),
        // Twin (w23-routine/144): the read echoes group_by; no default on either
        // spelling, so a defaulted groupBy cannot masquerade as an explicit
        // one and false-split against group_by.
        group_by: z.enum(["account", "commodity"]).optional().openapi({
          description: "Alias of groupBy, as the read echoes it.",
        }),
      })
      .strict(),
    uriPath: "",
    fetch: (s, { ledgerId, identity, query }) => {
      const { group_by, ...rest } = query;
      return s.ledgerFinance.getHoldings({
        ledgerId,
        identity,
        ...rest,
        groupBy: (resolveGroupBy({
          primary: group_by,
          legacy: query.groupBy,
        }) ?? "account") as "account" | "commodity",
      });
    },
  },
  {
    segment: "register",
    summary: "Get one account's register",
    description: `One account's dated entries with a running balance, oldest first — each entry with the subtree postings behind it. A posting held at cost names its lot by \`cost\` number, currency, date and \`label\` (\`{100 USD, "grant-1"}\`; null without one), which tells apart lots with the same cost and date, such as two grants vested on one day. \`account\` names a parent account or a regular expression resolving to one subtree; \`conversion\` takes a currency or \`units\` (default: the operating currency when the ledger declares exactly one, else each row's held currencies). A time window carries the opening balance forward. ${REGISTER_ROWS_DESCRIPTION}`,
    query: z
      .object({
        account: z.string().openapi({
          description:
            "The account to list: a parent account or a regular expression",
          example: "Assets:Bank:Checking",
        }),
        time: filterQuery.shape.time,
        conversion: z.string().optional().openapi({
          description:
            "Convert money columns to this currency, or `units` for each row's held currencies (default: the operating currency when the ledger declares exactly one)",
          example: "USD",
        }),
      })
      .strict(),
    uriPath: "/{account}",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerFinance.getRegister({
        ledgerId,
        identity,
        ...query,
        // Required by the schema above; a bypassed `undefined` becomes the
        // service's "Register needs an account" refusal, not a crash.
        account: query.account ?? "",
      }),
  },
  {
    segment: "capital-gains",
    summary: "Get realized capital gains",
    description:
      "One row per closed lot — quantity, proceeds, basis, gain — plus one-year bucket totals. Each row names its lot by `acquired` date and `label` (`{100 USD, \"grant-1\"}`; null without one), which tells apart lots with the same cost and date, such as two grants vested on one day. A lot closes when a posting with a price reduces a lot its account holds, long or short: covering a short (or settling a costed foreign-currency payable) reports the opening cost as proceeds and the cover price as basis, and opening a short realizes nothing. An entry that undoes a sale is a row that takes it back: it puts units back into a lot the account sold them from (same cost, date and label) and gives back the gain, or for a sale at cost the cash, so its quantity, proceeds, basis and gain are negative, `sold` is the day it was undone, and `acquired`, `held_days`, `long_held` and its total are the undone sale's. Units a purchase, a transfer, a split or a return of capital puts into a lot take nothing back. A reduction without a price states no proceeds, so it is no row: a split, an own-account transfer or a return of capital (the same transaction takes the same commodity back in with the basis it had, less any capital paid back) is left out, and so is a ticker change, a share-class conversion or a stock-for-stock merger (every posting of the transaction is a lot held at cost and one runs the other way, so it books no gain). Any other one may have booked a gain, such as a sale written without `@`, a lot sold and bought back at another cost in one transaction, a split with cash for a fraction or a merger paid partly in cash, and is listed in `unpriced_reductions` with its date, `entry_hash` (getEntryContext returns its file and line), account, commodity, acquired date, label, quantity and per-unit cost, so the totals never leave a sale out silently. A negative quantity there undoes a sale without naming its price, so that sale is still counted; an undone purchase is listed too, and is no sale to price. A sale of a lot dated after it, which only a hand edit writes, has no holding period rather than a negative one: `held_days` and `long_held` are null on its row, its gain totals under `holding_unknown`, and `lots_dated_after_sale` lists it with its date, `entry_hash`, account, commodity, acquired date and label. Lots are followed from the ledger's first transaction; `time`, `fromDate`/`toDate` and `account` narrow only the rows, `unpriced_reductions` and `lots_dated_after_sale`. The dates bound the sale date (bounds that miss `time`'s period are refused, as reversed ones are). " +
      `\`account\`: ${GAINS_ACCOUNT_DESCRIPTION} All figures stay in their booked currencies.`,
    query: z
      .object({
        account: accountQuery(GAINS_ACCOUNT_DESCRIPTION, "Assets:Broker"),
        time: filterQuery.shape.time,
        fromDate: z.string().optional().openapi({
          description: "Sales on or after YYYY-MM-DD",
          example: "2024-01-01",
        }),
        toDate: z.string().optional().openapi({
          description: "Sales on or before YYYY-MM-DD",
          example: "2024-12-31",
        }),
      })
      .strict(),
    uriPath: "",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerFinance.getCapitalGains({
        ledgerId,
        identity,
        ...query,
      }),
  },
  {
    segment: "interval-totals",
    summary: "Get totals per interval",
    description:
      "Balances grouped by period — the series behind a spending-over-time view, without the view. `shape=summary` (the default) states one currency and drops zero accounts; `shape=fava` returns the raw per-currency balances. " +
      `${SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION} ${SUMMARY_PRECISION_DESCRIPTION}`,
    mcpArguments: {
      account: ACCOUNT_TOTALS_DESCRIPTION,
      accountName: INTERVAL_ACCOUNT_NAME_DESCRIPTION,
    },
    query: conversionQuery.extend({
      accountName: z.string().optional().openapi({
        description: INTERVAL_ACCOUNT_NAME_DESCRIPTION,
      }),
      ...shapeQuery.shape,
    }),
    uriPath: "",
    fetch: async (s, { ledgerId, identity, query }) => {
      const { shape, ...rest } = query;
      // Spread first: `...rest` carries `accountName` as an explicit
      // `undefined` when the caller omitted it, which would overwrite the
      // default if it came last.
      const params = {
        ledgerId,
        identity,
        ...rest,
        accountName: rest.accountName ?? "",
      };
      if (shape === "fava") return s.ledgerData.getIntervalTotals(params);
      // The headline currency defers to the operating one (w1/216).
      const { data, operatingCurrencies, warnings } =
        await s.ledgerData.getIntervalTotalsForSummary(params);
      return withWarnings(
        summarizeIntervalTotals(data, rest.conversion, operatingCurrencies),
        warnings,
      );
    },
  },
  {
    segment: "account-report",
    summary: "Get one account's report",
    description: `Balances and changes for a single account over the selected period. ${REPORT_UNKNOWN_ACCOUNT_DESCRIPTION}`,
    mcpArguments: { account: ACCOUNT_REPORT_FILTER_DESCRIPTION },
    query: conversionQuery.extend({
      account: accountQuery(ACCOUNT_REPORT_FILTER_DESCRIPTION),
      accountName: z.string().openapi({
        description: REPORT_ACCOUNT_NAME_DESCRIPTION,
        example: "Expenses:Groceries",
      }),
    }),
    uriPath: "/{accountName}",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getAccountReport({
        ledgerId,
        identity,
        // Spread first: `...query` carries `accountName` as an explicit
        // `undefined` when the caller omitted it, which would overwrite the
        // default if it came last.
        ...query,
        accountName: query.accountName ?? "",
      }),
  },
  {
    segment: "account-last-entries",
    summary: "List the latest entry per account",
    description:
      "The most recent directive touching each asset and liability account — how stale each part of the ledger is. Each row's `entry_hash` names that directive (getEntryContext returns its file and line). " +
      LAST_ENTRIES_FILTER_DESCRIPTION,
    query: filterQuery.extend({
      account: accountQuery(LAST_ENTRIES_ACCOUNT_DESCRIPTION),
    }),
    uriPath: "",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getAccountLastEntries({
        ledgerId,
        identity,
        ...query,
      }),
  },
  {
    segment: "entries-count",
    summary: "Count entries per directive type",
    description:
      "How many transactions, opens, balances, and so on the ledger holds. Managed price feed directives (a `price` include such as https://beancount.io/prices/BTCUSD) are not counted, because the plan limit reads this count; listLedgerEntries and BQL do include them, so Price here can be lower than their count.",
    // ADR 019 (2026-10-09) forbids plan wording on MCP while REST keeps its
    // published OpenAPI wording (w31-routine/512).
    mcpDescription:
      "How many transactions, opens, balances, and so on the ledger holds. Managed price feed directives (a `price` include such as https://beancount.io/prices/BTCUSD) are not counted, because ledger directive limits read this count; listLedgerEntries and BQL do include them, so Price here can be lower than their count.",
    mcpArguments: { account: ENTRIES_COUNT_ACCOUNT_DESCRIPTION },
    query: filterQuery.extend({
      account: accountQuery(ENTRIES_COUNT_ACCOUNT_DESCRIPTION),
    }),
    uriPath: "",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getEntriesCountPerType({
        ledgerId,
        identity,
        ...query,
      }),
  },
  {
    segment: "size",
    summary: "Read the ledger's size against its owner's size limit",
    description:
      "`bytes`: the uncompressed bytes of every file in the ledger's main tree, ledger files and attached documents alike, which is what the size limit measures; `sha`: the commit measured; `maxRepoSizeKb`: the ledger owner's limit in KB (1 MB = 1024 KB), -1 for unlimited, and null to a caller who cannot write to the ledger, since the limit names the owner's plan. A write that would leave the ledger above the limit and larger than before is refused with RESOURCE_LIMIT_REACHED; deleting files or entries always works. Each field is null when it cannot be known right now.",
    // Plan tiers and usage against a plan limit stay off MCP by directory
    // policy (ADR 019, 2026-10-09 amendment; w31-routine/512). REST and
    // GraphQL keep `maxRepoSizeKb` for the dashboard.
    mcpSummary: "Read the ledger's size",
    mcpDescription:
      "`bytes`: the uncompressed bytes of every file in the ledger's main tree, ledger files and attached documents alike; `sha`: the commit measured. A write that would leave the ledger above its size limit and larger than before is refused with RESOURCE_LIMIT_REACHED; deleting files or entries is not blocked by the size limit. Each field is null when it cannot be known right now.",
    mcpProject: (result) => {
      const { maxRepoSizeKb: _maxRepoSizeKb, ...size } =
        result as LedgerSizePublic;
      return size;
    },
    query: z.object({}).strict(),
    uriPath: "",
    fetch: (s, { ledgerId, identity }) =>
      s.ledgerData.getLedgerSize({ ledgerId, identity }),
  },
  {
    segment: "postings-per-account",
    summary: "Count postings per account",
    description:
      "Posting counts for the filtered Statistics report stream. An account filter selects matching entries and counts every posting on those entries, including counterpart accounts. Time filters use the same clamped report stream as entries-count.",
    query: filterQuery.extend({
      account: accountQuery(POSTINGS_COUNT_ACCOUNT_DESCRIPTION),
    }),
    uriPath: "",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getPostingsPerAccount({
        ledgerId,
        identity,
        ...query,
      }),
  },
  {
    segment: "payee-transactions",
    summary: "Get a payee's most recent transaction",
    description:
      "The single most recent transaction recorded against this payee, or null if there is none. " +
      "This is Fava's autocomplete lookup — a template for the next entry, not a history. " +
      "Each posting carries `price` with its `priceCurrency` and the per-unit `cost` " +
      "(`number`, `currency`, `date`, `label`), each null when absent, so it writes back as " +
      "`2 VTI {50.00 EUR, 2026-12-20} @ 55.00 EUR`. " +
      "For every transaction by a payee, query the journal or BQL instead.",
    query: z
      .object({
        payee: z.string().openapi({ description: "The payee to look up" }),
      })
      .strict(),
    uriPath: "/{payee}",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getPayeeTransactions({
        ledgerId,
        identity,
        payee: query.payee ?? "",
      }),
  },
  {
    segment: "narration-transactions",
    summary: "Get a narration's most recent transaction",
    description:
      "The single most recent transaction recorded against this narration string, or null if " +
      "there is none. Fava's autocomplete lookup, with the same posting fields as payee-transactions. " +
      "An explicit empty narration is valid. In MCP, read " +
      "`beancount://{owner}/{name}/narration-transactions?narration=` for empty text. " +
      "Nonempty values also support the existing path alias " +
      "`beancount://{owner}/{name}/narration-transactions/{narration}`; percent-encode the value once.",
    query: z
      .object({
        narration: z.string().openapi({
          description:
            "The exact narration to look up. Supply it explicitly; an empty string is valid.",
          example: "",
        }),
      })
      .strict(),
    uriPath: "",
    uriPathAliases: ["/{narration}"],
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getNarrationTransactions({
        ledgerId,
        identity,
        narration: query.narration ?? "",
      }),
  },
  {
    segment: "payee-accounts",
    summary: "Rank every account by this payee's history",
    description:
      "Every account in the ledger, re-sorted by how recently and often this payee was booked " +
      "against it (exponential decay). Accounts the payee never touched are still present, at " +
      "the back — the leading entries are the suggestion, not the whole list. Reach for the " +
      "first few when categorising a new transaction for this payee.",
    query: z
      .object({
        payee: z.string().openapi({ description: "The payee to look up" }),
      })
      .strict(),
    uriPath: "/{payee}",
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerData.getPayeeAccounts({
        ledgerId,
        identity,
        payee: query.payee ?? "",
      }),
  },
  {
    segment: "entry-context",
    summary: "Get the source context around one entry",
    description:
      "The ledger text surrounding a directive, addressed by its hash — what to read before editing it. A result with `generated_from` is a copy a plugin or a pad generated from that source entry: it shares the source's slice and sha256sum, so editing or deleting it would change the source and every other copy. A result with `document_file` is a document the ledger's `option \"documents\"` folder supplies, named by its repository path: it has no line in the ledger, so `slice` and `sha256sum` are empty and an edit or delete of its source is refused (`OPERATION_NOT_ALLOWED`); rename, move or delete that file instead. An entry with `not_booked: true` is a transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be opened and fixed, but no balance counts it.",
    query: z
      .object({
        entryHash: z
          .string()
          .optional()
          .openapi({ description: "The entry's hash" }),
        entry_hash: z.string().optional().openapi({
          description: "Alias of entryHash, as list output spells it.",
        }),
      })
      .strict(),
    uriPath: "/{entryHash}",
    // `entry_hash` is the REST query alias of `entryHash`, which MCP carries
    // in the required path segment above; advertising `{?entry_hash}` yields
    // an unreachable query parameter (w31-routine/506).
    mcpOmitQueryNames: ["entry_hash"],
    fetch: (s, { ledgerId, identity, query }) =>
      s.ledgerJournal.getContext({
        ledgerId,
        identity,
        entryHash: resolveEntryHash(query),
      }),
  },
  {
    segment: "account-directives",
    summary: "List open/close directives per account",
    description:
      "Each account's open and close directives — which accounts are usable on a given date. `entryCount` counts the account's postings, not its directives. `referenceCount` counts loaded directives naming the account, excluding its open and close, or is null when unavailable. `currencies` lists the currencies the account's open directive allows, in its order; it is empty when the directive names none, and the account takes any currency.",
    query: z.object({}).strict(),
    uriPath: "",
    fetch: (s, { ledgerId, identity }) => {
      const [owner, name] = ledgerId.split("/");
      return s.ledgerAccount.getAccountDirectives(owner, name, identity);
    },
  },
];

export const ANALYSIS_ROUTES = ANALYSIS_READS.map((read) =>
  v1Route({
    method: "get",
    path: `/api-gateway/v1/ledgers/{owner}/{name}/${read.segment}`,
    summary: read.summary,
    description: read.description,
    params: ledgerPathSchema,
    query: read.query,
    responses: {
      200: {
        description: read.summary,
        content: { "application/json": { schema: z.unknown() } },
      },
    },
    handler: async ({ layers }, { identity, params, query }) =>
      read.fetch(layers.services, {
        ledgerId: ledgerIdOf(params),
        identity,
        query: query as Record<string, string | undefined>,
      }),
  }),
);
