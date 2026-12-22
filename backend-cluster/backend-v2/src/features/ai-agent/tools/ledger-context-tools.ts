import { z } from "zod";
import { logger } from "@/shared/logger";
import { parseLedgerId } from "@/shared/str";
import { resolveEntryHash } from "@/features/ledger/utils/entry-hash-alias";
import {
  ERROR_PAGE_MAX,
  MCP_ERROR_PAGE,
} from "@/features/ledger/utils/error-page";
import type { ToolContext } from "./types";
import type { McpRequestContext } from "../api/mcp-context";
import { toolOutputSchema } from "./types";
import { runToolSafely } from "../utils/run-tool";
import {
  CUT_AT_CEILING,
  LEAD_LINE_BYTES,
  pageWithin,
} from "../utils/result-ceiling";

const toolLogger = logger.child({ module: "tool:ledger-context" });

/**
 * The four reads every audit agent needed first (w2/m27:t003).
 *
 * Each wraps the same service call as its resource twin, so the parity tests
 * keep one list and two adapters (ADR 0008 D5) — a read becomes a tool here
 * only because agent runs showed it is the first thing an agent looks for and
 * clients do not surface the resource (ADR 0008 D2 exception).
 */

// --- listLedgers --------------------------------------------------------

/**
 * What a ledger's `size` is, as the MCP ledger reads (this tool, the metadata
 * and catalog resources) say it: their results carry no per-field schema, so
 * the description is where the unit goes (w1/598). deleteLedger's preview
 * publishes the long form, `LEDGER_STORAGE_SIZE_DESCRIPTION`, on the field.
 */
export const MCP_LEDGER_SIZE_NOTE =
  "A ledger's `size` is its Git storage in KiB, history included, not the `bytes` its size limit measures (`beancount://{owner}/{name}/size`).";

export const listLedgersDescription = `List the ledgers this credential can reach — every one when \`page\` and \`limit\` are omitted. A pinned credential returns its one ledger; for an unpinned credential, ledger tools take one of these as \`ledger: owner/name\`. ${MCP_LEDGER_SIZE_NOTE}`;

export const listLedgersInputSchema = z.object({
  page: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based page number, defaults to 1."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Page size, at most 100."),
});

export const listLedgersOutputSchema = toolOutputSchema(z.array(z.unknown()));

export async function executeListLedgers(
  ctx: Pick<McpRequestContext, "ledgerWorkflow" | "identity">,
  input: { page?: number; limit?: number },
): Promise<z.infer<typeof listLedgersOutputSchema>> {
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to list ledgers",
    execute: () =>
      // The same workflow call as the `accessibleLedgers` resource twin, so
      // the pin restriction applies identically on both primitives.
      ctx.ledgerWorkflow.listLedgers({
        identity: ctx.identity,
        args: { page: input.page, limit: input.limit },
      }),
  });
}

// --- checkLedger ----------------------------------------------------------

export const checkLedgerDescription = `Check a ledger's validity: errorCount, bean-check errors with file and line (${MCP_ERROR_PAGE} per page, ${CUT_AT_CEILING}; limit, offset), entry counts per directive type, and the latest commit.`;

export const checkLedgerInputSchema = z.object({
  limit: z.number().int().min(1).max(ERROR_PAGE_MAX).optional(),
  offset: z.number().int().min(0).optional(),
});

export const checkLedgerOutputSchema = toolOutputSchema(
  z.object({
    errorCount: z.number(),
    errors: z.array(z.unknown()),
    entriesCount: z.array(z.unknown()),
    latestCommit: z.unknown(),
  }),
);

export async function executeCheckLedger(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: z.infer<typeof checkLedgerInputSchema> = {},
): Promise<z.infer<typeof checkLedgerOutputSchema>> {
  const { services, identity, ledgerId } = ctx;
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to check ledger",
    context: { ledgerId },
    execute: async () => {
      // One service call per resource twin, in parallel: the `errors`,
      // `entries-count`, and `latest-commit` reads an agent would otherwise
      // make as three round trips. Errors come a page at a time with the
      // whole count, as the errors resource reads them (w31-routine/470).
      const [page, entriesCount, latestCommit] = await Promise.all([
        services.ledgerData.getErrorPage({
          ledgerId,
          identity,
          limit: input.limit ?? MCP_ERROR_PAGE,
          offset: input.offset,
        }),
        services.ledgerData.getEntriesCountPerType({ ledgerId, identity }),
        services.ledgerRepo.getLatestCommit({ ledgerId, identity }),
      ]);
      // The tool's page also stops at 100 KB, keeping room for a lead line
      // that names the first error (w31-routine/635): 1,000 errors of an
      // import to an unopened account were 233 KB, so a host cut the result
      // before the agent read `page.hasMore`. `errorCount` still counts them
      // all; the errors resource, REST and GraphQL return the whole page.
      return pageWithin(
        {
          errorCount: page.total,
          errors: page.errors,
          entriesCount,
          latestCommit,
        },
        "errors",
        LEAD_LINE_BYTES,
      );
    },
  });
}

// --- getLedgerContext -----------------------------------------------------

export const getLedgerContextDescription =
  "Read a ledger's working vocabulary in one call: attributes, open accounts, currencies, payees, years, and source files. Only payees are capped (payeeLimit, default 50; payeeCount is the full count).";

export const getLedgerContextInputSchema = z.object({
  payeeLimit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe("How many payees to return; defaults to 50."),
});

export const getLedgerContextOutputSchema = toolOutputSchema(
  z.object({
    attributes: z.unknown(),
    accounts: z.array(z.string()),
    currencies: z.array(z.string()),
    payees: z.array(z.string()),
    payeeCount: z.number().int(),
    years: z.array(z.string()),
    sourceFiles: z.array(z.string()),
    sourceFileCount: z.number().int(),
  }),
);

export async function executeGetLedgerContext(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: { payeeLimit?: number },
): Promise<z.infer<typeof getLedgerContextOutputSchema>> {
  const { services, identity, ledgerId } = ctx;
  const payeeLimit = input.payeeLimit ?? 50;
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to read ledger context",
    context: { ledgerId },
    execute: async () => {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const [attributes, accounts, currencies, payees, years, sourceFiles] =
        await Promise.all([
          services.ledgerData.getAttributes({ ledgerId, identity }),
          services.ledgerAccount.getAccounts(
            ledgerOwner,
            ledgerName,
            "open",
            identity,
          ),
          services.ledgerData.getCurrencies({ ledgerId, identity }),
          services.ledgerData.getPayees({ ledgerId, identity }),
          services.ledgerData.getYears({ ledgerId, identity }),
          services.ledgerData.getSourceFiles({ ledgerId, identity }),
        ]);
      return {
        // The attributes document carries every payee again; hold it to the
        // same limit, in a copy, so asking for one payee returns one
        // (w6/013). The standalone attributes and payees reads stay whole.
        attributes: Array.isArray(attributes?.payees)
          ? { ...attributes, payees: attributes.payees.slice(0, payeeLimit) }
          : attributes,
        accounts,
        currencies,
        payees: payees.slice(0, payeeLimit),
        payeeCount: payees.length,
        years,
        sourceFiles,
        sourceFileCount: sourceFiles.length,
      };
    },
  });
}

// --- getEntryContext ------------------------------------------------------

export const getEntryContextDescription =
  "Read the source context around one entry, by the entry_hash listLedgerEntries returns (as entryHash or entry_hash); updateEntrySource and deleteEntrySource take that hash and this result's sha256sum. Same data as the entry-context resource. `generated_from` marks a copy a plugin or pad made (amortize_over, forecast, padding): it shares its source's slice and sha256sum, so editing or deleting it changes the source and every copy; address the `generated_from` entry instead. `document_file` marks a file the documents folder supplies: it has no ledger line, so slice and sha256sum are empty and edits and deletes are refused; rename, move or delete that file instead. `not_booked: true` marks a transaction the ledger could not book (such as a sale with no matching lot): listed so it can be fixed, but no balance counts it.";

export const getEntryContextInputSchema = z.object({
  entryHash: z.string().optional().describe("The entry's hash."),
  entry_hash: z
    .string()
    .optional()
    .describe("Alias of entryHash, as list output spells it."),
});

export const getEntryContextOutputSchema = toolOutputSchema(z.unknown());

export async function executeGetEntryContext(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: { entryHash?: string; entry_hash?: string },
): Promise<z.infer<typeof getEntryContextOutputSchema>> {
  const { services, identity, ledgerId } = ctx;
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to read entry context",
    context: { ledgerId },
    execute: () =>
      // The same service call as the `ledgerEntryContext` resource twin.
      services.ledgerJournal.getContext({
        ledgerId,
        identity,
        entryHash: resolveEntryHash(input),
      }),
  });
}
