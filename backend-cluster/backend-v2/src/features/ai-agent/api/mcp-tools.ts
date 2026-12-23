import { entriesBodySchema } from "@/features/ledger/api/rest/v1/entries-handler";
import { parseLedgerId } from "@/shared/str";
import { resolveCommitMessage } from "@/features/ledger/utils/commit-message-alias";
import {
  ALLOW_INVALID_NAMES,
  DRY_RUN_NAMES,
  resolveFlagAlias,
  writeFlagsInput,
} from "@/features/ledger/utils/flag-alias";
import { resolveObjectKey } from "@/features/ledger/utils/object-key-alias";
import { assertValidReceiptInsertInput } from "@/features/ledger/utils/receipt-insert-validation";
import { assertTempAssetKey } from "@/features/s3/temp-asset-key";
import { TEMP_ASSET_SIZE_DESCRIPTION } from "@/features/s3/temp-asset-size-description";
import { BQL_SIZE_DESCRIPTION } from "@/features/ledger/utils/bql-size-description";
import { BQL_TODAY_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";
import {
  SOURCE_SLICE_OPERATION_OUTPUTS,
  SOURCE_SLICE_OPERATION_SCHEMAS,
  SOURCE_SLICE_EXECUTORS,
  dryRunInput,
  withoutDryRun,
} from "./mcp-source-slices";
import {
  renameFileInput,
  renameFileResult,
} from "@/features/ledger/api/rest/v1/rename-handler";
import {
  renameAccountInput,
  renameAccountResult,
} from "@/features/ledger/api/rest/v1/rename-account-handler";
import { RENAME_ACCOUNT_DESCRIPTION } from "@/features/ledger/utils/account-rename";
import { MOVE_ENTRIES_DESCRIPTION } from "@/features/ledger/utils/move-entries";
import {
  revertCommitInput,
  revertCommitResult,
} from "@/features/ledger/api/rest/v1/revert-handler";
import {
  parseReceiptInputSchema,
  parseReceiptOutputSchema,
  executeParseReceipt,
} from "../tools/parse-receipt-tool";
import { receiptInsertInput } from "@/features/ledger/api/rest/v1/receipt-insert-handler";
import {
  fileParseInput,
  fileParseResult,
} from "@/features/llm/api/file-parse-route";
import {
  tempAssetUploadInput,
  tempAssetUploadResult,
} from "@/features/s3/api/temp-asset-routes";
import {
  ledgerStarInput,
  ledgerStarOutput,
  executeLedgerStar,
} from "./mcp-ledger-star";
import {
  executeRefreshManagedPrices,
  refreshManagedPricesInput,
  refreshManagedPricesOutput,
} from "./mcp-managed-prices";
import {
  PULL_REQUEST_OPERATION_SCHEMAS,
  pullRequestToolOutput,
  PULL_REQUEST_EXECUTORS,
} from "./mcp-pull-requests";
import {
  LIFECYCLE_OPERATION_SCHEMAS,
  lifecycleToolOutput,
  updateLedgerToolOutput,
  deleteLedgerToolOutput,
  previewToolOutput,
  LIFECYCLE_EXECUTORS,
} from "./mcp-lifecycle";
import {
  COLLABORATOR_OPERATION_SCHEMAS,
  collaboratorToolOutput,
  COLLABORATOR_EXECUTORS,
} from "./mcp-collaborators";
import {
  listBankConnectionsDescription,
  listBankConnectionsInput,
  listBankConnectionsOutput,
  executeListBankConnections,
  listStagedBankTransactionsDescription,
  listStagedBankTransactionsInput,
  listStagedBankTransactionsOutput,
  executeListStagedBankTransactions,
  listLedgerEntriesDescription,
  listLedgerEntriesInput,
  listLedgerEntriesOutput,
  executeListLedgerEntries,
} from "./mcp-list-tools";
import { z, type ZodObject, type ZodTypeAny } from "zod";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import {
  type McpRequestContext,
  resolveMcpLedger,
  ledgerSelection,
  mcpRequestId,
} from "./mcp-context";
import {
  bqlQueryInputSchema,
  bqlQueryOutputSchema,
  executeBqlQuery,
  executeStructuredBqlQuery,
  structuredBqlOutputSchema,
  description as bqlDescription,
} from "../tools/bql-query-tool";
import {
  listLedgerFilesPageInputSchema,
  listLedgerFilesOutputSchema,
  executeListLedgerFilesPage,
  listLedgerFilesPageDescription,
} from "../tools/list-ledger-files-tool";
import {
  readLedgerFilesInputSchema,
  readLedgerFilesOutputSchema,
  executeReadLedgerFiles,
  description as readDescription,
} from "../tools/read-ledger-files-tool";
import { LEDGER_FILE_OPERATIONS } from "../tools/edit-ledger-files-tool";
import {
  appendLedgerTextDescription,
  appendLedgerTextInputSchema,
  appendLedgerTextOutputSchema,
  executeAppendLedgerText,
} from "../tools/append-ledger-text-tool";
import type { ToolContext } from "../tools/types";
import {
  mcpOutputSchema,
  pageInfoSchema,
  toolOutputSchema,
  withWriteOutcome,
} from "../tools/types";
import { summarizeWrite } from "@/features/ledger/utils/write-validation";
import { toReportedProjection } from "@/features/ledger/utils/bean-check-errors";
import { BANK_OPERATIONS } from "../tools/bank-import-tool";
import { CUT_AT_CEILING } from "../utils/result-ceiling";
import { normalizeAgentRepoPath } from "../tools/agent-repo-path";
import { LEDGER_ENTRY_POINT } from "@/features/ledger/utils/ledger-entry-point";
import {
  checkLedgerDescription,
  checkLedgerInputSchema,
  checkLedgerOutputSchema,
  executeCheckLedger,
  executeGetEntryContext,
  executeGetLedgerContext,
  executeListLedgers,
  getEntryContextDescription,
  getEntryContextInputSchema,
  getEntryContextOutputSchema,
  getLedgerContextDescription,
  getLedgerContextInputSchema,
  getLedgerContextOutputSchema,
  listLedgersDescription,
  listLedgersInputSchema,
  listLedgersOutputSchema,
} from "../tools/ledger-context-tools";
import { COMMIT_SHA_DESCRIPTION } from "@/features/ledger/utils/commit-revert";

/**
 * One MCP tool, described rather than registered.
 *
 * The feature says what its tools are; the composition root turns that into the
 * one MCP registry and wraps each handler with the scope gate (ADR 0006 D1: a
 * feature contributes fragments and never stands up a server of its own). Kept
 * as data for the same reason the REST fragments are: the guard tests need to
 * enumerate the tools without constructing an `McpServer`, a `ToolContext`, or
 * anything that would drag the service layer into a unit test.
 */
export interface McpToolDescriptor {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: ZodTypeAny;
  /**
   * What the tool's `structuredContent` looks like, published in `tools/list`
   * so a client can validate what it receives instead of trusting it (ADR 0007
   * D8). Derived from the tool's own `toolOutputSchema` union by
   * `mcpOutputSchema`, which is the only shape MCP can actually publish — see
   * its comment for why the union itself cannot be registered.
   */
  readonly outputSchema: ZodTypeAny;
  /**
   * Selection hints published in `tools/list` (w2/m27), so clients can decide
   * what to auto-approve. Worst-case rule: the hints describe the most
   * destructive, least idempotent operation the tool can perform. Each tool
   * performs one operation (ADR 019, 2026-10-18), so the hints describe
   * exactly what it does. The guard test refuses a tool without hints
   * and a `readOnlyHint: true` tool whose op-class is not `read`.
   */
  readonly annotations: ToolAnnotations;
  readonly execute: (
    toolCtx: McpRequestContext,
    input: never,
  ) => Promise<unknown>;
}

function withLedger(
  execute: (context: ToolContext, input: never) => Promise<unknown>,
): McpToolDescriptor["execute"] {
  return (context, input) => {
    const { ledger, ...argumentsWithoutTarget } = input as { ledger?: string };
    const ledgerId = resolveMcpLedger(context, ledger);
    return execute({ ...context, ledgerId }, argumentsWithoutTarget as never);
  };
}

/**
 * One entry of a feature's per-operation table as its own tool (ADR 019,
 * 2026-10-18; w1/m38): the entry supplies the schema, description, output, and
 * handler; the tool adds its name, title, hints, and the ledger target.
 */
function operationTool(
  name: string,
  title: string,
  operation: {
    readonly schema: ZodObject;
    readonly description: string;
    readonly outputSchema: ReturnType<typeof toolOutputSchema>;
    readonly execute: (
      context: ToolContext,
      input: unknown,
    ) => Promise<unknown>;
  },
  annotations: ToolAnnotations,
): McpToolDescriptor {
  return {
    name,
    title,
    annotations,
    description: operation.description,
    inputSchema: operation.schema.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(operation.outputSchema),
    execute: withLedger(operation.execute),
  };
}

/**
 * Shared `tools/list` annotation presets (w2/m27). The op-class decides
 * authority; these hints only describe it. `READ_ONLY` marks exactly the
 * tools that change nothing: `read` verbs and admin-authority lookups such as
 * bank connections. Both directories require the hint to match the behavior
 * (ADR 019, 2026-10-09 amendment), and the guard test enforces it. The
 * quota-consuming AI parsers are write class and never read-only.
 */
// Ledger-targeted presets cover public ledgers too. Private-only account,
// bank-staging and temporary-upload tools explicitly retain a closed world.
const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};
/** A write that only adds state and never deletes it. */
const APPEND: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};
/** A write that converges: repeating it leaves the same state. */
const IDEMPOTENT_WRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
/** Deletes, overwrites, or revokes access. */
const DESTRUCTIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};
/** A write that reaches an external service (AI quota, bank link). */
const EXTERNAL_WRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};
/** Replaces state with what the call names: repeating it changes nothing. */
const IDEMPOTENT_DESTRUCTIVE: ToolAnnotations = {
  ...DESTRUCTIVE,
  idempotentHint: true,
};
/** A converging write that reaches an external service (a feed, a bank). */
const EXTERNAL_IDEMPOTENT_WRITE: ToolAnnotations = {
  ...IDEMPOTENT_WRITE,
  openWorldHint: true,
};
/** A destructive write that reaches an external service; hints grant no authority. */
const EXTERNAL_DESTRUCTIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

// One schema object per ledger-targeted tool, shared by `inputSchema` and the
// handler's parse so the advertised and executed contracts cannot drift.
// MCP keeps its file-tool snake-case spelling for the preview flag while
// REST spells it dryRun (same split the append path ships; w23-routine/m7/t002),
// with a dryRun twin on each side (w23-routine/m9/t002).
/**
 * The REST result publishes a write's verdict flat; MCP nests it under
 * `validation`, so a tool's output shape drops the flat fields (w23-routine/233).
 */
function withoutFlatVerdict<
  T extends {
    errorsBefore: unknown;
    errorsAfter: unknown;
    newErrors: unknown;
    valid: unknown;
    checked: unknown;
    checkError: unknown;
  },
>(shape: T) {
  const {
    errorsBefore: _before,
    errorsAfter: _after,
    newErrors: _new,
    valid: _valid,
    checked: _checked,
    checkError: _checkError,
    ...rest
  } = shape;
  return rest;
}

/**
 * What a revert's summary adds when bank mappings it should have moved still
 * name the old accounts (w31-routine/150): which, and where each belongs.
 */
function mappingsLeftBehind(
  mappings: readonly { from: string; to: string; updated: boolean }[],
): string {
  const left = mappings.filter((mapping) => !mapping.updated);
  if (left.length === 0) return "";
  const moves = [...new Set(left.map(({ from, to }) => `${from} to ${to}`))];
  return `; ${left.length} bank mapping${left.length === 1 ? " was" : "s were"} not moved: map ${moves.join(", ")} with mapBankAccount`;
}

const addLedgerEntriesInput = entriesBodySchema
  .omit({ dryRun: true, requestId: true })
  .extend({ ledger: ledgerSelection, ...dryRunInput, requestId: mcpRequestId })
  .strict();
const renameLedgerFileInput = renameFileInput
  .omit({ dryRun: true })
  .extend({ ledger: ledgerSelection, ...dryRunInput })
  .strict();
const renameAccountToolInput = renameAccountInput
  .omit({ dryRun: true, dry_run: true })
  .extend({ ledger: ledgerSelection, ...dryRunInput })
  .strict();
const revertCommitToolInput = revertCommitInput
  .omit({ dryRun: true })
  .extend({ ledger: ledgerSelection, ...dryRunInput })
  .strict();
const insertReceiptTransactionInput = receiptInsertInput
  .extend({ ledger: ledgerSelection, requestId: mcpRequestId })
  .strict();

/** The MCP fragment: every tool this feature contributes to the registry. */
export const MCP_TOOLS: readonly McpToolDescriptor[] = [
  {
    name: "runBqlQuery",
    title: "Run Beancount Query (BQL)",
    annotations: READ_ONLY,
    description:
      bqlDescription +
      " Returns rendered text; runBqlQueryStructured returns typed rows.",
    inputSchema: bqlQueryInputSchema.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(bqlQueryOutputSchema),
    // A cut result points to the typed-rows tool below.
    execute: withLedger((context, input: { query: string }) =>
      executeBqlQuery(context, input, {
        structuredTool: "runBqlQueryStructured",
      }),
    ),
  },
  {
    name: "runBqlQueryStructured",
    title: "Run BQL with Typed Results",
    annotations: READ_ONLY,
    description:
      "Execute BQL and return the typed table (column names, types, and rows) or structured text result. At most 1000 rows or 100 KB; truncated flags a cut. Uses the same query contract as REST JSON and GraphQL queryShell. " +
      BQL_SIZE_DESCRIPTION +
      " " +
      BQL_TODAY_DESCRIPTION,
    inputSchema: bqlQueryInputSchema.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(structuredBqlOutputSchema),
    execute: withLedger(executeStructuredBqlQuery),
  },
  {
    name: "listLedgers",
    title: "List Accessible Ledgers",
    description: listLedgersDescription,
    inputSchema: listLedgersInputSchema,
    outputSchema: mcpOutputSchema(listLedgersOutputSchema).extend({
      page: pageInfoSchema.optional(),
    }),
    annotations: { ...READ_ONLY, openWorldHint: false },
    execute: async (context, input) =>
      executeListLedgers(context, listLedgersInputSchema.parse(input)),
  },
  {
    name: "checkLedger",
    title: "Check Ledger Validity",
    description: checkLedgerDescription,
    inputSchema: checkLedgerInputSchema.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(checkLedgerOutputSchema).extend({
      page: pageInfoSchema.optional(),
    }),
    annotations: READ_ONLY,
    execute: withLedger(executeCheckLedger),
  },
  {
    name: "getLedgerContext",
    title: "Read Ledger Vocabulary",
    description: getLedgerContextDescription,
    inputSchema: getLedgerContextInputSchema.extend({
      ledger: ledgerSelection,
    }),
    outputSchema: mcpOutputSchema(getLedgerContextOutputSchema),
    annotations: READ_ONLY,
    execute: withLedger(executeGetLedgerContext),
  },
  {
    name: "getEntryContext",
    title: "Read Entry Source Context",
    description: getEntryContextDescription,
    inputSchema: getEntryContextInputSchema.extend({
      ledger: ledgerSelection,
    }),
    outputSchema: mcpOutputSchema(getEntryContextOutputSchema),
    annotations: READ_ONLY,
    execute: withLedger(executeGetEntryContext),
  },
  {
    name: "listLedgerEntries",
    title: "List Journal Entries",
    description: listLedgerEntriesDescription,
    inputSchema: listLedgerEntriesInput.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(listLedgerEntriesOutput).extend({
      page: pageInfoSchema.optional(),
    }),
    annotations: READ_ONLY,
    execute: withLedger(executeListLedgerEntries),
  },
  {
    name: "listLedgerFiles",
    title: "List Ledger Files & Directories",
    annotations: READ_ONLY,
    description:
      listLedgerFilesPageDescription +
      " Each row's sha is the one updateLedgerFiles and deleteLedgerFiles accept.",
    inputSchema: listLedgerFilesPageInputSchema.extend({
      ledger: ledgerSelection,
    }),
    outputSchema: mcpOutputSchema(listLedgerFilesOutputSchema).extend({
      page: pageInfoSchema.optional(),
    }),
    execute: withLedger(executeListLedgerFilesPage),
  },
  {
    name: "readLedgerFiles",
    title: "Read Ledger File Contents",
    annotations: READ_ONLY,
    description: readDescription,
    inputSchema: readLedgerFilesInputSchema.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(readLedgerFilesOutputSchema),
    execute: withLedger(executeReadLedgerFiles),
  },
  {
    name: "addLedgerEntries",
    title: "Add Structured Ledger Entries",
    annotations: APPEND,
    description:
      "Append {type,entry} objects. For other directives, custom and query are added with appendLedgerText, and option and plugin by editing the main file with updateLedgerFiles. One posting per transaction may omit its amount. Unless allowInvalid, imbalance returns UNBALANCED and new ledger errors or unopened budget accounts return VALIDATION_FAILED. Specify a ledger unless pinned. The server composes the commit message. dry_run previews without committing.",
    inputSchema: addLedgerEntriesInput,
    outputSchema: mcpOutputSchema(
      toolOutputSchema(
        withWriteOutcome({
          success: z.boolean(),
          message: z.string().optional(),
          dry_run: z.boolean(),
          files: z.array(z.string()).optional(),
          preview: z
            .array(z.object({ path: z.string(), text: z.string() }))
            .describe(`Per-file entry text on dry runs, ${CUT_AT_CEILING}`),
          commit: z.string().optional().describe(COMMIT_SHA_DESCRIPTION),
        }),
      ),
    ),
    execute: async (context, input) => {
      const {
        ledger,
        entries,
        allowInvalid,
        allow_invalid,
        dry_run,
        dryRun: dryRunFlag,
        requestId,
      } = addLedgerEntriesInput.parse(input);
      const ledgerId = resolveMcpLedger(context, ledger);
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      // No hand-built refusal here: an `UnbalancedTransactionError` carries
      // its own UNBALANCED category and hint, and the MCP boundary turns any
      // throw into exactly that envelope (w2/m28:t003). Catching it to
      // rebuild the same object by hand was the last tool speaking its own
      // error dialect.
      const dryPreview =
        resolveFlagAlias(
          { primary: dry_run, legacy: dryRunFlag },
          DRY_RUN_NAMES,
        ) === true;
      // The verdict is the ledger's projection (w23-routine/161), preview or
      // commit, matching REST, GraphQL, appendLedgerText, and the source-slice
      // tools: it rides inside the Redis requestId record, so an idempotent
      // replay (including allow_invalid: true) returns Attempt 1's verdict
      // verbatim instead of re-diffing getErrors around a no-op (w31-routine/500).
      const committed = await context.ledgerEntryService.addBulkEntries(
        context.identity,
        ledgerOwner,
        ledgerName,
        entries,
        "web",
        resolveFlagAlias(
          { primary: allow_invalid, legacy: allowInvalid },
          ALLOW_INVALID_NAMES,
        ),
        dryPreview,
        requestId,
      );
      // The service spells the echo dryRun; MCP publishes dry_run (w23-routine/m7/t002).
      const {
        includedFiles = [],
        dryRun,
        validation,
        replayed,
        ...written
      } = committed;
      const files = written.files ?? [];
      const noun = entries.length === 1 ? "entry" : "entries";
      // The entry point gained an include for a routed file (w23-routine/062).
      const included =
        includedFiles.length > 0
          ? `; ${LEDGER_ENTRY_POINT} ${dryRun ? "would include" : "now includes"} ${includedFiles.join(", ")}`
          : "";
      // A preview lands in nothing: `files` is already empty on a dry run, and
      // the entry point gains its include only when the call commits (w31-routine/104).
      const touched = dryRun
        ? []
        : [...new Set([...files, ...(included ? [LEDGER_ENTRY_POINT] : [])])];
      const verb = dryRun ? "Would add" : "Added";
      // A preview whose requestId already committed this batch says the
      // commit replays it, not that it would add the entries again (w31-routine/136).
      const headline =
        replayed && written.message
          ? written.message
          : `${verb} ${entries.length} ${noun}${files.length > 0 ? ` to ${files.join(", ")}` : ""}${included}`;
      return {
        ok: true,
        result: {
          summary: summarizeWrite(headline, validation),
          ...written,
          dry_run: dryRun,
          preview: written.preview ?? [],
          wrote: touched.map((path) => ({ path })),
          entryHashes: written.entryHashes ?? [],
          validation,
        },
      };
    },
  },
  {
    name: "appendLedgerText",
    title: "Append Beancount Directive Text",
    annotations: APPEND,
    description: appendLedgerTextDescription,
    inputSchema: appendLedgerTextInputSchema,
    outputSchema: mcpOutputSchema(appendLedgerTextOutputSchema),
    execute: executeAppendLedgerText,
  },
  {
    name: "insertReceiptTransaction",
    title: "Insert Receipt Transaction",
    annotations: DESTRUCTIVE,
    description:
      "Promote the caller-owned temporary receipt named by receiptObjectKey (the objectKey generateTempAssetUploadUrl returned), append the confirmed transaction, then delete the temporary upload. input carries date, payee, description, postings [{account,amountNumber,amountCurrency}], and documentAccount. ledger is required unless pinned. Applies immediately.",
    inputSchema: insertReceiptTransactionInput,
    // Shaped inline, not from `receiptInsertResult`: that schema grew an
    // `entryHashes` of its own (w23-routine/083), which would collide with the
    // outcome's key.
    outputSchema: mcpOutputSchema(
      toolOutputSchema(
        withWriteOutcome({
          success: z.boolean(),
          commit: z.string().optional().describe(COMMIT_SHA_DESCRIPTION),
        }),
      ),
    ),
    execute: async (context, input) => {
      const { ledger, ...args } = insertReceiptTransactionInput.parse(input);
      const ledgerId = resolveMcpLedger(context, ledger);
      const receiptObjectKey = resolveObjectKey(args);
      assertTempAssetKey(receiptObjectKey, "receiptObjectKey");
      assertValidReceiptInsertInput(args.input);
      const written =
        await context.ledgerReceiptWorkflow.insertReceiptTransaction({
          identity: context.identity,
          ledgerId,
          receiptObjectKey,
          input: args.input,
          requestId: args.requestId,
        });
      // The files, hashes, and projection the commit reports, so an agent need
      // not query to find the entry it just added (w23-routine/083) — the bulk
      // route reports files, not lines, as for bank imports (w5/942) — and a
      // requestId replay returns Attempt 1's verdict without re-reading
      // getErrors (w31-routine/500). Records cached before this field existed
      // had no allowInvalid and therefore committed clean.
      const {
        files,
        entryHashes,
        validation = toReportedProjection({}),
        ...rest
      } = written;
      return {
        ok: true,
        result: {
          summary: summarizeWrite(
            `Inserted receipt transaction for ${args.input.payee} on ${args.input.date}`,
            validation,
          ),
          ...rest,
          wrote: (files ?? []).map((path) => ({ path })),
          entryHashes: entryHashes ?? [],
          validation,
        },
      };
    },
  },
  {
    name: "parseReceipt",
    title: "Parse Receipt and Recommend Accounts",
    annotations: EXTERNAL_WRITE,
    description:
      "Parse the caller-owned temporary image/PDF named by objectKey (from generateTempAssetUploadUrl) and recommend accounts. Pinned credentials may omit ledger; others must select it. Consumes extraction and recommendation tokens, without inserting entries.",
    inputSchema: parseReceiptInputSchema.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(parseReceiptOutputSchema),
    execute: withLedger(executeParseReceipt),
  },
  {
    name: "parseFile",
    title: "Parse Uploaded File",
    annotations: EXTERNAL_WRITE,
    description:
      "Parse a caller-owned temporary upload into transaction rows. s3ObjectKey is the objectKey generateTempAssetUploadUrl returned; fileFormat names the format (csv, ofx, qif, pdf, jpg, etc.); export a spreadsheet as CSV first. Consumes AI quota. Does not write ledger entries.",
    inputSchema: fileParseInput,
    outputSchema: mcpOutputSchema(toolOutputSchema(fileParseResult)),
    execute: async (context, input) => {
      const args = fileParseInput.parse(input);
      return {
        ok: true,
        result: await context.llmService.parseFile(
          context.identity,
          resolveObjectKey(args),
          args.fileFormat,
          context.platform,
        ),
      };
    },
  },
  {
    name: "generateTempAssetUploadUrl",
    title: "Create Temporary Asset Upload URL",
    annotations: { ...APPEND, openWorldHint: false },
    description: `Create a presigned PUT URL bound to the current user. Optional filename and mimeType preserve the upload metadata; a given mimeType is signed, so PUT with the uploadHeaders returned (Content-Type: <mimeType>). Upload the bytes to uploadUrl before using objectKey in an ingestion workflow. ${TEMP_ASSET_SIZE_DESCRIPTION}`,
    inputSchema: tempAssetUploadInput,
    outputSchema: mcpOutputSchema(toolOutputSchema(tempAssetUploadResult)),
    execute: async (context, input) => {
      const values = tempAssetUploadInput.parse(input);
      return {
        ok: true,
        result: await context.assetStorage.generateUploadUrl(context.identity, {
          filename: values.filename ?? undefined,
          mimeType: values.mimeType ?? undefined,
        }),
      };
    },
  },
  operationTool(
    "createLedgerFiles",
    "Create Ledger Files",
    LEDGER_FILE_OPERATIONS.create,
    APPEND,
  ),
  // Not idempotent: an exact-text edit whose new_string still contains its
  // old_string (adding a tag to a line) matches again and applies twice. Only
  // a whole-file `content` write converges (w31-routine/436).
  operationTool(
    "updateLedgerFiles",
    "Update Ledger Files",
    LEDGER_FILE_OPERATIONS.update,
    DESTRUCTIVE,
  ),
  operationTool(
    "deleteLedgerFiles",
    "Delete Ledger Files",
    LEDGER_FILE_OPERATIONS.delete,
    IDEMPOTENT_DESTRUCTIVE,
  ),
  {
    name: "updateEntrySource",
    title: "Update Entry Source",
    annotations: DESTRUCTIVE,
    description:
      "Replace one entry's source text with newContent, addressed by the entry_hash listLedgerEntries returns (as entryHash or entry_hash) and sha256sum from getEntryContext (or listLedgerEntries with include_source). The commit message is composed; there is no message argument. Returns the entry's new hash as newEntryHash (null if newContent is not read as an entry: fix it with updateLedgerFiles); the request's goes stale. A replacement that would take a free ledger past its directive limit, or grow a ledger past its owner's size limit, is RESOURCE_LIMIT_REACHED. A write that would add a bean-check error the ledger did not have is refused with VALIDATION_FAILED naming each new error — lone imbalance refuses as UNBALANCED with the residual; pass allowInvalid: true to commit it anyway. dry_run previews without committing.",
    inputSchema: SOURCE_SLICE_OPERATION_SCHEMAS.update,
    outputSchema: SOURCE_SLICE_OPERATION_OUTPUTS.update,
    execute: SOURCE_SLICE_EXECUTORS.update,
  },
  {
    name: "deleteEntrySource",
    title: "Delete Entry Source",
    annotations: DESTRUCTIVE,
    description:
      "Delete one entry's source text, addressed by the entry_hash listLedgerEntries returns (as entryHash or entry_hash) and sha256sum from getEntryContext (or listLedgerEntries with include_source). The commit message is composed from the operation; there is no message argument. A write that would add a bean-check error the ledger did not have — deleting an entry a balance assertion depends on — is refused with VALIDATION_FAILED naming each new error; pass allowInvalid: true to commit it anyway. dry_run previews without committing.",
    inputSchema: SOURCE_SLICE_OPERATION_SCHEMAS.delete,
    outputSchema: SOURCE_SLICE_OPERATION_OUTPUTS.delete,
    execute: SOURCE_SLICE_EXECUTORS.delete,
  },
  {
    name: "deleteEntrySources",
    title: "Delete Several Entry Sources",
    annotations: DESTRUCTIVE,
    description:
      "Delete several entries' source text in one commit; entries is a list of {entryHash or entry_hash, sha256sum} — the entry_hash listLedgerEntries returns under either spelling; with include_source it also returns each sha256sum. The commit message is composed from the operation; there is no message argument. Returns the deleted count. A write that would add a bean-check error the ledger did not have — deleting an entry a balance assertion depends on — is refused with VALIDATION_FAILED naming each new error; pass allowInvalid: true to commit it anyway. dry_run previews without committing.",
    inputSchema: SOURCE_SLICE_OPERATION_SCHEMAS.delete_many,
    outputSchema: SOURCE_SLICE_OPERATION_OUTPUTS.delete_many,
    execute: SOURCE_SLICE_EXECUTORS.delete_many,
  },
  {
    name: "moveEntrySources",
    title: "Move Entry Sources",
    annotations: DESTRUCTIVE,
    description: `${MOVE_ENTRIES_DESCRIPTION} dry_run previews without committing. revertCommit undoes the commit.`,
    inputSchema: SOURCE_SLICE_OPERATION_SCHEMAS.move,
    outputSchema: SOURCE_SLICE_OPERATION_OUTPUTS.move,
    execute: SOURCE_SLICE_EXECUTORS.move,
  },
  {
    name: "renameAccount",
    title: "Rename Account",
    annotations: DESTRUCTIVE,
    description: `${RENAME_ACCOUNT_DESCRIPTION} Pinned credentials can omit ledger. dry_run previews without committing: the changed lines, moved documents and bank mappings. revertCommit undoes the commit.`,
    inputSchema: renameAccountToolInput,
    outputSchema: mcpOutputSchema(
      toolOutputSchema(
        withWriteOutcome({
          ...withoutFlatVerdict(withoutDryRun(renameAccountResult.shape)),
          // MCP cuts the lines to its result ceiling (w31-routine/633).
          files: renameAccountResult.shape.files.describe(
            `Each loaded file the rename changes, with every line it rewrites, ${CUT_AT_CEILING}.`,
          ),
          dry_run: z.boolean(),
        }),
      ),
    ),
    execute: async (context, input) => {
      const { ledger, ...args } = renameAccountToolInput.parse(input);
      const ledgerId = resolveMcpLedger(context, ledger);
      const { validation, dryRun, ...result } =
        await context.ledgerWorkflow.renameAccount({
          identity: context.identity,
          ledgerId,
          input: { from: args.from, to: args.to, ...writeFlagsInput(args) },
        });
      return {
        ok: true,
        result: {
          summary: summarizeWrite(result.message, validation),
          ...result,
          // The workflow spells the echo dryRun; MCP publishes dry_run (w23-routine/m7/t004).
          dry_run: dryRun,
          // Every path the commit changed: each rewritten file, then both
          // ends of each document move, as renameLedgerFile lists its own.
          wrote: dryRun
            ? []
            : [
                ...result.files.map(({ path }) => path),
                ...result.documents.flatMap((move) => [move.to, move.from]),
              ].map((path) => ({ path })),
          entryHashes: [],
          validation,
        },
      };
    },
  },
  {
    name: "renameLedgerFile",
    title: "Rename Ledger File",
    annotations: IDEMPOTENT_DESTRUCTIVE,
    description:
      "Move oldPath to newPath preserving content in one atomic commit. Refuses when oldPath is still `include`d unless updateIncludes rewrites those lines in the same commit. Pinned credentials can omit ledger. dry_run previews without committing.",
    inputSchema: renameLedgerFileInput,
    outputSchema: mcpOutputSchema(
      toolOutputSchema(
        withWriteOutcome({
          ...withoutFlatVerdict(withoutDryRun(renameFileResult.shape)),
          dry_run: z.boolean(),
        }),
      ),
    ),
    execute: async (context, input) => {
      const { ledger, ...args } = renameLedgerFileInput.parse(input);
      const ledgerId = resolveMcpLedger(context, ledger);
      // Models spell shell-style `./old.bean`; every other file tool
      // normalizes that here, before the strict validator.
      const oldPath = normalizeAgentRepoPath(args.oldPath);
      const newPath = normalizeAgentRepoPath(args.newPath);
      const previewing = resolveFlagAlias(
        { primary: args.dry_run, legacy: args.dryRun },
        DRY_RUN_NAMES,
      );
      // The workflow says what the commit will say, preview or commit, and the
      // moved file's errors are not new for having a new path (w1/236).
      const { validation, ...written } =
        await context.ledgerWorkflow.renameLedgerFile({
          identity: context.identity,
          ledgerId,
          input: {
            oldPath,
            newPath,
            message: resolveCommitMessage(args, { required: false }),
            updateIncludes: args.updateIncludes ?? undefined,
            dryRun: previewing,
          },
        });
      // The workflow spells the echo dryRun; MCP publishes dry_run (w23-routine/m7/t004).
      const { dryRun, ...result } = written;
      const moved =
        written.updatedIncludes.length > 0
          ? ` (${dryRun ? "would update includes" : "updated includes"}: ${written.updatedIncludes.join(", ")})`
          : "";
      return {
        ok: true,
        result: {
          summary: summarizeWrite(
            `${dryRun ? "Would rename" : "Renamed"} ${written.oldPath} → ${written.newPath}${moved}`,
            validation,
          ),
          ...result,
          dry_run: dryRun,
          // Every path the commit changed: the move's two ends and each file
          // whose include it rewrote, as deleteLedgerFiles lists the files it
          // removed beside main.bean (w1/186).
          wrote: dryRun
            ? []
            : [
                ...new Set([
                  written.newPath,
                  written.oldPath,
                  ...written.updatedIncludes,
                ]),
              ].map((path) => ({ path })),
          entryHashes: [],
          validation,
        },
      };
    },
  },
  {
    name: "revertCommit",
    title: "Revert Commit",
    annotations: DESTRUCTIVE,
    description:
      "Undo one commit as a new commit. sha is the commit any write result returned (createLedgerFiles, appendLedgerText, addLedgerEntries, …), or main for the latest. Each file it touched goes back to its parent's contents in one atomic commit; CONFLICT if a later commit changed any of them. Pinned credentials can omit ledger. dry_run previews without committing.",
    inputSchema: revertCommitToolInput,
    outputSchema: mcpOutputSchema(
      toolOutputSchema(
        withWriteOutcome({
          ...withoutFlatVerdict(withoutDryRun(revertCommitResult.shape)),
          dry_run: z.boolean(),
        }),
      ),
    ),
    execute: async (context, input) => {
      const { ledger, ...args } = revertCommitToolInput.parse(input);
      const ledgerId = resolveMcpLedger(context, ledger);
      const previewing = resolveFlagAlias(
        { primary: args.dry_run, legacy: args.dryRun },
        DRY_RUN_NAMES,
      );
      const { validation, ...written } =
        await context.ledgerWorkflow.revertLedgerCommit({
          identity: context.identity,
          ledgerId,
          input: {
            sha: args.sha,
            message: resolveCommitMessage(args, { required: false }),
            dryRun: previewing,
          },
        });
      const { dryRun, ...result } = written;
      return {
        ok: true,
        result: {
          summary: summarizeWrite(
            `${dryRun ? "Would revert" : "Reverted"} ${written.sha.slice(0, 12)} "${written.subject}" (${written.files.map((file) => `${file.change} ${file.path}`).join(", ")})${dryRun ? "" : mappingsLeftBehind(written.bankMappings)}`,
            validation,
          ),
          ...result,
          dry_run: dryRun,
          wrote: dryRun ? [] : written.files.map(({ path }) => ({ path })),
          entryHashes: [],
          validation,
        },
      };
    },
  },
  {
    name: "setLedgerStar",
    title: "Star or Unstar a Ledger",
    annotations: { ...IDEMPOTENT_DESTRUCTIVE, openWorldHint: false },
    description:
      "Set starred:true to star a ledger or false to unstar it for the authenticated user. ledger selects owner/name and defaults to the credential pin. No dry_run: this personal preference applies immediately; false removes an existing star relationship.",
    inputSchema: ledgerStarInput,
    outputSchema: ledgerStarOutput,
    execute: executeLedgerStar,
  },
  {
    name: "refreshManagedPrices",
    title: "Refresh Managed Price Feeds",
    // Re-fetches public market data: idempotent in effect, and open-world
    // because it reaches the feed's origin.
    annotations: EXTERNAL_IDEMPOTENT_WRITE,
    description:
      "Re-fetch the ledger's managed price feeds, except any checked in the last 30 seconds, and return each source's status (the ledgerManagedPrices records). Never edits the ledger. ledger is required unless pinned.",
    inputSchema: refreshManagedPricesInput,
    outputSchema: refreshManagedPricesOutput,
    execute: executeRefreshManagedPrices,
  },
  // One tool per bank operation (ADR 019, 2026-10-18; w1/m38), each
  // publishing only its own fields.
  operationTool(
    "syncBankTransactions",
    "Sync Bank Transactions",
    BANK_OPERATIONS.sync,
    EXTERNAL_DESTRUCTIVE,
  ),
  operationTool(
    "importStagedBankTransactions",
    "Import Staged Bank Transactions",
    BANK_OPERATIONS.submit,
    APPEND,
  ),
  operationTool(
    "discardStagedBankTransactions",
    "Discard Staged Bank Transactions",
    BANK_OPERATIONS.discard,
    { ...DESTRUCTIVE, openWorldHint: false },
  ),
  operationTool(
    "reconcileBankAccounts",
    "Reconcile Linked Bank Accounts",
    BANK_OPERATIONS.reconcile,
    EXTERNAL_DESTRUCTIVE,
  ),
  operationTool(
    "mapBankAccount",
    "Map Bank Account To Ledger Account",
    BANK_OPERATIONS.map_account,
    { ...IDEMPOTENT_DESTRUCTIVE, openWorldHint: false },
  ),
  operationTool(
    "setBankAccountCurrency",
    "Set Bank Account Currency",
    BANK_OPERATIONS.set_currency,
    { ...IDEMPOTENT_DESTRUCTIVE, openWorldHint: false },
  ),
  operationTool(
    "refreshBankConnection",
    "Refresh Bank Connection Status",
    BANK_OPERATIONS.refresh,
    EXTERNAL_IDEMPOTENT_WRITE,
  ),
  operationTool(
    "unlinkBankConnection",
    "Unlink Bank Connection",
    BANK_OPERATIONS.unlink,
    EXTERNAL_DESTRUCTIVE,
  ),
  // The ids the bank tools above need, for hosts that only call tools (ADR 019
  // D7). The `banks` and `bank-accounts` resources carry the same data.
  {
    name: "listBankConnections",
    title: "List Linked Banks And Their Accounts",
    annotations: { ...READ_ONLY, openWorldHint: false },
    description: listBankConnectionsDescription,
    inputSchema: listBankConnectionsInput.extend({ ledger: ledgerSelection }),
    outputSchema: mcpOutputSchema(listBankConnectionsOutput),
    execute: withLedger(executeListBankConnections),
  },
  {
    name: "listStagedBankTransactions",
    title: "List Bank Transactions Staged For Import",
    annotations: { ...READ_ONLY, openWorldHint: false },
    description: listStagedBankTransactionsDescription,
    inputSchema: listStagedBankTransactionsInput.extend({
      ledger: ledgerSelection,
    }),
    outputSchema: mcpOutputSchema(listStagedBankTransactionsOutput).extend({
      page: pageInfoSchema.optional(),
    }),
    execute: withLedger(executeListStagedBankTransactions),
  },
  {
    name: "createPullRequest",
    title: "Create Pull Request",
    annotations: APPEND,
    description:
      "Propose a set of file changes as a pull request. Requires title, description, clearCommitMessage (the branch's commit message), and changes [{path,content}]: each content is the whole file, created or replaced; a change cannot delete a file. An omitted baseBranch targets main. A repository server failure is SERVICE_UNAVAILABLE naming the failed step.",
    inputSchema: PULL_REQUEST_OPERATION_SCHEMAS.create,
    outputSchema: pullRequestToolOutput,
    execute: PULL_REQUEST_EXECUTORS.create,
  },
  {
    // Named for what it does: OpenAI flagged "approve" as inconsistent with
    // a merge (w1/172). GraphQL and REST keep `approvePullRequest`.
    name: "mergePullRequest",
    title: "Merge Pull Request",
    annotations: DESTRUCTIVE,
    description:
      "Merge a pull request into its base branch; the merge applies immediately. A merge that would take a free ledger past its directive limit, or grow a ledger past its owner's size limit, is RESOURCE_LIMIT_REACHED. A repository server failure is SERVICE_UNAVAILABLE naming the failed step.",
    inputSchema: PULL_REQUEST_OPERATION_SCHEMAS.approve,
    outputSchema: pullRequestToolOutput,
    execute: PULL_REQUEST_EXECUTORS.approve,
  },
  {
    name: "rejectPullRequest",
    title: "Reject Pull Request",
    annotations: DESTRUCTIVE,
    description:
      "Reject a pull request by closing it without merging; applies immediately.",
    inputSchema: PULL_REQUEST_OPERATION_SCHEMAS.reject,
    outputSchema: pullRequestToolOutput,
    execute: PULL_REQUEST_EXECUTORS.reject,
  },
  {
    name: "createLedger",
    title: "Create Ledger",
    // Open world: `private: false` publishes the ledger to anyone (w1/174).
    annotations: APPEND,
    description:
      "Create a ledger owned by the authenticated user. Requires name; accepts description, private, template (STARTER default, including null: options and accounts without transactions; SAMPLE: demonstration transactions), a currency for a STARTER ledger (ISO 4217, default USD), a setup specification (mutually exclusive with template and currency), and a requestId for idempotent retries. Refused for ledger-pinned credentials.",
    inputSchema: LIFECYCLE_OPERATION_SCHEMAS.create,
    outputSchema: lifecycleToolOutput,
    execute: LIFECYCLE_EXECUTORS.create,
  },
  {
    name: "previewLedgerSetup",
    title: "Preview Ledger Setup",
    annotations: { ...READ_ONLY, openWorldHint: false },
    description:
      "Preview a ledger setup without creating anything: returns the files, account list, and validation result the specification would produce. Accepts the same setup object as createLedger.",
    inputSchema: LIFECYCLE_OPERATION_SCHEMAS.preview,
    outputSchema: previewToolOutput,
    execute: LIFECYCLE_EXECUTORS.preview,
  },
  {
    name: "updateLedger",
    title: "Update Ledger Settings",
    // Open world: `private: false` publishes the ledger to anyone (w1/174).
    annotations: IDEMPOTENT_DESTRUCTIVE,
    description:
      "Change a ledger's name, description, or privacy; omitted fields stay as they are; dry_run previews without committing, rendering the current→new diff.",
    inputSchema: LIFECYCLE_OPERATION_SCHEMAS.update,
    outputSchema: updateLedgerToolOutput,
    execute: LIFECYCLE_EXECUTORS.update,
  },
  {
    name: "deleteLedger",
    title: "Delete Ledger",
    annotations: DESTRUCTIVE,
    description:
      "Permanently delete a ledger, including its history; dry_run previews without committing, rendering the destroy summary.",
    inputSchema: LIFECYCLE_OPERATION_SCHEMAS.delete,
    outputSchema: deleteLedgerToolOutput,
    execute: LIFECYCLE_EXECUTORS.delete,
  },
  {
    name: "setLedgerCollaborator",
    title: "Add or Update Ledger Collaborator",
    annotations: IDEMPOTENT_DESTRUCTIVE,
    description:
      "Add a collaborator to a ledger, or change an existing collaborator's permission (read, write, or admin); dry_run previews without committing, rendering the would-be grant.",
    inputSchema: COLLABORATOR_OPERATION_SCHEMAS.update,
    outputSchema: collaboratorToolOutput,
    execute: COLLABORATOR_EXECUTORS.update,
  },
  {
    name: "removeLedgerCollaborator",
    title: "Remove Ledger Collaborator",
    annotations: DESTRUCTIVE,
    description:
      "Remove a collaborator's access to a ledger; dry_run previews without committing, rendering the would-be revocation.",
    inputSchema: COLLABORATOR_OPERATION_SCHEMAS.delete,
    outputSchema: collaboratorToolOutput,
    execute: COLLABORATOR_EXECUTORS.delete,
  },
  {
    name: "leaveLedger",
    title: "Leave Ledger",
    annotations: DESTRUCTIVE,
    description:
      "Remove the authenticated user's own access to a ledger they collaborate on; dry_run previews without committing, rendering the would-be self-removal.",
    inputSchema: COLLABORATOR_OPERATION_SCHEMAS.leave,
    outputSchema: collaboratorToolOutput,
    execute: COLLABORATOR_EXECUTORS.leave,
  },
];
