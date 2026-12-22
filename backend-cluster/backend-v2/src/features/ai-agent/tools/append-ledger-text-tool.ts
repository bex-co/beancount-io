import { z } from "zod";
import { logger } from "@/shared/logger";
import { parseLedgerId } from "@/shared/str";
import { MAX_APPENDED_DIRECTIVES } from "@/features/ledger/service/ledger-entry-service";
import {
  type McpRequestContext,
  ledgerSelection,
  mcpRequestId,
  resolveMcpLedger,
} from "../api/mcp-context";
import { toolOutputSchema, withWriteOutcome } from "./types";
import { runToolSafely } from "../utils/run-tool";
import { CUT_AT_CEILING } from "../utils/result-ceiling";
import {
  ALLOW_INVALID_NAMES,
  DRY_RUN_NAMES,
  resolveFlagAlias,
} from "@/features/ledger/utils/flag-alias";
import { summarizeWrite } from "@/features/ledger/utils/write-validation";
import { COMMIT_SHA_DESCRIPTION } from "@/features/ledger/utils/commit-revert";
import { normalizeAgentRepoPath } from "./agent-repo-path";

const toolLogger = logger.child({ module: "tool:append-ledger-text" });

export const appendLedgerTextDescription =
  "Append Beancount directive text as you would write it into a file; postings indented under " +
  "their transaction. Routes each directive to its file by type and date (path overrides) and " +
  `inserts it in date order. Max ${MAX_APPENDED_DIRECTIVES} directives. Non-directive text, and ` +
  "text introducing new bean-check errors (UNBALANCED when a transaction does not balance), are " +
  "refused unless allowInvalid. dry_run returns the diff and projected errors without " +
  "committing. Adds directives without rewriting files, unlike updateLedgerFiles. The " +
  "commit message is composed from the appended text; there is no message argument. Syntax: " +
  "https://beancount.github.io/docs/beancount_language_syntax/";

/**
 * The tool's input, built from the REST body so the two dialects of one
 * capability cannot drift (w2/m28:t005). `dry_run` keeps MCP's existing
 * snake-case spelling — it is what the file-edit tools already publish, and an
 * agent using both should not have to remember which one is which — with a
 * `dryRun` twin for callers pasting from REST or GraphQL (w23-routine/m9/t002).
 */
export const appendLedgerTextInputSchema = z
  .object({
    text: z
      .string()
      .describe('e.g. `2026-01-02 * "Cafe" ""` plus indented postings.'),
    path: z.string().optional().describe("Target file; omit to auto-route."),
    dry_run: z.boolean().optional(),
    dryRun: z
      .boolean()
      .optional()
      .describe("Alias of dry_run, as REST and GraphQL spell it."),
    allowInvalid: z.boolean().optional(),
    // Twin (w23-routine/m9/t003): no surface spells it `allow_invalid` yet.
    allow_invalid: z.boolean().optional().describe("Alias of allowInvalid."),
    requestId: mcpRequestId,
    ledger: ledgerSelection,
  })
  .strict();

export const appendLedgerTextOutputSchema = toolOutputSchema(
  withWriteOutcome({
    dry_run: z.boolean(),
    count: z.number().int().describe("Directives parsed out of the text"),
    diff: z
      .array(z.object({ path: z.string(), diff: z.string() }))
      .describe(`Unified diff per file on dry runs, ${CUT_AT_CEILING}`),
    appendedUnsorted: z
      .array(z.string())
      .describe("Files not in date order, so these went at the end"),
    commit: z.string().optional().describe(COMMIT_SHA_DESCRIPTION),
  }),
);

export async function executeAppendLedgerText(
  context: McpRequestContext,
  input: unknown,
): Promise<z.infer<typeof appendLedgerTextOutputSchema>> {
  const args = appendLedgerTextInputSchema.parse(input);
  const ledgerId = resolveMcpLedger(context, args.ledger);
  const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
  return runToolSafely({
    logger: toolLogger,
    message: "Appending directive text failed",
    context: { ledgerId },
    execute: async () => {
      const result = await context.ledgerEntryService.appendDirectiveText(
        context.identity,
        ledgerOwner,
        ledgerName,
        {
          text: args.text,
          path:
            args.path !== undefined
              ? normalizeAgentRepoPath(args.path)
              : undefined,
          dryRun: resolveFlagAlias(
            { primary: args.dry_run, legacy: args.dryRun },
            DRY_RUN_NAMES,
          ),
          allowInvalid: resolveFlagAlias(
            { primary: args.allow_invalid, legacy: args.allowInvalid },
            ALLOW_INVALID_NAMES,
          ),
        },
        args.requestId,
      );
      const validation = {
        errorsBefore: result.errorsBefore,
        errorsAfter: result.errorsAfter,
        newErrors: [...result.newErrors],
        valid: result.valid,
      };
      const unsorted =
        result.appendedUnsorted.length > 0
          ? ` (appended at the end of ${result.appendedUnsorted.join(", ")}: its directives are not in date order)`
          : "";
      return {
        summary: summarizeWrite(`${result.message}${unsorted}`, validation),
        dry_run: result.dryRun,
        count: result.count,
        diff: [...result.diff],
        appendedUnsorted: [...result.appendedUnsorted],
        ...(result.commit && { commit: result.commit }),
        wrote: [...result.wrote],
        entryHashes: [...result.entryHashes],
        validation,
      };
    },
  });
}
