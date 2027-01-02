import {
  ALSO_CONNECTED_TO_DESCRIPTION,
  WAITING_TRANSACTIONS_DESCRIPTION,
} from "@/features/plaid/utils/same-bank";
import { z } from "@/shared/zod-openapi-setup";
import { paginationSchema } from "@/server/rest/v1-schemas";
import { ledgerIdOf, ledgerPathSchema } from "./schemas";
import { booleanQuery, json } from "@/server/rest/v1-schemas";
import { v1Route } from "@/server/rest/v1-route";
import { categorySuggestionSchema } from "@/features/llm/api/suggest-categories-route";
import { UnauthenticatedError } from "@/shared/errors";
import {
  DRY_RUN_NAMES,
  resolveFlagAlias,
} from "@/features/ledger/utils/flag-alias";
import { ALLOW_DUPLICATE_DESCRIPTION } from "@/features/plaid/utils/assert-bank-account";
import type { Identity } from "@/server/api/identity";
import {
  PENDING_ROW_NOTE,
  ROW_CURRENCY_NOTE,
} from "@/features/plaid/utils/plaid-constants";

/**
 * The bank-import family: everything a customer does with a bank that is
 * already linked (w3-routine/m8).
 *
 * Deliberately absent: the Plaid Link ceremony — `createLinkToken`,
 * `createUpdateModeLinkToken`, `exchangePublicToken`. Those are not endpoints
 * we declined to publish, they are a hosted browser widget; there is no API to
 * expose for them (ADR 0008 D4). A customer links a bank once in a browser and
 * everything after it is here.
 *
 * `dry_run=true` is offered on the five verbs that can genuinely preview
 * something — the three import-workflow writes, plus unlink and reconcile. It
 * is deliberately absent from the account-config updates and the status
 * refresh: a preview that only echoes its input back teaches a caller to trust
 * a check that never had a chance to catch the mistake.
 */

const itemPath = ledgerPathSchema.extend({
  itemId: z.string().openapi({
    description:
      "The linked bank's `id` (pitm_…) as `GET …/banks` lists it, not its `itemId` field, which is Plaid's",
  }),
});
const accountPath = ledgerPathSchema.extend({
  accountId: z.string().openapi({
    description:
      "The bank account's `id` (pacc_…) as `GET …/bank-accounts` lists it, not its `accountId` field, which is Plaid's",
  }),
});
export const bankAccountQuery = z
  .object({
    accountId: z.string().optional().openapi({
      description:
        "Restrict to one bank account, by its `id` (pacc_…), not its Plaid `accountId`",
    }),
  })
  // Strict like its MCP twin and noPreviewQuery: an unknown key is a
  // mistyped filter, not an unfiltered list (w23-routine/112).
  .strict();

/**
 * The staging area's read: the account filter plus a page. Omitting both `page`
 * and `limit` returns every staged row, which the dashboard's Bank Sync table
 * relies on; passing `page` without `limit` reads pages of 30, and an agent
 * can pass `limit` (at most 100) so a first sync of months of history does not
 * arrive as one result.
 */
export const unsyncedTransactionsQuery = bankAccountQuery
  .extend(paginationSchema.shape)
  .strict();

const dryRunQuery = z
  .object({
    dry_run: booleanQuery.openapi({
      description:
        "Validate and report what would change, without changing anything.",
    }),
    // Alias (w23-routine/m9/t002): request bodies spell it `dryRun`.
    dryRun: booleanQuery.openapi({
      description: "Alias of dry_run, as request bodies spell it.",
    }),
  })
  // Strict, and so are the bodies below: the bank writes read the preview
  // flag here only, and a stray key elsewhere must not mean "commit" (w1/218).
  .strict();
const noPreviewQuery = z
  .object({
    dry_run: z.literal("false").optional(),
    dryRun: z.literal("false").optional(),
  })
  .strict();

/**
 * A bank connection as every read returns it, with its newest sync — the
 * value GraphQL's `PlaidItemType.lastSync` gives (w31-routine/m1).
 */
const bankConnectionSchema = z
  .object({
    id: z.string().openapi({
      description:
        "The connection's own id (pitm_…), which the bank routes take",
    }),
    itemId: z.string().openapi({ description: "Plaid's item id" }),
    institutionId: z.string(),
    institutionName: z.string(),
    status: z.string().openapi({
      description: "`active`, `requires_reauth`, or `disabled`",
    }),
    errorCode: z.string().optional(),
    errorMessage: z.string().optional(),
    lastSync: z
      .object({
        status: z.string().openapi({
          description: "`success`, `partial`, or `failed`",
        }),
        timestamp: z.string().openapi({
          description:
            "When the sync completed, or when it started for a sync logged without a completion time",
        }),
        transactionsAdded: z.number().int(),
        errorMessage: z.string().nullable(),
      })
      .nullable()
      .openapi({
        description:
          "The connection's newest sync; null when it has never synced",
      }),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("BankConnection");

/** One bank, with what a disconnect would take and touch (w31-routine/775). */
const bankConnectionDetailSchema = bankConnectionSchema
  .extend({
    waitingTransactions: z.number().int().optional().openapi({
      description: WAITING_TRANSACTIONS_DESCRIPTION,
    }),
    alsoConnectedTo: z.array(z.string()).optional().openapi({
      description: ALSO_CONNECTED_TO_DESCRIPTION,
    }),
  })
  .openapi("BankConnectionDetail");

/** One staged row's AI suggestion, as every surface returns it (w4/m62). */
const bankCategorySuggestionSchema = categorySuggestionSchema
  .extend({
    transactionId: z.string().openapi({
      description:
        "The staged row's Plaid `transactionId`, the id `POST …/bank-transactions/submit` takes; pair suggestions with rows by it, not by `rowIndex`, since the staging queue can change between reads",
    }),
    source: z.literal("ai"),
  })
  .openapi("BankCategorySuggestion");

/**
 * The caller, as a value the Plaid services will accept.
 *
 * Every v1 route sits behind the identity gate, so this is always present — but
 * the Plaid services take `Identity` non-optionally where the ledger services
 * take `Identity | undefined`, and fifteen bare `!` assertions would be one
 * unexamined claim repeated fifteen times. Stated once, and it throws rather
 * than handing `undefined` to something that would report it as "item not
 * found" — sending a caller after the wrong problem.
 */
function callerOf(identity: Identity | undefined): Identity {
  if (!identity) {
    throw new UnauthenticatedError(
      "This endpoint requires an authenticated caller",
    );
  }
  return identity;
}

const V1 = "/api-gateway/v1/ledgers/{owner}/{name}";

export const BANK_ROUTES = [
  // --- reads ---------------------------------------------------------------
  v1Route({
    method: "get",
    path: `${V1}/banks`,
    summary: "List linked banks",
    description:
      "Every bank connection linked to this ledger, with its status and its newest sync.",
    params: ledgerPathSchema,
    responses: { 200: json("Linked banks", z.array(bankConnectionSchema)) },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.plaidItem.getItems(
        callerOf(identity),
        ledgerIdOf(params),
      ),
  }),
  v1Route({
    method: "get",
    path: `${V1}/banks/{itemId}`,
    summary: "Get one linked bank",
    description:
      "Status, institution details and newest sync for a single bank connection, with what unlinking it would delete and where else the bank may stop then.",
    params: itemPath,
    responses: { 200: json("The bank connection", bankConnectionDetailSchema) },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.plaidItem.getItem(
        callerOf(identity),
        params.itemId,
        ledgerIdOf(params),
      ),
  }),
  v1Route({
    method: "get",
    path: `${V1}/banks/{itemId}/accounts`,
    summary: "List a bank's accounts",
    description: "The accounts this bank connection shares.",
    params: itemPath,
    responses: { 200: json("Bank accounts") },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.plaidItem.getAccounts(
        callerOf(identity),
        params.itemId,
        ledgerIdOf(params),
      ),
  }),
  v1Route({
    method: "get",
    path: `${V1}/bank-accounts`,
    summary: "List every bank account on the ledger",
    description:
      "Accounts across all linked banks, with their institution and ledger-account mapping.",
    params: ledgerPathSchema,
    responses: { 200: json("Bank accounts") },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.plaidItem.getAccountsForLedger(
        callerOf(identity),
        ledgerIdOf(params),
      ),
  }),
  v1Route({
    method: "get",
    path: `${V1}/bank-transactions/unsynced`,
    summary: "List transactions not yet in the ledger",
    description:
      "Transactions pulled from the bank that have not been written into the ledger. " +
      `${ROW_CURRENCY_NOTE} ${PENDING_ROW_NOTE}`,
    params: ledgerPathSchema,
    query: unsyncedTransactionsQuery,
    pagedRead: "bankUnsyncedTransactions",
    responses: { 200: json("Unsynced transactions") },
    handler: async ({ layers }, { identity, params, query }) =>
      layers.services.plaidItem.getUnsyncedTransactions(
        callerOf(identity),
        query.accountId,
        ledgerIdOf(params),
        { page: query.page, limit: query.limit },
      ),
  }),
  v1Route({
    method: "get",
    refusesCookie: true,
    path: `${V1}/bank-transactions/suggested-categories`,
    summary: "Suggest a ledger account per unsynced transaction",
    description:
      "An AI guess at a ledger account for each staged transaction, chosen from the ledger's open accounts — what an importer should propose before asking. Each suggestion names its row's `transactionId`. The model reads at most 500 rows per call, and each call counts against the plan's AI allowance: a spent allowance is refused with `RESOURCE_LIMIT_REACHED`.",
    params: ledgerPathSchema,
    query: bankAccountQuery,
    responses: {
      200: json("Category suggestions", z.array(bankCategorySuggestionSchema)),
    },
    handler: async ({ layers }, { identity, params, query }) =>
      layers.services.plaidItem.suggestCategories(
        callerOf(identity),
        ledgerIdOf(params),
        query.accountId,
      ),
  }),
  v1Route({
    method: "get",
    refusesCookie: true,
    path: `${V1}/banks/{itemId}/suggested-mapping`,
    summary: "Suggest a ledger account per bank account",
    description:
      "Which ledger account each of this bank's accounts most likely corresponds to, as an AI guess. Counts against the plan's AI allowance: a spent allowance is refused with `RESOURCE_LIMIT_REACHED`.",
    params: itemPath,
    responses: { 200: json("Account mapping suggestions") },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.plaidItem.suggestAccountMapping(
        callerOf(identity),
        ledgerIdOf(params),
        params.itemId,
      ),
  }),

  // --- writes --------------------------------------------------------------
  v1Route({
    method: "post",
    path: `${V1}/banks/{itemId}/sync`,
    summary: "Pull new transactions from the bank",
    description:
      "Fetches transactions from the bank into the staging area. `dry_run=true` reports what would arrive without storing it or advancing the sync cursor, so the real sync that follows returns the same thing. A bank that needs its user to sign in again is refused, preview included, with 400 BAD_USER_INPUT and `error.metadata.reasonCode: BANK_LOGIN_REQUIRED`: reconnect the bank in the web app, the only place that can sign in to it, then sync again.",
    params: itemPath,
    query: dryRunQuery,
    responses: { 200: json("Sync result, or a preview of one") },
    handler: async ({ layers }, { identity, params, query }) =>
      layers.services.plaidSync.syncItemTransactions(
        callerOf(identity),
        params.itemId,
        "manual",
        ledgerIdOf(params),
        resolveFlagAlias(
          { primary: query.dry_run, legacy: query.dryRun },
          DRY_RUN_NAMES,
        ),
      ),
  }),
  v1Route({
    method: "post",
    path: `${V1}/bank-transactions/submit`,
    summary: "Write staged transactions into the ledger",
    description:
      "Appends the named transactions as beancount directives, in the order sent, which `entryHashes` and the preview keep. `files` names every file written. `dry_run=true` runs every check and returns the exact entries that would be written, each with the `filename` it would go to.",
    params: ledgerPathSchema,
    query: dryRunQuery,
    body: z
      .object({
        transactions: z
          .array(
            z
              .object({
                transactionId: z.string().openapi({
                  description:
                    "The staged row's `transactionId`. camelCase only here; the MCP bank tool also accepts `transaction_id`.",
                }),
                targetAccount: z.string().openapi({
                  description:
                    "The ledger account to book this against. camelCase only here; the MCP bank tool also accepts `target_account`.",
                  example: "Expenses:Groceries",
                }),
                sourceAccount: z.string().optional().openapi({
                  description:
                    "Overrides the source account normally derived from the mapping. camelCase only here; the MCP bank tool also accepts `source_account`.",
                }),
                allowDuplicate: z
                  .boolean()
                  .optional()
                  .openapi({ description: ALLOW_DUPLICATE_DESCRIPTION }),
              })
              .strict(),
          )
          .min(1),
        filename: z.string().optional().openapi({
          description:
            "Which ledger file to append to; must already exist. Omitted, the ledger's own options route each transaction by its date, as they route one added through `POST …/entries`.",
        }),
      })
      .strict()
      .openapi("BankTransactionSubmission"),
    responses: { 200: json("Submission result, or a preview of one") },
    handler: async ({ layers }, { identity, params, body, query }) => {
      const [owner, name] = ledgerIdOf(params).split("/");
      return layers.services.plaidSync.submitTransactionsToLedger(
        callerOf(identity),
        owner,
        name,
        body.transactions,
        body.filename,
        resolveFlagAlias(
          { primary: query.dry_run, legacy: query.dryRun },
          DRY_RUN_NAMES,
        ),
      );
    },
  }),
  v1Route({
    method: "delete",
    path: `${V1}/bank-transactions`,
    summary: "Discard staged transactions",
    description:
      "Removes transactions from the staging area for good: a later sync does not bring them back, and there is no undo. A pending charge that posts is staged anew. Already-written ones are refused. `dry_run=true` lists exactly what would go.",
    params: ledgerPathSchema,
    query: dryRunQuery,
    body: z
      .object({ transactionIds: z.array(z.string()).min(1) })
      .strict()
      .openapi("BankTransactionDiscard"),
    responses: { 200: json("Deletion result, or a preview of one") },
    handler: async ({ layers }, { identity, params, body, query }) =>
      layers.services.plaidSync.deleteTransactions(
        callerOf(identity),
        ledgerIdOf(params),
        body.transactionIds,
        resolveFlagAlias(
          { primary: query.dry_run, legacy: query.dryRun },
          DRY_RUN_NAMES,
        ),
      ),
  }),
  v1Route({
    method: "post",
    path: `${V1}/banks/{itemId}/reconcile`,
    summary: "Re-read which accounts the bank shares",
    description:
      "Adds accounts the bank now shares and removes ones it no longer does. `removedAccounts` names each one removed, with the number of staged transactions that were deleted with it. `dry_run=true` returns that diff without applying it.",
    params: itemPath,
    query: dryRunQuery,
    responses: { 200: json("Reconcile result, or a preview of one") },
    handler: async ({ layers }, { identity, params, query }) =>
      layers.services.plaidItem.reconcileItemAccounts(
        callerOf(identity),
        params.itemId,
        ledgerIdOf(params),
        resolveFlagAlias(
          { primary: query.dry_run, legacy: query.dryRun },
          DRY_RUN_NAMES,
        ),
      ),
  }),
  v1Route({
    method: "delete",
    path: `${V1}/banks/{itemId}`,
    summary: "Unlink a bank",
    description:
      "Severs the bank connection and deletes its account mappings and staged transactions; entries in the ledger stay. `dry_run=true` reports what would go, without doing it: the institution, every account, and in `waitingTransactions` how many staged transactions still wait for review. `alsoConnectedTo` names your other ledgers where the same bank may stop too.",
    params: itemPath,
    query: dryRunQuery,
    responses: { 200: json("Unlink result, or a preview of one") },
    handler: async ({ layers }, { identity, params, query }) =>
      layers.services.plaidItem.unlinkItem(
        callerOf(identity),
        params.itemId,
        ledgerIdOf(params),
        resolveFlagAlias(
          { primary: query.dry_run, legacy: query.dryRun },
          DRY_RUN_NAMES,
        ),
      ),
  }),
  v1Route({
    method: "post",
    path: `${V1}/banks/{itemId}/refresh`,
    summary: "Refresh a bank's connection status",
    description:
      "Refreshes and stores the connection status from the bank. Preview is unsupported; dry_run=true is rejected.",
    params: itemPath,
    query: noPreviewQuery,
    body: z.object({}).strict().default({}),
    responses: {
      200: json("The refreshed connection", bankConnectionSchema),
    },
    handler: async ({ layers }, { identity, params }) =>
      layers.services.plaidItem.refreshItemStatus(
        callerOf(identity),
        params.itemId,
        ledgerIdOf(params),
      ),
  }),
  v1Route({
    method: "put",
    path: `${V1}/bank-accounts/{accountId}/mapping`,
    summary: "Map a bank account to a ledger account",
    description:
      "Sets which ledger account this bank account's transactions book against. No `dry_run`: the preview would only echo the value you sent.",
    params: accountPath,
    query: noPreviewQuery,
    body: z
      .object({ ledgerAccount: z.string() })
      .strict()
      .openapi("BankAccountMapping"),
    responses: { 200: json("Whether the mapping changed") },
    handler: async ({ layers }, { identity, params, body }) =>
      layers.services.plaidItem.updateAccountMapping(
        callerOf(identity),
        params.accountId,
        body.ledgerAccount,
        ledgerIdOf(params),
      ),
  }),
  v1Route({
    method: "put",
    path: `${V1}/bank-accounts/{accountId}/currency`,
    summary: "Set a bank account's currency",
    description:
      "Sets the currency its transactions are booked in. No `dry_run`, for the same reason as the mapping above.",
    params: accountPath,
    query: noPreviewQuery,
    body: z
      .object({ currency: z.string() })
      .strict()
      .openapi("BankAccountCurrency"),
    responses: { 200: json("Whether the currency changed") },
    handler: async ({ layers }, { identity, params, body }) =>
      layers.services.plaidItem.updateAccountCurrency(
        callerOf(identity),
        params.accountId,
        body.currency,
        ledgerIdOf(params),
      ),
  }),
] as const;
