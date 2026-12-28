import { tool } from "ai";
import { z } from "zod";
import { logger } from "@/shared/logger";
import { countedRows } from "@/shared/page-info";
import type { ToolContext } from "./types";
import { toolOutputSchema } from "./types";
import { runToolSafely } from "../utils/run-tool";
import { CUT_AT_CEILING, rowsWithin } from "../utils/result-ceiling";
import { normalizeAgentDirPath } from "./agent-repo-path";

const toolLogger = logger.child({ module: "tool:list-ledger-files" });

const description =
  "List files and directories in the ledger repo, one directory level at a time, directories first.";

const listLedgerFilesInputSchema = z.object({
  dir_path: z
    .string()
    .optional()
    .describe(
      "Directory to list; omit or '.' for root. A trailing '/' is fine.",
    ),
});

export const listLedgerFilesOutputSchema = toolOutputSchema(
  z.array(
    z.object({
      path: z.string(),
      name: z.string(),
      type: z.enum(["file", "dir"]),
      size: z.number(),
      sha: z.string(),
      lastCommitSha: z.string().nullable(),
      lastCommitterDate: z.string().nullable(),
      lastAuthorDate: z.string().nullable(),
    }),
  ),
);
export type ListLedgerFilesOutput = z.infer<typeof listLedgerFilesOutputSchema>;

export async function executeListLedgerFiles(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: { dir_path?: string },
): Promise<ListLedgerFilesOutput> {
  const { services, identity, ledgerId } = ctx;
  toolLogger.debug("Listing ledger files", { dir_path: input.dir_path });
  return runToolSafely({
    logger: toolLogger,
    message: "Failed to list files",
    context: { dir_path: input.dir_path },
    execute: async () => {
      const entries = await services.ledgerRepo.listDirContent({
        ledgerId,
        identity,
        dirPath: normalizeAgentDirPath(input.dir_path),
      });
      // Everything the listing knows, as REST and GraphQL return it: sha is
      // the lock of a delete or update (w21/200), the dates say which files
      // changed recently (w31-routine/395).
      return entries.map((e) => ({
        path: e.path,
        name: e.name,
        type: e.type,
        size: e.size,
        sha: e.sha,
        lastCommitSha: e.lastCommitSha,
        lastCommitterDate: e.lastCommitterDate,
        lastAuthorDate: e.lastAuthorDate,
      }));
    },
  });
}

// --- MCP's listing (w31-routine/637) ---------------------------------------

export const listLedgerFilesPageDescription = `List one directory level of the ledger repo, directories first (${CUT_AT_CEILING}; offset).`;

export const listLedgerFilesPageInputSchema = listLedgerFilesInputSchema.extend(
  { offset: z.number().int().min(0).optional() },
);

/**
 * The MCP tool's listing: the same read, stopped at 100 KB from `offset`. An
 * entry is about 350 bytes and the receipt flow files every receipt in one
 * folder, so a year of them ran past what a host hands the model. The whole
 * folder's count rides beside the bare array for the page signal. The in-app
 * agent, REST and GraphQL list every entry: none of them carries a page.
 */
export async function executeListLedgerFilesPage(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: z.infer<typeof listLedgerFilesPageInputSchema>,
): Promise<ListLedgerFilesOutput> {
  const listed = await executeListLedgerFiles(ctx, input);
  if (!listed.ok) return listed;
  const rows = listed.result;
  return {
    ok: true,
    result: countedRows(rowsWithin(rows.slice(input.offset ?? 0)), rows.length),
  };
}

export function createListLedgerFilesTool(ctx: ToolContext) {
  return tool({
    description,
    inputSchema: listLedgerFilesInputSchema,
    outputSchema: listLedgerFilesOutputSchema,
    // The model needs what to open and what changed lately; an edit takes its
    // `sha` from readLedgerFiles. The client still receives every field.
    toModelOutput: ({ output }) => ({
      type: "json",
      value: output.ok
        ? {
            ok: true,
            result: output.result.map(
              ({ path, type, size, lastCommitterDate }) => ({
                path,
                type,
                size,
                lastCommitterDate,
              }),
            ),
          }
        : output,
    }),
    execute: (input) =>
      executeListLedgerFiles(
        {
          services: ctx.services,
          identity: ctx.identity,
          ledgerId: ctx.ledgerId,
        },
        input,
      ),
  });
}
