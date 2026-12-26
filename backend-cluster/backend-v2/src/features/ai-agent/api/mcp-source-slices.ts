import { z } from "zod";
import {
  deleteSliceInput,
  deleteSlicesInput,
  moveSlicesInput,
  updateSliceInput,
  deleteSliceResult,
  deleteSlicesResult,
  moveSlicesResult,
  updateSliceResult,
} from "@/features/ledger/api/rest/v1/source-slice-handler";
import { resolveEntryHash } from "@/features/ledger/utils/entry-hash-alias";
import { moveEntriesParams } from "@/features/ledger/utils/move-entries";
import {
  ALLOW_INVALID_NAMES,
  DRY_RUN_NAMES,
  resolveFlagAlias,
} from "@/features/ledger/utils/flag-alias";
import { PREVIEW_FLAG_DESCRIPTION } from "@/features/ledger/utils/preview-flag-description";
import {
  mcpOutputSchema,
  toolOutputSchema,
  withWriteOutcome,
} from "../tools/types";
import { CUT_AT_CEILING } from "../utils/result-ceiling";
import { summarizeWrite } from "@/features/ledger/utils/write-validation";
import type { ReportedProjection } from "@/features/ledger/utils/bean-check-errors";
import {
  resolveMcpLedger,
  ledgerSelection,
  type McpRequestContext,
} from "./mcp-context";
import { mcpRequestId } from "./mcp-ledger-selection";
import { normalizeAgentRepoPath } from "../tools/agent-repo-path";

/**
 * MCP keeps its file-tool snake-case spelling for the preview flag while
 * REST spells it dryRun (same split the add/append paths ship; w23-routine/m7/t003).
 */
export const dryRunInput = {
  dry_run: z.boolean().optional().describe(PREVIEW_FLAG_DESCRIPTION),
  dryRun: z
    .boolean()
    .optional()
    .describe("Alias of dry_run, as REST and GraphQL spell it."),
} as const;

/** One MCP tool per entry-source operation (ADR 019, 2026-10-18; w1/m38). */
export const SOURCE_SLICE_OPERATION_SCHEMAS = {
  update: updateSliceInput.omit({ dryRun: true, requestId: true }).extend({
    ledger: ledgerSelection,
    ...dryRunInput,
    requestId: mcpRequestId,
  }),
  delete: deleteSliceInput.omit({ dryRun: true, requestId: true }).extend({
    ledger: ledgerSelection,
    ...dryRunInput,
    requestId: mcpRequestId,
  }),
  delete_many: deleteSlicesInput
    .omit({ dryRun: true, requestId: true })
    .extend({
      ledger: ledgerSelection,
      ...dryRunInput,
      requestId: mcpRequestId,
    }),
  move: moveSlicesInput
    .omit({ dryRun: true })
    .extend({ ledger: ledgerSelection, ...dryRunInput }),
} as const;

const dryRunOutput = { dry_run: z.boolean() } as const;
/**
 * The preview MCP cuts to its result ceiling (w31-routine/633); REST and
 * GraphQL return it whole, so the shared description stays theirs.
 */
const slicePreview = {
  preview: deleteSliceResult.shape.preview.describe(
    `Per-file affected text on dry runs, ${CUT_AT_CEILING}.`,
  ),
} as const;
export const withoutDryRun = <T extends { dryRun: unknown }>(shape: T) => {
  const { dryRun: _camel, ...rest } = shape;
  return rest;
};
/**
 * MCP publishes the verdict nested under `validation`, not flat as REST
 * does — strip the flat triple from the adopted REST shape (w23-routine/161).
 */
const withoutFlatProjection = <
  T extends {
    errorsBefore: unknown;
    errorsAfter: unknown;
    newErrors: unknown;
    valid: unknown;
  },
>(
  shape: T,
) => {
  const {
    errorsBefore: _before,
    errorsAfter: _after,
    newErrors: _new,
    valid: _valid,
    ...rest
  } = shape;
  return rest;
};

/** Each tool publishes only its own result shape, not the union of all three. */
export const SOURCE_SLICE_OPERATION_OUTPUTS = {
  update: mcpOutputSchema(
    toolOutputSchema(
      withWriteOutcome({
        ...withoutFlatProjection(withoutDryRun(updateSliceResult.shape)),
        ...slicePreview,
        ...dryRunOutput,
      }),
    ),
  ),
  delete: mcpOutputSchema(
    toolOutputSchema(
      withWriteOutcome({
        ...withoutFlatProjection(withoutDryRun(deleteSliceResult.shape)),
        ...slicePreview,
        ...dryRunOutput,
      }),
    ),
  ),
  delete_many: mcpOutputSchema(
    toolOutputSchema(
      withWriteOutcome({
        ...withoutFlatProjection(withoutDryRun(deleteSlicesResult.shape)),
        ...slicePreview,
        ...dryRunOutput,
      }),
    ),
  ),
  move: mcpOutputSchema(
    toolOutputSchema(
      withWriteOutcome({
        ...withoutFlatProjection(withoutDryRun(moveSlicesResult.shape)),
        preview: moveSlicesResult.shape.preview.describe(
          `Each moved entry's text as toPath receives it, with the file it leaves, ${CUT_AT_CEILING}.`,
        ),
        ...dryRunOutput,
      }),
    ),
  ),
} as const;
/**
 * Runs one entry-source write, then reports it the way every write tool does:
 * a summary, the result, the touched entry hashes, and bean-check's verdict.
 * The verdict is the ledger's projection, preview or commit, as REST and
 * GraphQL relay it. A preview commits nothing, so no post-write read can see
 * what it would break (w23-routine/161). A commit lands exactly the files its
 * projection checked, or runs again from its load (w31-routine/131), and only the
 * ledger knows which lines moved (w31-routine/126) and which budget a dropped `open`
 * orphans (w31-routine/170): a read after the commit saw neither, and reported a
 * forced commit that orphaned a budget as clean.
 */
function validated<
  T extends {
    files: string[];
    dryRun: boolean;
    message: string;
    validation: ReportedProjection;
    replayed?: true;
  },
>(
  write: () => Promise<T>,
  summarize: (written: T) => string,
  hashes: (written: T) => string[],
) {
  return write().then((written) => {
    // The service spells the echo dryRun; MCP publishes dry_run (w23-routine/m7/t003).
    const { files, dryRun: echoed, validation, replayed, ...result } = written;
    return {
      ok: true as const,
      result: {
        summary: summarizeWrite(
          replayed ? written.message : summarize(written),
          validation,
        ),
        ...result,
        dry_run: echoed,
        // The files the ledger rewrote; this was always empty (w23-routine/042).
        wrote: [...new Set(files)].map((path) => ({ path })),
        entryHashes: hashes(written),
        validation,
      },
    };
  });
}

/** Each tool's handler, parsing the schema that tool publishes. */
export const SOURCE_SLICE_EXECUTORS = {
  update: (context: McpRequestContext, input: unknown) => {
    const { ledger, ...args } =
      SOURCE_SLICE_OPERATION_SCHEMAS.update.parse(input);
    const ledgerId = resolveMcpLedger(context, ledger);
    const entryHash = resolveEntryHash(args);
    const dryRun =
      resolveFlagAlias(
        { primary: args.dry_run, legacy: args.dryRun },
        DRY_RUN_NAMES,
      ) === true;
    return validated(
      () =>
        context.services.ledgerJournal.updateSourceSlice({
          identity: context.identity,
          ledgerId,
          entryHash,
          sha256sum: args.sha256sum,
          newContent: args.newContent,
          allowInvalid: resolveFlagAlias(
            { primary: args.allow_invalid, legacy: args.allowInvalid },
            ALLOW_INVALID_NAMES,
          ),
          dryRun,
          requestId: args.requestId,
        }),
      // The service returns the new hash in `entryHash` too, so the old one
      // comes from the request (w23-routine/007). Text the engine does not
      // read as an entry has no hash, and only a file edit reaches its line
      // (w31-routine/636).
      (written) =>
        written.unchanged
          ? `${written.dryRun ? "Would change nothing" : "No change"}: entry ${entryHash} already holds this text`
          : written.newEntryHash === null
            ? written.dryRun
              ? `Would update entry ${entryHash}, but the new text is not read as an entry, so it would have no hash`
              : `Updated entry ${entryHash}, but the new text is not read as an entry, so it has no hash: fix it with updateLedgerFiles (old_string)`
            : written.dryRun
              ? `Would update entry ${entryHash} (new hash ${written.newEntryHash})`
              : `Updated entry ${entryHash} (new hash ${written.newEntryHash})`,
      (written) =>
        written.newEntryHash === null ? [] : [written.newEntryHash],
    );
  },
  delete: (context: McpRequestContext, input: unknown) => {
    const { ledger, ...args } =
      SOURCE_SLICE_OPERATION_SCHEMAS.delete.parse(input);
    const ledgerId = resolveMcpLedger(context, ledger);
    const entryHash = resolveEntryHash(args);
    const dryRun =
      resolveFlagAlias(
        { primary: args.dry_run, legacy: args.dryRun },
        DRY_RUN_NAMES,
      ) === true;
    return validated(
      () =>
        context.services.ledgerJournal.deleteSourceSlice({
          identity: context.identity,
          ledgerId,
          entryHash,
          sha256sum: args.sha256sum,
          allowInvalid: resolveFlagAlias(
            { primary: args.allow_invalid, legacy: args.allowInvalid },
            ALLOW_INVALID_NAMES,
          ),
          dryRun,
          requestId: args.requestId,
        }),
      (written) =>
        written.dryRun
          ? `Would delete entry ${written.entryHash}`
          : `Deleted entry ${written.entryHash}`,
      (written) => [written.entryHash],
    );
  },
  delete_many: (context: McpRequestContext, input: unknown) => {
    const {
      ledger,
      entries,
      allowInvalid,
      allow_invalid,
      dry_run,
      dryRun,
      requestId,
    } = SOURCE_SLICE_OPERATION_SCHEMAS.delete_many.parse(input);
    const ledgerId = resolveMcpLedger(context, ledger);
    const resolved = entries.map((entry) => ({
      entryHash: resolveEntryHash(entry),
      sha256sum: entry.sha256sum,
    }));
    const dryPreview =
      resolveFlagAlias({ primary: dry_run, legacy: dryRun }, DRY_RUN_NAMES) ===
      true;
    return validated(
      () =>
        context.services.ledgerJournal.deleteMultiSourceSlices({
          identity: context.identity,
          ledgerId,
          entries: resolved,
          allowInvalid: resolveFlagAlias(
            { primary: allow_invalid, legacy: allowInvalid },
            ALLOW_INVALID_NAMES,
          ),
          dryRun: dryPreview,
          requestId,
        }),
      (written) => {
        const noun = written.deletedCount === 1 ? "entry" : "entries";
        return written.dryRun
          ? `Would delete ${written.deletedCount} ${noun}`
          : `Deleted ${written.deletedCount} ${noun}`;
      },
      // A hash sent twice deletes one entry; it is reported once (w23-routine/042).
      () => [...new Set(resolved.map((entry) => entry.entryHash))],
    );
  },
  move: (context: McpRequestContext, input: unknown) => {
    const { ledger, ...args } =
      SOURCE_SLICE_OPERATION_SCHEMAS.move.parse(input);
    const ledgerId = resolveMcpLedger(context, ledger);
    const params = moveEntriesParams(args);
    return validated(
      () =>
        context.services.ledgerJournal.moveSourceSlices({
          identity: context.identity,
          ledgerId,
          ...params,
          toPath: normalizeAgentRepoPath(params.toPath),
          includeFrom:
            params.includeFrom !== undefined
              ? normalizeAgentRepoPath(params.includeFrom)
              : undefined,
        }),
      (written) => written.message,
      (written) => written.movedHashes,
    );
  },
};
