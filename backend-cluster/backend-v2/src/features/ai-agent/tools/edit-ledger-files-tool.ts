import { tool } from "ai";
import { z } from "zod";
import { logger } from "@/shared/logger";
import {
  BadUserInputError,
  ConflictError,
  echoValue,
  NotFoundError,
  withoutAllowInvalidOffer,
} from "@/shared/errors";
import type { LedgerChangeFileOperation } from "@/foundation/fava/Api";
import type { ToolContext } from "./types";
import { toolOutputSchema, withWriteOutcome } from "./types";
import { runToolSafely } from "../utils/run-tool";
import { CUT_AT_CEILING } from "../utils/result-ceiling";
import { PREVIEW_FLAG_DESCRIPTION } from "@/features/ledger/utils/preview-flag-description";
import {
  ALLOW_INVALID_NAMES,
  DRY_RUN_NAMES,
  REMOVE_INCLUDES_NAMES,
  resolveFlagAlias,
} from "@/features/ledger/utils/flag-alias";
import {
  gateFileWrite,
  unloadedLedgerFiles,
  unloadedNotice,
  withCachedProjection,
} from "@/features/ledger/utils/file-write-gate";
import { staleFileConflict } from "@/features/ledger/utils/stale-file-conflict";
import type {
  LineEdit,
  WriteValidation,
} from "@/features/ledger/utils/bean-check-errors";
import { assertBlobShaFormat } from "@/features/ledger/utils/blob-sha";
import { normalizeAgentRepoPath } from "./agent-repo-path";
import {
  readBeanCheckErrors,
  summarizeWrite,
  toWriteValidation,
} from "@/features/ledger/utils/write-validation";
import { unifiedDiff } from "@/shared/unified-diff";
import { assertWritableText } from "@/shared/file-content";
import { assertAmountsFitEngineDecimal } from "@/features/ledger/utils/engine-decimal";
import { resolveCommitMessage } from "@/features/ledger/utils/commit-message-alias";
import {
  inLedgerWriteTurn,
  ledgerWriteTurnTaken,
} from "@/features/ledger/utils/ledger-write-turn";
import {
  explainUnconfirmed,
  GUARDED_FILES_HINT,
  NO_ANSWER,
} from "@/features/ledger/utils/unconfirmed-write";
import {
  DELETE_INCLUDE_GUARD_BATCH_NOTE,
  DELETE_INCLUDE_GUARD_DESCRIPTION,
  planIncludeRemovals,
  type RemoveIncludesFlag,
  repoServiceFileAccess,
} from "@/features/ledger/utils/include-references";
import { COMMIT_SHA_DESCRIPTION } from "@/features/ledger/utils/commit-revert";

/** Commits one edit call makes before a lost race is the caller's (w23-routine/017). */
const MAX_COMMIT_ATTEMPTS = 3;

const toolLogger = logger.child({ module: "tool:edit-ledger-files" });

// w23-routine/m15: like entry writes, a file write that adds bean-check errors the
// ledger did not have is refused; the sentence rides every file tool.
const NEW_ERRORS_GATE_NOTE =
  " A commit that adds bean-check errors is refused with VALIDATION_FAILED; dry_run returns them with valid: false instead; allow_invalid commits anyway, e.g. one step of a multi-step edit.";

const description =
  "Create, update, replace, or delete files in a single atomic commit.\n" +
  "  create: new text file — provide plain UTF-8 text content (NOT base64).\n" +
  "  update: str_replace on a text file — old_string must appear exactly once.\n" +
  "  Several operations on one path apply in order, each to the text the previous one produced.\n" +
  "  replace: overwrite entire text file — provide plain UTF-8 text content (NOT base64).\n" +
  "  delete: remove a file — refused when still `include`d by another file. " +
  DELETE_INCLUDE_GUARD_BATCH_NOTE +
  "\n" +
  "  Each new/resulting file is limited to 1 MiB of UTF-8 bytes.\n" +
  "  The user approves each call before it commits; there is no preview mode.\n" +
  "  A commit that adds bean-check errors is refused with VALIDATION_FAILED: fix the change and send it again.";

const filePath = z.string().describe("File path relative to ledger root");
const oldString = z
  .string()
  .min(1, "old_string must not be empty")
  .describe("Exact text to replace — must appear exactly once in the file.");
const newString = z.string().describe("Replacement text.");
const baseSha = z
  .string()
  .optional()
  .describe(
    "The file's `sha` from readLedgerFiles: refused if the file changed since. Without it, concurrent changes are overwritten.",
  );

const fileOpSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("create"),
    path: filePath,
    content: z
      .string()
      .describe("Plain UTF-8 text content of the new file (NOT base64)."),
  }),
  z.object({
    operation: z.literal("update"),
    path: filePath,
    old_string: oldString,
    new_string: newString,
  }),
  z.object({
    operation: z.literal("replace"),
    path: filePath,
    content: z
      .string()
      .describe(
        "Plain UTF-8 text content to overwrite the entire file with (NOT base64).",
      ),
    sha: baseSha,
  }),
  z.object({
    operation: z.literal("delete"),
    path: filePath,
    sha: baseSha,
  }),
]);

export const editLedgerFilesInputSchema = z.object({
  description: z
    .string()
    .optional()
    .describe(
      "One sentence describing what these changes do. Shown to the user for approval and used verbatim as the commit message.",
    ),
  // Alias (w23-routine/m3/t002): REST, GraphQL, and rename spell the commit message
  // `message`; one of the two is required.
  message: z
    .string()
    .optional()
    .describe(
      "Alias of description, as REST and GraphQL spell it; one is required.",
    ),
  files: z.array(fileOpSchema).min(1),
  dry_run: z.boolean().optional().describe(PREVIEW_FLAG_DESCRIPTION),
  // Alias (w23-routine/m9/t002): REST bodies and GraphQL spell it `dryRun`.
  dryRun: z
    .boolean()
    .optional()
    .describe("Alias of dry_run, as REST and GraphQL spell it."),
  allow_invalid: z
    .boolean()
    .optional()
    .describe("Commit even if the change adds bean-check errors."),
  // Alias: REST bodies and GraphQL spell it `allowInvalid`.
  allowInvalid: z.boolean().optional().describe("Alias of allow_invalid."),
});

type FileOperation = z.infer<typeof fileOpSchema>;

const editLedgerFilesOutputSchema = toolOutputSchema(
  withWriteOutcome({
    dry_run: z.boolean(),
    count: z.number().int(),
    operations: z.array(z.object({ operation: z.string(), path: z.string() })),
    diff: z
      .array(z.object({ path: z.string(), diff: z.string() }))
      .describe(
        `Unified diff per touched file on dry runs, ${CUT_AT_CEILING}.`,
      ),
    notLoaded: z
      .array(z.string())
      .optional()
      .describe(
        "Written ledger files no loaded file includes, so not checked; present only when any.",
      ),
    commit: z.string().optional().describe(COMMIT_SHA_DESCRIPTION),
  }),
);
export type EditLedgerFilesOutput = z.infer<typeof editLedgerFilesOutputSchema>;
type EditLedgerFilesResult = {
  summary: string;
  dry_run: boolean;
  count: number;
  operations: { operation: string; path: string }[];
  diff: { path: string; diff: string }[];
  notLoaded?: string[];
  commit?: string;
  wrote: { path: string }[];
  entryHashes: string[];
  validation: WriteValidation;
};

/** An edit takes no `sha`. */
const TEXT_EDIT_HINT = `${NO_ANSWER} Wait two minutes, then read the files with \`readLedgerFiles\` before sending it again: an edit whose \`new_string\` still contains its \`old_string\` would be applied twice.`;
const UNGUARDED_FILES_HINT = `${NO_ANSWER} Wait two minutes, then read the files with \`readLedgerFiles\` before sending it again: without a \`sha\`, the same call overwrites whatever was written since. With each file's \`sha\` it is refused instead.`;

/**
 * What a repeat of the batch does, for one whose answer was lost: it is one
 * commit, so a single change that its first landing refuses protects it all
 * (w31-routine/791).
 */
function repeatHint(files: readonly FileOperation[]): string {
  const does = (operation: FileOperation["operation"], path: string) =>
    files.some((file) => file.operation === operation && file.path === path);
  const guarded = files.some(
    (file) =>
      (file.operation === "create" && !does("delete", file.path)) ||
      (file.operation === "delete" && !does("create", file.path)) ||
      ("sha" in file && file.sha !== undefined),
  );
  if (guarded) return GUARDED_FILES_HINT;
  return files.some((file) => file.operation === "update")
    ? TEXT_EDIT_HINT
    : UNGUARDED_FILES_HINT;
}

/**
 * Refuses a batch whose changes to one path cannot fold into the single
 * operation the commit sends for that path — before any request (w23-routine/028).
 */
function assertFoldable(files: FileOperation[]): void {
  const seen = new Map<string, FileOperation["operation"][]>();
  for (const file of files) {
    const prior = seen.get(file.path) ?? [];
    const refuse = (problem: string) => {
      throw new BadUserInputError(
        `${echoValue(file.path)}: ${problem} in one call`,
        "files",
        "Send each file once with its final change: chain several `old_string` edits to it, or give its whole new content.",
      );
    };
    if (file.operation === "create" && prior.includes("create"))
      refuse("is created twice");
    if (file.operation === "delete" && prior.includes("create"))
      refuse("is created and deleted");
    if (prior.at(-1) === "delete" && file.operation !== "create")
      refuse(
        file.operation === "delete"
          ? "is deleted twice"
          : "is changed after it is deleted",
      );
    seen.set(file.path, [...prior, file.operation]);
  }
}

const LINE_BREAKS = /\r\n|\r|\n/g;
const countLineBreaks = (text: string): number =>
  text.match(LINE_BREAKS)?.length ?? 0;
const endsWithLineBreak = (text: string): boolean =>
  text.endsWith("\n") || text.endsWith("\r");
const atLineStart = (text: string, index: number): boolean =>
  index === 0 || text[index - 1] === "\n" || text[index - 1] === "\r";

/**
 * Folds every change to one path into the one operation the commit sends for
 * it, and returns the post-change contents (`null` projects a deletion) that a
 * dry run diffs and checks. Later changes chain onto earlier ones, so the
 * preview and the commit apply the same edits and refuse the same inputs.
 * One operation per path was a correctness requirement, not a nicety: each
 * Gitea operation writes the whole file, so two edits built from the original
 * text committed only the last (w23-routine/028).
 *
 * `edits` holds, for each file changed only by exact-text edits, the lines
 * each edit replaced, so the gate can name a new error below them at its line
 * in the file as it stands (w31-routine/118). A file written whole is all new text,
 * so it has none.
 */
function foldOperations(
  fileCache: Map<string, { content: string; sha: string; lossy?: true }>,
  files: FileOperation[],
): {
  operations: LedgerChangeFileOperation[];
  projected: Map<string, string | null>;
  edits: Map<string, LineEdit[]>;
} {
  // `create` marks a new file; one created again after this call deleted it
  // is an overwrite of the existing file.
  const touched = new Map<
    string,
    {
      content: string | null;
      create: boolean;
      changedLines: Set<number> | "all";
      checkPostFold: boolean;
      /** `null` once the file is written whole or deleted. */
      edits: LineEdit[] | null;
    }
  >();
  for (const f of files) {
    const state = touched.get(f.path);
    const current = state ? state.content : fileCache.get(f.path)?.content;
    if (f.operation === "create") {
      touched.set(f.path, {
        content: f.content,
        create: !(current === null && fileCache.has(f.path)),
        changedLines: "all",
        checkPostFold: false,
        edits: null,
      });
      continue;
    }
    // Categorized rather than left to the boundary's message sniffing,
    // which made this NOT_FOUND only because of its wording (w5/051).
    if (current === undefined || current === null)
      throw new NotFoundError("File", f.path);
    // A whole-file write or a delete from an old read would drop whatever
    // landed since; the caller's `sha` names the version it read (w23-routine/039).
    if (
      (f.operation === "replace" || f.operation === "delete") &&
      f.sha !== undefined &&
      f.sha !== fileCache.get(f.path)?.sha
    )
      throw staleFileConflict(f.path);
    const create = state?.create ?? false;
    if (f.operation === "replace") {
      touched.set(f.path, {
        content: f.content,
        create,
        changedLines: "all",
        checkPostFold: false,
        edits: null,
      });
      continue;
    }
    if (f.operation === "delete") {
      touched.set(f.path, {
        content: null,
        create,
        changedLines: new Set(),
        checkPostFold: false,
        edits: null,
      });
      continue;
    }
    // update (str_replace), matched against the text earlier edits produced
    if (!state) assertWritableText({ path: f.path, ...fileCache.get(f.path) });
    const count = current.split(f.old_string).length - 1;
    if (count === 0)
      // The file exists; it is the argument that does not match it. The
      // same wording used to read as NOT_FOUND, as if the file were gone.
      throw new BadUserInputError(
        `${f.path}: old_string does not occur in the file`,
        "old_string",
        "Read the file's current text with `readLedgerFiles` and copy `old_string` from it exactly, whitespace included.",
      );
    if (count > 1)
      // The caller's to fix by sending more context. As a plain Error it
      // read as a server fault with a hint to retry (w5/036).
      throw new BadUserInputError(
        `${f.path}: old_string matches ${count} times (must match exactly once — add more context lines)`,
        "old_string",
        "Extend `old_string` with neighbouring lines until it is unique in the file, or send the whole file as `content`, with its `sha` from `readLedgerFiles`.",
      );
    const at = current.indexOf(f.old_string);
    const startLine = countLineBreaks(current.slice(0, at));
    const oldBreaks = countLineBreaks(f.old_string);
    const newBreaks = countLineBreaks(f.new_string);
    const lineDelta = newBreaks - oldBreaks;
    const wholeLineBoundary =
      endsWithLineBreak(f.old_string) &&
      (endsWithLineBreak(f.new_string) ||
        (f.new_string === "" && atLineStart(current, at)));
    const oldEnd = startLine + oldBreaks - (wholeLineBoundary ? 1 : 0);
    const newEnd = startLine + newBreaks - (wholeLineBoundary ? 1 : 0);

    let changedLines: Set<number> | "all";
    if (state?.changedLines === "all") {
      changedLines = "all";
    } else {
      changedLines = new Set<number>();
      if (state?.changedLines) {
        for (const line of state.changedLines) {
          if (line < startLine) changedLines.add(line);
          else if (line > oldEnd) changedLines.add(line + lineDelta);
        }
      }
      for (let line = startLine; line <= newEnd; line += 1) {
        changedLines.add(line);
      }
    }

    // Lines `startLine..oldEnd` of `current` became `startLine..newEnd`.
    const prior = state ? state.edits : [];
    touched.set(f.path, {
      content:
        current.slice(0, at) +
        f.new_string +
        current.slice(at + f.old_string.length),
      create,
      changedLines,
      checkPostFold: true,
      edits: prior && [
        ...prior,
        {
          at: startLine,
          replaced: oldEnd - startLine + 1,
          lines: newEnd - startLine + 1,
        },
      ],
    });
  }

  const operations: LedgerChangeFileOperation[] = [];
  const projected = new Map<string, string | null>();
  const edits = new Map<string, LineEdit[]>();
  for (const [
    path,
    { content, create, changedLines, checkPostFold, edits: made },
  ] of touched) {
    // A change that leaves the file as it is commits nothing: it made an
    // empty commit reported as "Committed 1 change(s)" (w23-routine/052).
    if (!create && content === fileCache.get(path)?.content) continue;
    // Exact-text `update` edits are checked on the post-fold changed lines so
    // numeric-only fragments leaving the currency on the line cannot bypass
    // the 28-digit gate, while multiline strings stay accurate and untouched
    // pre-existing lines are not re-checked (w23-routine/081, w31-routine/095).
    // The refusal names the file and the line in the text the edits produce
    // (w31-routine/438).
    if (checkPostFold && content !== null) {
      assertAmountsFitEngineDecimal(content, {
        onlyLines: changedLines === "all" ? undefined : changedLines,
        path,
      });
    }
    projected.set(path, content);
    if (made) edits.set(path, made);
    const sha = fileCache.get(path)?.sha;
    if (content === null) operations.push({ operation: "delete", path, sha });
    // A create over a file that exists stays a create, so the preview and
    // the commit refuse it as they always have.
    else if (create) operations.push({ operation: "create", path, content });
    else operations.push({ operation: "update", path, content, sha });
  }
  return { operations, projected, edits };
}

/** A write's summary, naming the files it wrote that nothing loads (w1/227). */
function withUnloaded(summary: string, notLoaded: readonly string[]): string {
  return notLoaded.length > 0
    ? `${summary} ${unloadedNotice(notLoaded)}`
    : summary;
}

export async function executeEditLedgerFiles(
  ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
  input: z.infer<typeof editLedgerFilesInputSchema>,
  options: {
    removeIncludes?: boolean;
    /** The tool's own spelling of `removeIncludes`, which a refused delete names. */
    removeIncludesFlag?: RemoveIncludesFlag;
    /**
     * False for a tool that takes no `allow_invalid`, so its new-errors
     * refusal does not tell the caller to pass one (w31-routine/484).
     */
    offersAllowInvalid?: boolean;
  } = {},
): Promise<EditLedgerFilesOutput> {
  const { services, identity, ledgerId } = ctx;
  const { removeIncludesFlag, offersAllowInvalid = true } = options;
  const { files, dry_run, dryRun } = input;
  const preview = resolveFlagAlias(
    { primary: dry_run, legacy: dryRun },
    DRY_RUN_NAMES,
  );
  const allowInvalid = resolveFlagAlias(
    { primary: input.allow_invalid, legacy: input.allowInvalid },
    ALLOW_INVALID_NAMES,
  );
  const description = resolveCommitMessage(input, { required: true });

  toolLogger.debug("Executing file operations", {
    description,
    fileCount: files.length,
    dry_run: preview,
  });

  return runToolSafely({
    logger: toolLogger,
    message: "Failed to commit file operations",
    level: "error",
    // A preview commits nothing, so its refusal must not say a commit failed.
    formatError: (msg) =>
      `${preview ? "preview refused" : "commit failed"}: ${msg}`,
    execute: async (): Promise<EditLedgerFilesResult> => {
      const normalizedFiles = files.map((file) => ({
        ...file,
        path: normalizeAgentRepoPath(file.path),
      }));
      assertFoldable(normalizedFiles);
      // Authorize before anything reads a file or matches an edit, so a
      // credential without write access is refused FORBIDDEN rather than told
      // whether a file or its text exists (REST answers 403 the same way).
      await services.ledgerRepo.changeFiles({
        ledgerId,
        identity,
        operations: [],
        message: description,
        dryRun: true,
      });
      // Whole-file writes are checked upfront before any repository read;
      // exact-text `update` edits are checked on their post-fold changed lines
      // in `foldOperations` (w23-routine/081, w31-routine/095).
      // Explicit blob SHAs are validated here too, after write authorization
      // and before any repository read (w31-routine/066).
      for (const file of normalizedFiles) {
        if (file.operation === "create" || file.operation === "replace") {
          assertAmountsFitEngineDecimal(file.content, { path: file.path });
        }
        if (
          (file.operation === "replace" || file.operation === "delete") &&
          file.sha !== undefined
        ) {
          assertBlobShaFormat(file.sha);
        }
      }
      // The include lines a rewrite below drops, so the gate can name each
      // new error at the line the caller has (w31-routine/102).
      const droppedLines = new Map<string, number[]>();
      if (options.removeIncludes) {
        // The deletes' exact include lines go in the same commit, as
        // whole-file rewrites of each includer the batch does not change.
        const deleted = normalizedFiles
          .filter((f) => f.operation === "delete")
          .map((f) => f.path);
        const removals =
          deleted.length === 0
            ? []
            : await planIncludeRemovals({
                ...repoServiceFileAccess(services, ledgerId, identity),
                deletedPaths: deleted,
              });
        for (const { path, content, droppedLines: lines } of removals) {
          if (normalizedFiles.some((f) => f.path === path)) continue;
          normalizedFiles.push({ operation: "replace", path, content });
          droppedLines.set(path, lines);
        }
      }
      const pathsToFetch = [
        ...new Set(
          normalizedFiles
            .filter(
              (f) =>
                f.operation === "update" ||
                f.operation === "replace" ||
                f.operation === "delete",
            )
            .map((f) => f.path),
        ),
      ];
      // Reads each file and builds the commit from what it holds now. Run
      // again when a concurrent write wins the commit, so exact-text edits
      // land on the new content instead of failing the call (w23-routine/017).
      const prepare = async () => {
        const fileCache = new Map<
          string,
          { content: string; sha: string; lossy?: true }
        >();
        if (pathsToFetch.length > 0) {
          const cachedFiles = await services.ledgerRepo.getFilesContent({
            ledgerId,
            identity,
            paths: pathsToFetch,
          });
          for (const { path, ...file } of cachedFiles) {
            fileCache.set(path, file);
          }
        }

        return { fileCache, ...foldOperations(fileCache, normalizedFiles) };
      };
      type Attempt = Awaited<ReturnType<typeof prepare>>;
      const overlaysOf = ({ projected }: Attempt) =>
        [...projected].map(([path, content]) => ({ path, content }));
      const opsOf = ({ operations }: Attempt) =>
        operations.map((op) => ({ operation: op.operation, path: op.path }));
      const first = await prepare();
      const { fileCache, operations, projected, edits } = first;
      // Only exact-text edits and creations are re-applied after a lost race:
      // a whole-file `replace` or a `delete` would silently overwrite or drop
      // the change that won, so those surface the conflict instead.
      const retryable = normalizedFiles.every(
        (f) => f.operation === "update" || f.operation === "create",
      );

      // Every change leaves its file as it is (w23-routine/052). The write is still
      // authorized, so a caller the commit would refuse is refused here.
      const unchanged = async (): Promise<EditLedgerFilesResult> => {
        await services.ledgerRepo.changeFiles({
          ledgerId,
          identity,
          operations: [],
          message: description,
          dryRun: true,
        });
        const errors = await readBeanCheckErrors(services, identity, ledgerId);
        return {
          diff: [],
          summary: "No changes — nothing committed",
          dry_run: preview,
          count: 0,
          operations: [],
          wrote: [],
          entryHashes: [],
          validation: toWriteValidation(errors, errors),
        };
      };
      if (operations.length === 0) return unchanged();

      if (preview) {
        const ops = opsOf(first);
        // The preview must refuse exactly what the commit would: the service
        // runs the same write authorization and path validation, then stops
        // before the repository call. Without this, a create-only preview
        // never authorized at all, and read-only callers previewed happily.
        await services.ledgerRepo.changeFiles({
          ledgerId,
          identity,
          operations,
          message: description,
          dryRun: true,
          removeIncludesFlag,
        });
        // Check the post-change contents the commit below would write: no
        // commit, no branch, just bean-check over the projection.
        const diff = [...projected].map(([path, after]) => ({
          path,
          diff: unifiedDiff(path, fileCache.get(path)?.content ?? null, after),
        }));
        // A preview reports the new errors and `valid`; only the commit
        // below is refused for them (w23-routine/219).
        const overlays = overlaysOf(first);
        const gated = withCachedProjection(services, overlays);
        const validation = await gateFileWrite(
          gated,
          identity,
          ledgerId,
          overlays,
          true,
          { droppedLines, edits, dryRun: true },
        );
        const notLoaded = await unloadedLedgerFiles(
          gated,
          identity,
          ledgerId,
          overlays,
        );
        // `diff` leads the payload so the serialized text content is the
        // diff followed by the one-line summary.
        return {
          diff,
          summary: withUnloaded(
            summarizeWrite(
              `Dry run: ${operations.length} change(s) previewed (${ops.map((op) => op.path).join(", ")}) — not committed`,
              validation,
            ),
            notLoaded,
          ),
          dry_run: true,
          count: operations.length,
          operations: ops,
          ...(notLoaded.length > 0 && { notLoaded }),
          wrote: [],
          entryHashes: [],
          validation,
        };
      }

      // The gate: the commit refuses what its own preview would (w23-routine/m15).
      // The service dry run first, so path, size and include refusals keep
      // their own errors; then bean-check and budget checks over the projected
      // contents. An attempt re-applied after a lost race is checked the same
      // way, against the content it lands on: checking only the first let an
      // edit that breaks the winner's text commit without `allow_invalid`
      // (w31-routine/132). Returning gateFileWrite's verdict (at post-write
      // lines, since dryRun is false) keeps budget errors and avoids two extra
      // getErrors reads (w31-routine/499).
      const check = async (
        attempt: Attempt,
      ): Promise<{ validation: WriteValidation; notLoaded: string[] }> => {
        await services.ledgerRepo.changeFiles({
          ledgerId,
          identity,
          operations: attempt.operations,
          message: description,
          dryRun: true,
          removeIncludesFlag,
        });
        const overlays = overlaysOf(attempt);
        const gated = withCachedProjection(services, overlays);
        const validation = await gateFileWrite(
          gated,
          identity,
          ledgerId,
          overlays,
          allowInvalid,
          { droppedLines, edits: attempt.edits },
        ).catch((error: unknown) => {
          throw offersAllowInvalid ? error : withoutAllowInvalidOffer(error);
        });
        const notLoaded = await unloadedLedgerFiles(
          gated,
          identity,
          ledgerId,
          overlays,
        );
        return { validation, notLoaded };
      };
      // The verdict and the summary describe the attempt that committed.
      const commit = async (
        attempt: Attempt,
        validation: WriteValidation,
        notLoaded: string[],
      ): Promise<EditLedgerFilesResult> => {
        const written = await services.ledgerRepo.changeFiles({
          ledgerId,
          identity,
          operations: attempt.operations,
          message: description,
          removeIncludesFlag,
        });
        toolLogger.info("File operations committed", {
          userId: identity.userId,
          fileCount: files.length,
        });
        const ops = opsOf(attempt);
        return {
          summary: withUnloaded(
            summarizeWrite(
              `Committed ${ops.length} change(s) to ${ops.map((op) => op.path).join(", ")}`,
              validation,
            ),
            notLoaded,
          ),
          dry_run: false,
          count: ops.length,
          operations: ops,
          diff: [],
          ...(notLoaded.length > 0 && { notLoaded }),
          ...written,
          wrote: ops.map((op) => ({ path: op.path })),
          entryHashes: [],
          validation,
        };
      };

      // Read before the turn: a whole-file write or a delete that has to wait
      // is refused when the one ahead of it changed its file.
      const waits = ledgerWriteTurnTaken(ledgerId);
      const write = () =>
        inLedgerWriteTurn(ledgerId, async () => {
          let attempt = waits && retryable ? await prepare() : first;
          for (let tries = 1; ; tries += 1) {
            // The winner made the same change: nothing is left to commit.
            if (attempt.operations.length === 0) return unchanged();
            const { validation, notLoaded } = await check(attempt);
            try {
              return await commit(attempt, validation, notLoaded);
            } catch (error) {
              if (
                !retryable ||
                tries >= MAX_COMMIT_ATTEMPTS ||
                !(error instanceof ConflictError)
              )
                throw error;
            }
            attempt = await prepare();
          }
        });
      return explainUnconfirmed(repeatHint(files), write);
    },
  });
}

export function createEditLedgerFilesTool(ctx: ToolContext) {
  return tool({
    description,
    // The in-product agent always commits (dry_run: false below), so the
    // preview and override flags are not offered to it, and its refusals do
    // not offer them either.
    inputSchema: editLedgerFilesInputSchema.omit({
      dry_run: true,
      dryRun: true,
      allow_invalid: true,
      allowInvalid: true,
    }),
    outputSchema: editLedgerFilesOutputSchema,
    needsApproval: true,
    execute: async ({ description, message, files }) =>
      executeEditLedgerFiles(
        {
          services: ctx.services,
          identity: ctx.identity,
          ledgerId: ctx.ledgerId,
        },
        {
          description,
          message,
          files,
          dry_run: false,
        },
        { offersAllowInvalid: false },
      ),
  });
}

// --- one MCP tool per kind of file change (ADR 019, 2026-10-18; w1/m38) ----
//
// MCP exposes create, update, and delete as separate tools, each taking a batch
// of its own kind in one atomic commit. They map onto the shared executor's
// per-file operations; the in-product agent keeps the combined tool above.

const fullContent = z
  .string()
  .describe("Plain UTF-8 text content of the whole file (NOT base64).");

const PREVIEW_NOTE =
  " Each new/resulting file is limited to 1 MiB of UTF-8 bytes, including dry runs. dry_run previews without committing: the same refusal as the commit, plus a unified diff per touched file and bean-check's verdict over the projected contents.";

/** One kind of file change: a batch of `file` items, committed together. */
function fileOperation<F extends z.ZodType>(
  file: F,
  description: string,
  toOperation: (file: z.output<F>) => FileOperation,
  extra: z.ZodRawShape = {},
) {
  const schema = z.object({
    ...extra,
    description: editLedgerFilesInputSchema.shape.description,
    message: editLedgerFilesInputSchema.shape.message,
    files: z.array(file).min(1),
    dry_run: editLedgerFilesInputSchema.shape.dry_run,
    dryRun: editLedgerFilesInputSchema.shape.dryRun,
    allow_invalid: editLedgerFilesInputSchema.shape.allow_invalid,
    allowInvalid: editLedgerFilesInputSchema.shape.allowInvalid,
  });
  return {
    schema: schema as z.ZodObject,
    description: description + PREVIEW_NOTE + NEW_ERRORS_GATE_NOTE,
    outputSchema: editLedgerFilesOutputSchema,
    execute: (
      ctx: Pick<ToolContext, "services" | "identity" | "ledgerId">,
      input: unknown,
    ) => {
      const { files, remove_includes, removeIncludes, ...rest } = schema.parse(
        input,
      ) as z.infer<typeof schema> & {
        remove_includes?: boolean;
        removeIncludes?: boolean;
      };
      return executeEditLedgerFiles(
        ctx,
        { ...rest, files: files.map(toOperation) },
        {
          removeIncludes: resolveFlagAlias(
            { primary: remove_includes, legacy: removeIncludes },
            REMOVE_INCLUDES_NAMES,
          ),
          // Only the delete tool takes the flag, so only its refusal names it.
          ...("remove_includes" in extra && {
            removeIncludesFlag: REMOVE_INCLUDES_NAMES.primary,
          }),
        },
      );
    },
  };
}

export const LEDGER_FILE_OPERATIONS = {
  create: fileOperation(
    z.object({ path: filePath, content: fullContent }).strict(),
    "Create new text files in one atomic commit; each file gets plain UTF-8 content. To move existing entries into a new file, use moveEntrySources.",
    (file) => ({ operation: "create", ...file }),
  ),
  update: fileOperation(
    z.union([
      z
        .object({
          path: filePath,
          old_string: oldString,
          new_string: newString,
        })
        .strict(),
      z.object({ path: filePath, content: fullContent, sha: baseSha }).strict(),
    ]),
    "Change existing text files in one atomic commit: per file, either replace an exact text (old_string must appear exactly once) with new_string, or overwrite the whole file with content (pass its sha from readLedgerFiles to refuse it if the file changed since). Several items for one file apply in order, each to the text the previous one produced.",
    (file) =>
      "content" in file
        ? { operation: "replace", ...file }
        : { operation: "update", ...file },
  ),
  delete: fileOperation(
    z.object({ path: filePath, sha: baseSha }).strict(),
    "Delete files in one atomic commit; pass each file's sha from readLedgerFiles to refuse the delete if it changed since. " +
      DELETE_INCLUDE_GUARD_DESCRIPTION,
    (file) => ({ operation: "delete", ...file }),
    {
      remove_includes: z
        .boolean()
        .optional()
        .describe(
          "Also drop the exact `include` lines that reach the deleted files, in the same commit.",
        ),
      removeIncludes: z
        .boolean()
        .optional()
        .describe("Alias of remove_includes."),
    },
  ),
};
