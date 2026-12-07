import { z } from "@/shared/zod-openapi-setup";
import { ledgerIdOf, ledgerPathSchema } from "./schemas";
import { v1Route } from "@/server/rest/v1-route";
import { json } from "@/server/rest/v1-schemas";
import type { Identity } from "@/server/api/identity";
import type { ILedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";

const ledgerOptionsSchema = z.object({
  title: z.string(),
  nameAssets: z.string().openapi({ example: "Assets" }),
  nameEquity: z.string().openapi({ example: "Equity" }),
  nameExpenses: z.string().openapi({ example: "Expenses" }),
  nameIncome: z.string().openapi({ example: "Income" }),
  nameLiabilities: z.string().openapi({ example: "Liabilities" }),
  accountCurrentConversions: z
    .string()
    .openapi({ example: "Conversions:Current" }),
  accountCurrentEarnings: z.string().openapi({ example: "Earnings:Current" }),
  renderCommas: z.boolean(),
  operatingCurrency: z.array(z.string()).openapi({ example: ["USD"] }),
});

const favaOptionsSchema = z.object({
  accountJournalIncludeChildren: z.boolean().openapi({
    description: "Whether an account's journal includes its sub-accounts",
  }),
  autoReload: z.boolean(),
  collapsePattern: z.array(z.string()).openapi({
    description: "Patterns of accounts collapsed in account trees",
  }),
  conversionCurrencies: z.array(z.string()).openapi({ example: ["USD"] }),
  currencyColumn: z.number().int().openapi({ example: 61 }),
  defaultPage: z.string().openapi({ example: "income_statement/" }),
  fiscalYearEnd: z
    .object({
      month: z.number().int(),
      day: z.number().int(),
    })
    .openapi({
      description: "The last day of the fiscal year",
      example: { month: 12, day: 31 },
    }),
  indent: z.number().int().openapi({ example: 2 }),
  invertIncomeLiabilitiesEquity: z.boolean(),
  language: z.string().nullable(),
  locale: z.string().nullable(),
  showAccountsWithZeroBalance: z.boolean(),
  showAccountsWithZeroTransactions: z.boolean(),
  showClosedAccounts: z.boolean(),
  sidebarShowQueries: z.number().int().openapi({ example: 5 }),
  unrealized: z.string().openapi({ example: "Unrealized" }),
  upcomingEvents: z.number().int().openapi({
    description: "Days ahead within which an event counts as upcoming",
    example: 7,
  }),
  uptodateIndicatorGreyLookbackDays: z.number().int().openapi({ example: 60 }),
  useExternalEditor: z.boolean(),
});

const routedFile = (type: string) =>
  z
    .string()
    .nullable()
    .openapi({
      description: `The file new ${type} go to; null routes them to defaultFile`,
    });

const bcioOptionsSchema = z.object({
  defaultFile: z.string().openapi({ example: "main.bean" }),
  transactionFile: routedFile("transactions").openapi({
    example: "txns/{year}.bean",
  }),
  accountFile: routedFile("open and close directives"),
  priceFile: routedFile("prices"),
  balanceFile: routedFile("balance assertions"),
  noteFile: routedFile("notes"),
  padFile: routedFile("pads"),
  budgetFile: routedFile("budget entries"),
  documentFile: routedFile("document directives"),
  receiptBaseFolder: z.string().nullable(),
  receiptStorage: z.string().nullable(),
});

/** One options read: its name, what it returns, and the workflow call behind it. */
interface LedgerOptionsRead {
  /** The path segment after `{owner}/{name}/`, on REST and in the URI. */
  readonly segment: string;
  readonly summary: string;
  readonly description: string;
  readonly schema: z.ZodTypeAny;
  readonly fetch: (
    workflow: ILedgerWorkflow,
    params: { ledgerId: string; identity: Identity | undefined },
  ) => Promise<unknown>;
}

/**
 * The ledger's options, as REST routes and MCP resources (w6/m3, w31-routine/m1).
 *
 * GraphQL serves each as a nested field of `Ledger` (`options`, `favaOptions`,
 * `bcioOptions`) and as a root twin; every entry point calls the same
 * `LedgerWorkflow` method, which makes the reports-read decision and maps the
 * ledger service's values, defaults included. No adapter parses an option or
 * supplies a default. `mcp-resources.ts` reads this list too, so the two
 * surfaces cannot name a different read.
 */
export const LEDGER_OPTIONS_READS: readonly LedgerOptionsRead[] = [
  {
    segment: "options",
    summary: "Get the ledger's core options",
    description:
      "The effective Beancount options: title, the five account-root names, the current conversions and earnings accounts, comma rendering, and the operating currencies. Values are what the ledger resolves, defaults included, so a client need not parse option lines. `operatingCurrency` is what the ledger reports in; the currencies its postings use are a separate vocabulary read.",
    schema: ledgerOptionsSchema,
    fetch: (workflow, params) => workflow.getLedgerOptions(params),
  },
  {
    segment: "fava-options",
    summary: "Get the ledger's Fava options",
    description:
      'The effective `custom "fava-option"` values, Fava\'s defaults included, so a client need not parse option lines. `fiscalYearEnd` decides whether reports take the `fiscal_year` and `fiscal_quarter` intervals (only when it is not 12-31); `conversionCurrencies` lists the currencies offered for conversion; `upcomingEvents` is how many days ahead an event counts as upcoming. The rest are display settings.',
    schema: favaOptionsSchema,
    fetch: (workflow, params) => workflow.getLedgerFavaOptions(params),
  },
  {
    segment: "bcio-options",
    summary: "Get the ledger's beancount.io options",
    description:
      'The effective `custom "beancountio-option"` values that route new entries: `defaultFile` (default `main.bean`) and, per directive type, the file an entry of that type goes to, a path from the ledger root that may hold `{year}`, `{month}`, `{quarter}` or `{date}`, filled from the entry\'s date; `null` sends the type to `defaultFile`. `receiptStorage` `git` commits receipts to the ledger under `receiptBaseFolder` (`documents` when null); otherwise they are kept in object storage.',
    schema: bcioOptionsSchema,
    fetch: (workflow, params) => workflow.getLedgerBcioOptions(params),
  },
];

export const LEDGER_OPTIONS_ROUTES = LEDGER_OPTIONS_READS.map((read) =>
  v1Route({
    method: "get",
    path: `/api-gateway/v1/ledgers/{owner}/{name}/${read.segment}`,
    summary: read.summary,
    description: read.description,
    params: ledgerPathSchema,
    responses: { 200: json(read.summary, read.schema) },
    handler: async ({ layers }, { identity, params }) =>
      read.fetch(layers.workflows.ledger, {
        ledgerId: ledgerIdOf(params),
        identity,
      }),
  }),
);
