import { createBqlQueryTool } from "./bql-query-tool";
import { createReadLedgerFilesTool } from "./read-ledger-files-tool";
import { createListLedgerFilesTool } from "./list-ledger-files-tool";
import { createEditLedgerFilesTool } from "./edit-ledger-files-tool";
import { createParseReceiptTool } from "./parse-receipt-tool";
import { createInsertReceiptTransactionTool } from "./insert-receipt-transaction-tool";
import { withAgentHints } from "./agent-hints";
import type { ToolContext } from "./types";

export type { ToolContext };

export function createAgentTools(
  ctx: ToolContext,
  accessMode: "read" | "write" = "write",
) {
  // Refusals reach the agent in its own words: shared hints name REST,
  // GraphQL and MCP operations it does not have (w31-routine/484).
  const readTools = withAgentHints({
    runBqlQuery: createBqlQueryTool(ctx),
    readLedgerFiles: createReadLedgerFilesTool(ctx),
    listLedgerFiles: createListLedgerFilesTool(ctx),
    parseReceipt: createParseReceiptTool(ctx),
  });

  if (accessMode === "read") return readTools;

  return {
    ...readTools,
    ...withAgentHints({
      editLedgerFiles: createEditLedgerFilesTool(ctx),
      insertReceiptTransaction: createInsertReceiptTransactionTool(ctx),
    }),
  };
}

export type AgentTools = ReturnType<typeof createAgentTools>;
