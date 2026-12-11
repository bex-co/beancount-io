import type { Tool, ToolExecutionOptions } from "ai";
import { FILE_EXISTS_HINT } from "@/foundation/fava";
import { APPEND_ENTRY_AS_TEXT_HINT } from "@/features/ledger/utils/entry-file-resolver";
import { ENTRY_POINT_HINT } from "@/features/ledger/utils/ledger-entry-point";
import { REUPLOAD_HINT } from "@/features/llm/service/llm-service";
import { TEMP_ASSET_NOT_FOUND_HINT } from "@/server/api/authorization";

/**
 * The in-product agent's own wording of shared refusal hints (w31-routine/484).
 *
 * A refusal raised on REST, GraphQL and MCP carries one hint, naming each
 * surface's operation (w31-routine/410). The agent behind the dashboard's and
 * mobile's Ask reaches the same services through six tools of its own, so
 * those names sent it to tools it does not have: told to update a file with
 * MCP `updateLedgerFiles`, it has only `editLedgerFiles`. Each entry maps a
 * shared hint, or the part of one that names another surface's operation, to
 * what the agent can do with its own tools.
 *
 * `one-surface-hints.test.ts` fails on a hint naming an MCP tool the agent
 * lacks unless it is a key here or out of the agent's reach.
 */
export const AGENT_HINTS: ReadonlyMap<string, string> = new Map([
  [
    FILE_EXISTS_HINT,
    "Creating is for a new file. To overwrite this one deliberately, send it as a `replace` operation with its `sha` from `readLedgerFiles`. Or choose another path.",
  ],
  [
    ENTRY_POINT_HINT,
    "Replace its content instead: send it as a `replace` operation with its `sha` from `readLedgerFiles`.",
  ],
  [
    TEMP_ASSET_NOT_FOUND_HINT,
    "Re-check the `objectKey` against the [Uploaded file references] section of the message: keys belong to the uploading user and expire. If it matches, ask the user to attach the file again.",
  ],
  [REUPLOAD_HINT, "ask the user to attach it to the conversation again."],
  [
    APPEND_ENTRY_AS_TEXT_HINT,
    "write the entry into a file the ledger already loads with `editLedgerFiles`.",
  ],
]);

/** A tool result whose hint carries each shared text in the agent's words. */
function inAgentWords<T>(output: T): T {
  if (typeof output !== "object" || output === null) return output;
  const { errorHint } = output as { errorHint?: unknown };
  if (typeof errorHint !== "string") return output;
  let hint = errorHint;
  for (const [shared, own] of AGENT_HINTS) hint = hint.replaceAll(shared, own);
  return hint === errorHint ? output : { ...output, errorHint: hint };
}

/** The agent's tools, each answering in {@link inAgentWords}. */
export function withAgentHints<T extends Record<string, Tool>>(tools: T): T {
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const { execute } = tool;
      if (!execute) return [name, tool];
      return [
        name,
        {
          ...tool,
          execute: async (
            input: unknown,
            options: ToolExecutionOptions<unknown>,
          ) => inAgentWords(await execute(input, options)),
        },
      ];
    }),
  ) as T;
}
