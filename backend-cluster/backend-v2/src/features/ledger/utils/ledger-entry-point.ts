import { BadUserInputError } from "@/shared/errors";

/** The file the ledger service loads first; every other file hangs off it. */
export const LEDGER_ENTRY_POINT = "main.bean";

/**
 * What a delete or rename of the entry point is told. REST, GraphQL and MCP
 * all refuse it, so it names each surface's file update; it named MCP's and
 * REST's only (w31-routine/410).
 */
export const ENTRY_POINT_HINT =
  "Replace its content instead: MCP `updateLedgerFiles` with `content`, GraphQL `updateLedgerFile`, or REST `PUT` on the file with its `sha`.";

/**
 * Refuses deleting or renaming the entry point: the commit lands, then every
 * read of the ledger fails until the file comes back (w23-routine/031).
 */
export function assertKeepsEntryPoint(
  path: string,
  change: "deleted" | "renamed",
  field = "path",
): void {
  if (path !== LEDGER_ENTRY_POINT) return;
  throw new BadUserInputError(
    `${LEDGER_ENTRY_POINT} is the ledger's entry point and can't be ${change}`,
    field,
    ENTRY_POINT_HINT,
  );
}
