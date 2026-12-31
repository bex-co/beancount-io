import { INCLUDE_SOURCE_DESCRIPTION } from "@/features/ledger/utils/include-source-description";
import { z } from "zod";
import { JOURNAL_FILTER_DESCRIPTION } from "@/features/ledger/utils/journal-filter-description";
import { RELATIVE_TIME_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";
import { JOURNAL_KINDS } from "@/features/ledger/utils/journal-kinds";
import { logger } from "@/shared/logger";
import type { ToolContext } from "../tools/types";
import { toolOutputSchema } from "../tools/types";
import { runToolSafely } from "../utils/run-tool";
import { BadUserInputError } from "@/shared/errors";
import {
  PENDING_ROW_NOTE,
  ROW_CURRENCY_NOTE,
} from "@/features/plaid/utils/plaid-constants";
import { countedRows } from "@/shared/page-info";
import {
  MAX_TOOL_RESULT_BYTES,
  pageWithin,
  rowsWithin,
} from "../utils/result-ceiling";

/**
 * Read-only list tools for hosts that consume tools and not resources
 * (ADR 019 D7). Each wraps exactly the service call of a resource twin and is
 * authorized the same way; the rule they answer is that an identifier a tool
 * needs must be obtainable from some tool's output. Without them, ChatGPT and
 * Copilot's cloud agent cannot reach the ids the bank tools,
 * `getEntryContext`, `updateEntrySource`, and `deleteEntrySource` require.
 */

const toolLogger = logger.child({ module: "tool:list" });

// --- listBankConnections ----------------------------------------------------

export const listBankConnectionsDescription =
  "List linked bank connections and their accounts. The bank tools take a row's own `id`: a connection's `id` (pitm_…) as `itemId`, not its `itemId` field, which is Plaid's; an account's `id` (pacc_…) as `accountId`, not its `accountId` field.";

export const listBankConnectionsInput = z.object({}).strict();

export const listBankConnectionsOutput = toolOutputSchema(
  z.object({
    connections: z.array(z.unknown()),
    accounts: z.array(z.unknown()),
  }),
);

export async function executeListBankConnections(
  ctx: ToolContext,
  _input: z.infer<typeof listBankConnectionsInput>,
) {
  const { services, identity, ledgerId } = ctx;
  return runToolSafely({
    logger: toolLogger,
    message: "Listing bank connections failed",
    context: { tool: "listBankConnections" },
    execute: async () => {
      // The two resource twins' calls (`bankList`, `bankAccounts`), each
      // authorized by its own service exactly as the resource is.
      const [connections, accounts] = await Promise.all([
        services.plaidItem.getItems(identity, ledgerId),
        services.plaidItem.getAccountsForLedger(identity, ledgerId),
      ]);
      return { connections, accounts };
    },
  });
}

// --- listStagedBankTransactions ---------------------------------------------

export const listStagedBankTransactionsDescription =
  "List bank transactions staged for import, newest first. Each row's `transactionId` — not its `id` — feeds importStagedBankTransactions and discardStagedBankTransactions. Page with `page` and `limit`; omit both for all rows (cut at 100 KB; offset). After acting on a page, read page 1 again. " +
  `${ROW_CURRENCY_NOTE} ${PENDING_ROW_NOTE}`;

// Strict JSON input (w23-routine/112, w31-routine/070): unlike REST's `unsyncedTransactionsQuery`
// (which uses `intQuery()` for URL query strings and `.openapi()` for
// OpenAPI descriptions), MCP arguments arrive as JSON and publish `.describe()`
// in `tools/list`.
export const listStagedBankTransactionsInput = z
  .object({
    accountId: z
      .string()
      .optional()
      .describe(
        "One bank account, by its `id` (pacc_…) from listBankConnections.",
      ),
    page: z.number().int().min(1).optional().describe("1-based page."),
    limit: z.number().int().min(1).max(100).optional().describe("At most 100."),
    // No description: tools/list stays inside its byte gate, as
    // `listLedgerFiles`' offset does (w31-routine/637).
    offset: z.number().int().min(0).optional(),
  })
  .strict();

export const listStagedBankTransactionsOutput = toolOutputSchema(
  z.array(z.unknown()),
);

export async function executeListStagedBankTransactions(
  ctx: ToolContext,
  input: z.infer<typeof listStagedBankTransactionsInput>,
) {
  const { services, identity, ledgerId } = ctx;
  const { accountId, page, limit, offset } =
    listStagedBankTransactionsInput.parse(input);
  return runToolSafely({
    logger: toolLogger,
    message: "Listing staged bank transactions failed",
    context: { tool: "listStagedBankTransactions" },
    execute: async () => {
      // Two paging spells at once have no reading: `page`/`limit` page the
      // service's rows, `offset` resumes this tool's own cut listing.
      if (offset !== undefined && (page !== undefined || limit !== undefined)) {
        throw new BadUserInputError(
          "Pass offset or page/limit, not both.",
          "offset",
          "Read on from a cut listing with offset alone, or page with page and limit.",
        );
      }
      // The `bankUnsyncedTransactions` resource's call, with its account filter.
      const rows = await services.plaidItem.getUnsyncedTransactions(
        identity,
        accountId,
        ledgerId,
        { page, limit },
      );
      // Unpaged, every staged row comes back and a sync stages hundreds:
      // past about 260 rows the result passes what a host hands a model, so
      // the tool's listing stops at the ceiling and counts every row, like
      // `listLedgerFiles` (w31-routine/637). A page/limit call holds at most
      // 100 rows and is returned as the service pages it; the resource,
      // REST and GraphQL list every row unpaged, as before.
      if (page !== undefined || limit !== undefined) return rows;
      const sliced = rows.slice(offset ?? 0);
      const kept = rowsWithin(sliced);
      return kept.length < sliced.length || offset !== undefined
        ? countedRows(kept, rows.length)
        : rows;
    },
  });
}

// --- listLedgerEntries ----------------------------------------------------

/**
 * The journal resource's twin (w6/008): `getEntryContext` and
 * `updateEntrySource` and `deleteEntrySource` take an existing entry's hash, which no tool returned —
 * BQL's `id` is a directive index, and file reads have no entries.
 */
export const listLedgerEntriesDescription =
  "List journal entries, each with the entry_hash getEntryContext, updateEntrySource, and deleteEntrySource take; include_source adds each entry's text and sha256sum, so a bulk edit needs no getEntryContext call. Narrows by account, filter, time, directiveTypes, and the transactionSubtypes, documentSubtypes, and customSubtypes filters; pages with limit and offset; total counts every match. Same data as the journal resource.";

export const listLedgerEntriesInput = z.object({
  account: z.string().optional().describe("Account filter, e.g. Assets:Bank."),
  filter: z.string().optional().describe(JOURNAL_FILTER_DESCRIPTION),
  time: z
    .string()
    .optional()
    .describe(
      "Time expression, e.g. 2026-08. Pre-window `open` directives are preserved as context and counted in total. " +
        RELATIVE_TIME_DESCRIPTION,
    ),
  // The published schema lists the kinds; matching ignores case, so the
  // service, not the schema, refuses an unknown one (w23-routine/006).
  directiveTypes: z
    .array(z.string().meta({ enum: [...JOURNAL_KINDS.directiveTypes] }))
    .optional()
    .describe(
      'Directive types to include, e.g. ["Transaction"], or ["Query"] for stored queries; case does not matter.',
    ),
  // Subtype filters, as on the journal resource and REST (w23-routine/202): each
  // narrows only its own directive family and passes the others through, so
  // pair them with directiveTypes to restrict the families returned.
  transactionSubtypes: z
    .array(z.string().meta({ enum: [...JOURNAL_KINDS.transactionSubtypes] }))
    .optional()
    .describe(
      'Transaction flag filter, e.g. ["cleared"]: narrows transactions only, other directive families pass through; case does not matter.',
    ),
  documentSubtypes: z
    .array(z.string().meta({ enum: [...JOURNAL_KINDS.documentSubtypes] }))
    .optional()
    .describe(
      "Document subtype filter: narrows documents only, other directive families pass through; case does not matter.",
    ),
  customSubtypes: z
    .array(z.string().meta({ enum: [...JOURNAL_KINDS.customSubtypes] }))
    .optional()
    .describe(
      "Custom-directive subtype filter: narrows custom directives only, other directive families pass through; case does not matter.",
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe(
      `Page size, 1-1000; defaults to 20; a page also stops at ${MAX_TOOL_RESULT_BYTES / 1000} KB.`,
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Entries to skip; defaults to 0."),
  include_source: z.boolean().optional().describe(INCLUDE_SOURCE_DESCRIPTION),
  includeSource: z
    .boolean()
    .optional()
    .describe("Alias of include_source, as GraphQL spells it."),
});

export const listLedgerEntriesOutput = toolOutputSchema(
  z.object({
    total: z.number(),
    data: z.array(z.record(z.string(), z.unknown())),
    // Result-level: true when the filtered result holds no entries, even
    // on a non-empty ledger (w23-routine/111).
    is_empty: z
      .boolean()
      .describe("True when this result holds no entries (total 0)."),
  }),
);

export async function executeListLedgerEntries(
  ctx: ToolContext,
  input: z.infer<typeof listLedgerEntriesInput>,
): Promise<z.infer<typeof listLedgerEntriesOutput>> {
  const { services, identity, ledgerId } = ctx;
  return runToolSafely({
    logger: toolLogger,
    message: "Listing ledger entries failed",
    context: { tool: "listLedgerEntries" },
    execute: async () =>
      // The same service call as the `ledgerJournal` resource, REST
      // `journal`, and GraphQL `getLedgerJournal`; only the tool's page is
      // cut to fit one result (w31-routine/628). `limit` goes to 1,000 and an
      // entry has no size bound of its own: 1,000 transactions of the demo
      // ledger were a 640 KB result, and 200 with `include_source` 205 KB, so
      // a host cut or refused the result before the agent read
      // `page.hasMore`. `total` still counts every match.
      pageWithin(
        await services.ledgerJournal.getJournal({
          ledgerId,
          identity,
          query: input,
        }),
        "data",
      ),
  });
}
