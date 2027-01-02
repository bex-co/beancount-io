import {
  assertPortableRepoPath,
  assertSafeRepoPath,
} from "@/shared/safe-repo-path";
import {
  addIncludes,
  assertLiteralIncludePath,
} from "@/features/ledger/utils/routed-includes";
import { appendBlocks } from "@/features/ledger/utils/line-ending";
import { posix } from "node:path";
import { parseLedgerId } from "@/shared/str";
import { entryCount } from "@/features/ledger/utils/entry-count";
import {
  BadUserInputError,
  ConflictError,
  NotFoundError,
  OperationNotAllowedError,
  type LedgerWriteAction,
} from "@/shared/errors";
import {
  assertDashedEntryDate,
  assertNoNewControlCharacters,
  assertSingleEntryText,
} from "@/features/ledger/utils/entry-tokens";
import type {
  AccountJournalClosingPublic,
  DirectiveType,
  TransactionSubtype,
  DocumentSubtype,
  CustomSubtype,
  JournalAmountPublic,
} from "@/foundation/ledger-api-types";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  accountJournal,
  BEAN_FILE_RE,
  buildEntryIdMap,
  buildScaledPriceMap,
  clampDirectives,
  collectSourceFiles,
  deleteSliceFromFile,
  discoveredDocumentFile,
  directiveToText,
  entryBalances,
  entryDocumentFiles,
  filterDirectivesAsync,
  matchesJournalDisplayFilters,
  findEntrySliceAsync,
  findEntrySlicesAsync,
  indexDatedBlocks,
  getDirectiveSourceId,
  isGeneratedDirective,
  isUnbookedDirective,
  hashEntry,
  parseDateRange,
  parseEntryId,
  parseFavaOptions,
  parseLedgerFiles,
  normalizeSliceReplacement,
  replaceSliceInFile,
  replacementLineEnding,
  servedReplacementSlice,
  servedSliceText,
  resolveEntryIdsAtSources,
  failedBalanceDiffs,
  serializeDirective,
  sliceSha256,
  slicesWithPushScopes,
  withDocumentPathFor,
  TimeFilterParseError,
  AdvancedFilterParseError,
  type AccountJournal,
  type EntryDocumentFiles,
  type EntrySlice,
  type FiscalYearEndOption,
  type IntervalWindow,
  type JournalItem,
  type ReplacedSourceRange,
  type ReportAccounts,
  UNDECODABLE_SOURCE,
  validityOptionLines,
  windowEndInclusive,
} from "@/foundation/rustledger";
import { pluginEntrySources } from "@/foundation/rustledger/plugin-entry-sources";
import {
  loadCachedFileMapForRepo,
  type GiteaCommitClient,
  type LoadedLedgerWithManagedPrices,
} from "@/foundation/clients/load-cached-ledger-file-map";
import {
  assertNotManagedPricePath,
  managedPriceSourceFor,
} from "@/foundation/managed-prices";
import {
  commitLedgerFiles,
  LostWriteRaceError,
  type GiteaFileCommitClient,
  type LedgerFileTransform,
} from "@/features/ledger/operations/commit-ledger-files";
import type { LedgerLimitOptions } from "@/core/ledger-limits";
import { findCommitOfChange } from "@/features/gitea/utils/landed-commit";
import { isGiteaNotFound } from "@/features/gitea/utils/gitea-error";
import { entryCommitMessage } from "@/features/ledger/utils/commit-message";
import { toBeancountErrorsPublic } from "@/features/ledger/service/ledger-data-mappers";
import {
  plaintextJournalRoots,
  rootOptionLines,
} from "./plaintext-journal-roots";
import { buildLedgerSnapshot } from "./ledger-snapshot";
import {
  atLinesBeforeEdits,
  projectNewLedgerErrors,
  refuseProjectedErrors,
  type LineEdit,
  type MovedLines,
  type ProjectedLedgerErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { orphanedBudgets } from "@/features/ledger/utils/orphaned-budgets";
import { withEntryErrors } from "@/features/ledger/utils/entry-errors";
import type { CacheHelper } from "@/shared/cache";
import { logger } from "@/shared/logger";
import {
  collectLedgerCommodities,
  resolveConversion,
} from "@/foundation/rustledger/cost-valuation";
import {
  quotedMetaInSource,
  writtenMetaInSource,
  type WrittenMeta,
} from "@/foundation/rustledger/source-meta-quoting";

const log = logger.child({ module: "ledger-journal-service" });

/** Public transformed entry ID -> original source-backed entry ID. */
function sourceEntryIds(
  directives: DirectiveJson[],
  publicIds = buildEntryIdMap(directives),
): Map<string, string> {
  const result = new Map<string, string>();
  directives.forEach((directive) => {
    const publicId = publicIds.get(directive);
    if (publicId !== undefined) {
      result.set(publicId, getDirectiveSourceId(directive) ?? publicId);
    }
  });
  return result;
}

/**
 * What a source-slice write addresses: the source block ID
 * ({@link sourceEntryIds}), and the error for a block that is not there.
 */
interface WriteTarget {
  id: string;
  missing: () => Error;
}

/**
 * The block each write addresses ({@link WriteTarget}). A document an
 * `option "documents"` folder supplied has no block: a write to it is
 * refused, naming the file to rename, move or delete instead, where looking
 * for its text answered `NOT_FOUND`, a stale hash (w5/m15).
 */
function writableSourceIds(
  directives: DirectiveJson[],
  entryHashes: readonly string[],
): WriteTarget[] {
  const publicIds = buildEntryIdMap(directives);
  const wanted = new Set(entryHashes);
  const listed = new Map<string, DirectiveJson>();
  for (const [directive, id] of publicIds) {
    if (!wanted.has(id)) continue;
    listed.set(id, directive);
    const file = discoveredDocumentFile(directive);
    if (file !== null) {
      throw new OperationNotAllowedError(
        "edit discovered document",
        `${file} is a document the ledger's "documents" folder supplies, with no line in any ledger file; rename, move or delete that file instead`,
      );
    }
  }
  const sourceIds = sourceEntryIds(directives, publicIds);
  return entryHashes.map((hash) => ({
    id: sourceIds.get(hash) ?? hash,
    missing: () => entryNotResolvableError(hash, listed.get(hash), directives),
  }));
}

/**
 * Why a write finds no source block for `entryHash`. A hash the journal does
 * not list is stale: `NotFoundError`, whose hint sends the caller back to the
 * journal for a fresh one. A hash it lists is an entry with no block of its
 * own, which the journal lists again, so that hint looped (w31-routine/440):
 * an entry one of Beancount's own plugins adds (an `implicit_prices` price,
 * an `auto_accounts` open), or one read past an error on its line. Its edit
 * or delete is refused, as Fava refuses a generated entry, and never acts on
 * the entry a plugin's comes from, which its Entry Context names
 * (`generated_from`).
 */
function entryNotResolvableError(
  entryHash: string,
  entry: DirectiveJson | undefined,
  directives: readonly DirectiveJson[],
): Error {
  if (entry === undefined) return new NotFoundError("Entry", entryHash);
  if (pluginEntrySources(directives, entry).length > 0) {
    return new OperationNotAllowedError(
      "edit generated entry",
      "a plugin adds this entry to the ledger, so it has no text of its own in any ledger file; edit or delete the entry it comes from, which its entry context names as generated_from",
    );
  }
  return new OperationNotAllowedError(
    "edit",
    "this entry has no text of its own in the ledger's files to edit or delete: a plugin adds it, or it is read past an error on its line",
  );
}

/**
 * The text an entry one of Beancount's own plugins added opens on: the first
 * of the entries it was drawn from ({@link pluginEntrySources}) with a block,
 * and that entry's hash. Null when none has one.
 */
async function pluginEntryOrigin(
  files: FileMap,
  entryPoint: string,
  directives: readonly DirectiveJson[],
  entryIds: ReadonlyMap<DirectiveJson, string>,
  entry: DirectiveJson,
): Promise<{ hash: string; slice: EntrySlice } | null> {
  const sources = pluginEntrySources(directives, entry).flatMap((source) => {
    const hash = entryIds.get(source);
    return hash === undefined
      ? []
      : [{ hash, id: getDirectiveSourceId(source) ?? hash }];
  });
  if (sources.length === 0) return null;
  const slices = await findEntrySlicesAsync(
    files,
    entryPoint,
    sources.map((source) => source.id),
  );
  const at = slices.findIndex((slice) => slice !== null);
  return at < 0 ? null : { hash: sources[at].hash, slice: slices[at]! };
}

/**
 * A single-file re-location target: the exact source-slice SHA + its occurrence
 * WITHIN that one file. Source identity is intentionally independent of the
 * booked entry hash: booking a lot reduction can require inventory from another
 * included file, which the single-file CAS transform does not have.
 */
interface SliceTarget {
  base: string;
  localOccurrence: number;
  sha256sum: string;
  startLine: number;
  /**
   * Same-SHA dated blocks in the file when the target was located. The
   * (SHA, occurrence) pair only addresses the same entry while the twin set
   * is unchanged: after a raced edit rotates one twin, the stale pair
   * addresses a surviving twin instead (w23-routine/m1).
   */
  matchCount: number;
}

/**
 * A re-location target rooted in the LOCATE snapshot: the twin count MUST
 * come from `files` (the snapshot the slice was found in), never from fresh
 * content — counting at relocate time would bless whatever raced in (w23-routine/m1).
 * Pass one `indexes` across a batch, so each file is hashed once (w1/237).
 */
function sliceTarget(
  files: FileMap,
  found: Pick<EntrySlice, "file" | "localOccurrence" | "startLine">,
  base: string,
  sha256sum: string,
  indexes: Map<string, ReturnType<typeof indexDatedBlocks>> = new Map(),
): SliceTarget {
  let index = indexes.get(found.file);
  if (!index) {
    index = indexDatedBlocks(found.file, files[found.file] ?? "");
    indexes.set(found.file, index);
  }
  return {
    base,
    localOccurrence: found.localOccurrence,
    sha256sum,
    startLine: found.startLine,
    matchCount: index.bySha.get(sha256sum)?.length ?? 0,
  };
}

const STALE_TARGET = "it has changed since it was loaded; refresh and retry";

/**
 * How many times a source-slice write runs before a lost race is the
 * caller's: the bound backend-v2 gives the entry writes (w31-routine/007).
 */
const SOURCE_WRITE_ATTEMPTS = 3;

/**
 * Why a source-slice write that lost every attempt was refused. backend-v2
 * keys its hint to send the same call again on this wording (w31-routine/131).
 */
const SOURCE_WRITE_RACE_LOST = `concurrent writes changed the files this write touches before each of ${SOURCE_WRITE_ATTEMPTS} attempts could commit; nothing was written`;

/**
 * Where a write's first attempt found each entry it addresses, so an attempt
 * run again after a lost race addresses the same blocks (w31-routine/131). A re-run
 * resolves the caller's entry hashes on a fresh load, where a twin that a
 * concurrent write added or removed makes the same hash name another block.
 * The commit's re-location refuses that (w23-routine/m1), and so does the re-run:
 * every entry must be found again, in the same file, among as many twins.
 */
class LocationFence {
  private first: readonly { file: string; matchCount: number }[] | undefined;

  /** Whether an earlier attempt located the entries, so this one re-runs. */
  get rerun(): boolean {
    return this.first !== undefined;
  }

  /**
   * Keep the first attempt's locations, one per request entry, and refuse a
   * re-run whose locations differ from them.
   */
  hold(locations: readonly { file: string; matchCount: number }[]): void {
    const first = this.first;
    if (first === undefined) {
      this.first = locations;
      return;
    }
    if (
      locations.length !== first.length ||
      locations.some(
        ({ file, matchCount }, index) =>
          file !== first[index]?.file ||
          matchCount !== first[index]?.matchCount,
      )
    ) {
      throw new ConflictError("Entry", STALE_TARGET);
    }
  }
}

/**
 * Re-locate an entry's exact source block in ONE file's CURRENT content: the
 * loaded content for the check's projection, then the content the commit
 * read, which it lands on only when that is still what the check judged
 * (w31-routine/131). If the old line now contains another dated block, treat the
 * target as changed; if it disappeared entirely, report it missing.
 *
 * A changed twin count is a changed target too: with two identical entries the
 * stale (SHA, occurrence) pair still matches after a raced edit — but it
 * matches the twin the caller did not address. Refusing beats silently
 * editing the wrong entry (w23-routine/m1).
 */
function relocateSlices(
  file: string,
  content: string,
  targets: readonly SliceTarget[],
): EntrySlice[] {
  // The fresh content is hashed once for every target: per target, a batch
  // of N cost N whole-file scans twice over (w1/237).
  const { bySha, byStartLine } = indexDatedBlocks(file, content);
  return targets.map((target) => {
    const twins = bySha.get(target.sha256sum) ?? [];
    if (twins.length !== target.matchCount) {
      throw new ConflictError("Entry", STALE_TARGET);
    }
    const found = twins[target.localOccurrence];
    if (found !== undefined) return { ...found };
    if (byStartLine.has(target.startLine)) {
      throw new ConflictError("Entry", STALE_TARGET);
    }
    throw new NotFoundError("Entry", target.base);
  });
}

/**
 * The commit a slice write names its entries on: the one the ledger was at
 * when the write was first sent (w23-routine/549). An entry's hash counts the
 * identical ones before it, so once the write has landed the same hash names
 * the twin that is left. Read on `base`, it names the entry it was sent for on
 * every repeat, and a ledger with one twin fewer refuses it.
 *
 * With `dryRun` it also asks whether the write already landed: then the answer
 * is the one the write gave, `commit` included, and otherwise the preview.
 */
type SliceWriteBase = string;

/** The ledger a slice write names its entries on, and the one it changes. */
interface SliceWriteLedgers {
  loaded: LoadedLedgerWithManagedPrices;
  /** The commit that already made the write, on top of `loaded`. */
  landed?: string;
}

/** Where each transform edited its file, recorded when it runs (w31-routine/116). */
type LineEdits = Map<string, LineEdit[]>;

/** The files a write's transforms would leave, run over `files`; nothing is committed. */
async function projectFiles(
  files: FileMap,
  transforms: ReadonlyMap<string, LedgerFileTransform>,
): Promise<FileMap> {
  const projected = Object.assign(Object.create(null), files) as FileMap;
  for (const [path, transform] of transforms) {
    projected[path] = await transform(files[path] ?? null);
  }
  return projected;
}

/**
 * A {@link LedgerFileTransform} that deletes one or more entries' blocks from a
 * file, re-locating each in the fresh content and deleting bottom-to-top so
 * earlier line indices stay valid.
 */
function makeDeleteTransform(
  file: string,
  targets: SliceTarget[],
  edits?: LineEdits,
): LedgerFileTransform {
  return async (current) => {
    if (current === null) {
      throw new NotFoundError("Entry", targets[0]?.base ?? file);
    }
    const located = relocateSlices(file, current, targets);
    const ranges: LineEdit[] = [];
    const recordCut = edits
      ? (start: number, end: number) => ranges.push({ start, end, lines: 0 })
      : undefined;
    let content = current;
    located
      .sort((a, b) => b.startLine - a.startLine)
      .forEach((slice) => {
        content = deleteSliceFromFile(
          content,
          slice.startLine,
          slice.endLine,
          recordCut,
        );
      });
    edits?.set(file, ranges);
    return content;
  };
}

/** The file content a replace transform produced, and where the block landed. */
interface AppliedReplace {
  content: string;
  /** 0-based start line of the replaced block in `content`. */
  startLine: number;
  /** The block as stored, line endings and trimmed newlines included. */
  stored: string;
  /** The file before the replacement: equal to `content` when nothing changes. */
  previous: string;
}

/**
 * A {@link LedgerFileTransform} that replaces one entry's block with
 * `newContent`, re-locating it in the fresh content. `onApplied` receives the
 * result of every application (the commit helper re-runs the transform on a
 * CAS retry, so the last call is the one that landed).
 */
function makeReplaceTransform(
  file: string,
  target: SliceTarget,
  newContent: string,
  onApplied?: (applied: AppliedReplace) => void,
  edits?: LineEdits,
): LedgerFileTransform {
  return async (current) => {
    if (current === null) throw new NotFoundError("Entry", target.base);
    const [slice] = relocateSlices(file, current, [target]);
    const content = replaceSliceInFile(
      current,
      slice.startLine,
      slice.endLine,
      newContent,
    );
    const stored = normalizeSliceReplacement(
      newContent,
      replacementLineEnding(current, slice.startLine, slice.endLine),
    );
    edits?.set(file, [
      {
        start: slice.startLine,
        end: slice.endLine,
        lines: stored.split("\n").length,
      },
    ]);
    onApplied?.({
      content,
      startLine: slice.startLine,
      stored,
      previous: current,
    });
    return content;
  };
}

const FLAG_PADDING = "P";
const FLAG_SUMMARIZE = "S";

type PadDirective = Extract<DirectiveJson, { type: "pad" }>;

/**
 * Which pads an export can write as pads, and the pad each padding transaction
 * came from. A pad draws on the first balance assertion after it on its
 * account in each currency, until the account's next pad, as the pad pass
 * decides; the loader pads only against those. A pad whose assertion the
 * export leaves out (a `time` window ending between them, an `account` filter
 * that selects the pad by its source account) would load as an "Unused Pad
 * entry", and its account would lose the padded amount (w31-routine/213).
 *
 * `ledger` is the snapshot's stream, where each pad's padding follows it.
 */
function padsAndTheirPadding(
  ledger: readonly DirectiveJson[],
  selected: ReadonlySet<DirectiveJson>,
): {
  unbacked: Set<PadDirective>;
  padOf: Map<DirectiveJson, PadDirective>;
} {
  const unbacked = new Set<PadDirective>();
  const padOf = new Map<DirectiveJson, PadDirective>();
  const active = new Map<string, { pad: PadDirective; drawn: Set<string> }>();
  let previous: PadDirective | undefined;
  for (const directive of ledger) {
    if (directive.type === "pad") {
      active.set(directive.account, { pad: directive, drawn: new Set() });
      previous = directive;
      continue;
    }
    if (
      previous !== undefined &&
      directive.type === "transaction" &&
      directive.flag === FLAG_PADDING &&
      isGeneratedDirective(directive) &&
      directive.postings[0]?.account === previous.account
    ) {
      padOf.set(directive, previous);
      continue;
    }
    previous = undefined;
    if (directive.type !== "balance") continue;
    const open = active.get(directive.account);
    if (open === undefined || open.drawn.has(directive.amount.currency)) {
      continue;
    }
    open.drawn.add(directive.amount.currency);
    if (!selected.has(directive)) unbacked.add(open.pad);
  }
  return { unbacked, padOf };
}

/**
 * The directives a plaintext journal export writes, in stream order: the
 * ledger's transactions, balance assertions, and the pad directives those
 * assertions depend on (the loader regenerates each pad's `P` transaction,
 * so the synthetic one stays out). A pad is written only with every assertion
 * it draws on; otherwise the padding it generated is written in its place, as
 * an ordinary transaction, so the text holds what the ledger holds and has no
 * unused pad (w31-routine/213). With a `time` window the clamp's `S` opening
 * summaries are kept too: they carry every pre-window balance and cost lot,
 * without which in-window assertions and lot reductions cannot hold on load;
 * its other entries (conversions) are left out.
 *
 * `ledger` is the snapshot's own stream, so the clamp's entries are those not
 * in it. Synthetic entries were told by their flag (journal.py's P, S, T, C,
 * U, R, M), which left out every transaction written with one of those flags
 * since the API accepts them (w21/652, w21/745).
 */
export function plaintextExportDirectives(
  directives: DirectiveJson[],
  opts: { windowed: boolean; ledger: readonly DirectiveJson[] },
): DirectiveJson[] {
  const own = new Set(opts.ledger);
  const selected = new Set(directives);
  const { unbacked, padOf } = padsAndTheirPadding(opts.ledger, selected);
  const padWritten = (pad: PadDirective) =>
    selected.has(pad) && !unbacked.has(pad);
  return directives.filter((directive) => {
    if (directive.type === "balance") return true;
    if (directive.type === "pad") return padWritten(directive);
    if (directive.type !== "transaction") return false;
    if (!own.has(directive)) {
      return opts.windowed && directive.flag === FLAG_SUMMARIZE;
    }
    if (directive.flag !== FLAG_PADDING || !isGeneratedDirective(directive)) {
      return true;
    }
    const pad = padOf.get(directive);
    return pad !== undefined && !padWritten(pad);
  });
}

export type JournalResult = {
  total: number;
  data: Record<string, unknown>[];
  is_empty: boolean;
  /**
   * The window `time` names, as Fava's `TimeFilter.date_range`: its first
   * day and the day after its last; null without `time`. A caller that
   * bounds the window further can tell a bound that misses it (w31-routine/648).
   */
  date_range: IntervalWindow | null;
};

export type EntryContextResult = {
  entry: Record<string, unknown>;
  balances_before?: Record<string, string[]> | null;
  balances_after?: Record<string, string[]> | null;
  sha256sum: string;
  slice: string;
  /**
   * The feed URL when the entry comes from a managed price include (ADR 015),
   * else null. Such an entry lives in a read-only virtual file: clients offer
   * no edit, delete, or open-file action for it.
   */
  managed_source: string | null;
  /**
   * The entry hash of the source entry when this entry is a copy a plugin or a
   * pad generated from it (`amortize_over`, `forecast`, padding), else null. A
   * copy shares its source's text and checksum, so editing or deleting "it"
   * changes the source and every other copy; clients offer neither (w21/443).
   */
  generated_from: string | null;
  /**
   * The repository path of the file when this entry is a document the
   * `option "documents"` folder supplied, else null. It has no line in any
   * ledger file, so `slice` and `sha256sum` are empty and it is not edited or
   * deleted as text: its file is renamed, moved or deleted instead (w5/m15).
   */
  document_file: string | null;
};

/**
 * The file each `document*` value of the stream's entries names, for the
 * journal rows (w31-routine/389). The source a number- or date-shaped value is
 * written in is read only for such a value, as the engine read it.
 */
function documentFilesOf(
  directives: readonly DirectiveJson[],
  files: FileMap,
): Map<DirectiveJson, EntryDocumentFiles> {
  let written: WrittenMeta | undefined;
  return entryDocumentFiles(directives, (directive, key, account) =>
    (written ??= writtenMetaInSource(files))(directive, key, account),
  );
}

/**
 * Attach the source location already resolved by {@link findEntrySliceAsync}
 * onto a serialized entry-context payload. rustledger's journal serializer
 * omits `filename`/`lineno`; entry context is the one response that must
 * surface them so clients can deep-link into the originating file.
 */
export function attachResolvedSourceMeta(
  entry: Record<string, unknown>,
  location: Pick<EntrySlice, "file" | "startLine">,
): Record<string, unknown> {
  const existingMeta =
    entry.meta && typeof entry.meta === "object" && !Array.isArray(entry.meta)
      ? (entry.meta as Record<string, unknown>)
      : {};
  return {
    ...entry,
    meta: {
      ...existingMeta,
      filename: location.file,
      lineno: location.startLine + 1,
    },
  };
}

export type PlaintextJournalResult = {
  content: string;
  /** Entries the filters select, before `offset`/`limit` (w23-routine/044). */
  total: number;
  /** Whether entries remain after this page. */
  truncated: boolean;
};

/** The paging a plaintext export takes; omitted, it holds every entry. */
type PlaintextPage = { limit?: number; offset?: number };

export type AccountJournalResult = {
  items: {
    entry: Record<string, unknown>;
    change: Record<string, string>;
    balance: Record<string, string>;
  }[];
  total: number;
  account: string;
  with_children: boolean;
  /**
   * Read with `register`: the closing figure the register ends with, or
   * null when its last row already holds it (w31-routine/483).
   */
  closing?: AccountJournalClosingPublic | null;
};

/** The files a slice write rewrote, each once (w23-routine/042). */
type TouchedFiles = { files: string[] };

/** The sha of the commit a write made; absent on a preview (w23-routine/m42). */
type CommitSha = { commit?: string };

/** The affected block per file: stored replacement on update, removed slice on delete. */
type SlicePreview = Array<{ path: string; text: string }>;

/**
 * The projection check's verdict, always computed and reported — even under
 * `allowInvalid`, which suppresses only the refusal (w23-routine/161).
 */
type ReportedProjection = { validation: ProjectedLedgerErrors };

export type DeleteSliceResult = {
  message: string;
  entryHash: string;
  preview: SlicePreview;
} & TouchedFiles &
  CommitSha &
  ReportedProjection;

export type DeleteMultiSlicesResult = {
  message: string;
  deletedHashes: string[];
  preview: SlicePreview;
} & TouchedFiles &
  CommitSha &
  ReportedProjection;

export type MoveSlicesResult = {
  message: string;
  movedHashes: string[];
  /** Whether `includeFrom` gained the target's `include` line. */
  includeAdded: boolean;
  /** Each moved slice, at the path it moved from. */
  preview: SlicePreview;
} & TouchedFiles &
  CommitSha &
  ReportedProjection;

export type UpdateSliceResult = TouchedFiles &
  CommitSha &
  ReportedProjection & {
    message: string;
    /** The same as `newEntryHash`. */
    entryHash: string | null;
    preview: SlicePreview;
    newSha256sum: string;
    /** The edit leaves the file's bytes as they were: nothing was committed (w23-routine/m43). */
    unchanged: boolean;
    /**
     * The entry's public ID after the commit, re-read from the fresh
     * post-commit parse — the input `entryHash` is stale the moment the commit
     * lands, and following it up would 404 (w2/m26). Null when the engine
     * reads no entry at the replaced lines (w31-routine/636).
     */
    newEntryHash: string | null;
  };

export type JournalQueryParams = {
  account?: string;
  filter?: string;
  time?: string;
  directiveTypes?: DirectiveType[];
  transactionSubtypes?: TransactionSubtype[];
  documentSubtypes?: DocumentSubtype[];
  customSubtypes?: CustomSubtype[];
  limit?: number;
  offset?: number;
  /**
   * Attach each returned entry's source slice — `{path, lineno, text,
   * sha256sum}`, the text and checksum `getContext` returns — so a caller
   * can edit or delete N entries without N context reads (w1/m44).
   */
  includeSource?: boolean;
};

/** The most entries one journal page may carry with their source attached. */
export const MAX_SOURCE_PAGE = 200;

/**
 * The page a journal read asks for, by the OpenAPI contract every journal
 * endpoint publishes (limit an integer from 1 to 1000, offset a
 * non-negative integer — the retired Python service's FastAPI schema
 * refused the rest with 422). The reads page with
 * `items.slice(offset, offset + limit)`, so a negative limit silently drops
 * the ledger's last entries, a fraction truncates, zero answers an empty
 * page beside a nonzero total, and a negative offset reads from the
 * ledger's end. Mirrors backend-v2's GraphQL `journalPage` (w6/007) so the
 * twins refuse the same values with the same messages. `maxLimit` caps the
 * page where the endpoint caps it; without one (the plaintext export) an
 * omitted limit holds every entry.
 */
function journalPage(
  query: { limit?: number; offset?: number } | undefined,
  opts: { defaultLimit?: number; maxLimit?: number },
): { limit: number | undefined; offset: number } {
  const offset = query?.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new BadUserInputError(
      "offset must be a non-negative integer",
      "offset",
    );
  }
  const limit = query?.limit ?? opts.defaultLimit;
  if (
    limit !== undefined &&
    (!Number.isSafeInteger(limit) ||
      limit < 1 ||
      (opts.maxLimit !== undefined && limit > opts.maxLimit))
  ) {
    throw new BadUserInputError(
      opts.maxLimit === undefined
        ? "limit must be a positive integer"
        : `limit must be an integer from 1 to ${opts.maxLimit}`,
      "limit",
    );
  }
  return { limit, offset };
}

export type AccountJournalQueryParams = {
  /** Journal target account (route /account/{name}). */
  account: string;
  /**
   * Optional shared report-stream AccountFilter (URL `?account=`). Applied
   * before advanced filter, time clamp, and target running balances. Distinct
   * from `account`, which selects the series the page is about.
   */
  filter_account?: string;
  filter?: string;
  time?: string;
  directiveTypes?: DirectiveType[];
  transactionSubtypes?: TransactionSubtype[];
  documentSubtypes?: DocumentSubtype[];
  customSubtypes?: CustomSubtype[];
  limit?: number;
  offset?: number;
  /** Omitted: the ledger's `account-journal-include-children` Fava option. */
  with_children?: boolean;
  conversion?: string;
  /**
   * Read as `bea report register` reads the account (w31-routine/483): a
   * time window's opening summaries count their own legs only, and the
   * result carries `closing`. Omitted, the journal is Fava's.
   */
  register?: boolean;
};

/**
 * {@link clampDirectives} over a stream that may hold transactions the engine
 * could not book. Each one is clamped as a copy with no postings, as stock
 * keeps a sale whose booking fails, so it is in no opening balance, transfer
 * or conversion. The original then takes the copy's place, so a journal still
 * lists one dated inside the window where it falls, with the postings to fix
 * (w21/678, w31-routine/376).
 */
function clampListingUnbooked(
  directives: readonly DirectiveJson[],
  begin: string,
  end: string,
  accounts: ReportAccounts["clamp"],
): DirectiveJson[] {
  const originals = new Map<DirectiveJson, DirectiveJson>();
  const kept = directives.map((directive) => {
    if (directive.type !== "transaction" || !isUnbookedDirective(directive)) {
      return directive;
    }
    const empty: DirectiveJson = { ...directive, postings: [] };
    originals.set(empty, directive);
    return empty;
  });
  return clampDirectives(kept, begin, end, accounts).map(
    (directive) => originals.get(directive) ?? directive,
  );
}

/**
 * A time window's opening summaries without their plugs, as `bea report
 * register` reads them (w1/279, w31-routine/483). The clamp's `summarize`
 * pairs each position of the summarized account with a plug on the
 * opening-balances account, the account's leg first, so only the even legs
 * are its opening balance; counting the plugs ran an equity register through
 * amounts it never held. Only the clamp's own `S` entries, which the ledger's
 * id map does not hold: one the ledger writes itself keeps every leg.
 */
function withoutSummaryPlugs(
  directives: readonly DirectiveJson[],
  entryIds: ReadonlyMap<DirectiveJson, string>,
): DirectiveJson[] {
  return directives.map((directive) =>
    directive.type === "transaction" &&
    directive.flag === "S" &&
    !entryIds.has(directive)
      ? {
          ...directive,
          postings: directive.postings.filter((_, index) => index % 2 === 0),
        }
      : directive,
  );
}

/** Entries that declare rather than record (`bea`'s `PERIOD_DECLARATIONS`). */
const DECLARATIONS: ReadonlySet<DirectiveJson["type"]> = new Set([
  "open",
  "close",
  "commodity",
  "custom",
  "query",
]);

/**
 * The register's as-of date (w31-routine/483): a window's last day, the day
 * the trial balance values a window at; without one, the ledger's last dated
 * fact, declarations aside, where `bea`'s report period ends. Every price is
 * on or before that day, so it values at the latest quote, as the trial
 * balance does without a window.
 */
function registerAsOf(
  directives: readonly DirectiveJson[],
  time: string | undefined,
  fiscalYearEnd: FiscalYearEndOption | undefined,
): string | undefined {
  if (time) return windowEndInclusive(parseDateRange(time, fiscalYearEnd));
  let last: string | undefined;
  for (const directive of directives) {
    if (DECLARATIONS.has(directive.type)) continue;
    if (last === undefined || directive.date > last) last = directive.date;
  }
  return last;
}

/**
 * The row a register closes with (w31-routine/483): the holdings after the
 * last listed row, valued at the as-of date, when a quote moved them after
 * it. Its last row is then the trial balance's figure, as `bea report
 * register`'s closing row is (w22/m3/t002).
 */
function registerClosing(
  journal: AccountJournal,
  last: Record<string, string> | undefined,
  date: string | undefined,
): AccountJournalClosingPublic | null {
  if (last === undefined || date === undefined) return null;
  const balance = journal.closing(date, last);
  return balance === null ? null : { date, balance };
}

export class LedgerJournalService {
  constructor(
    private readonly giteaClientFactory: IGiteaClientFactory,
    private readonly cacheHelper: CacheHelper,
    /** The request's plan-limit exemption, applied to every commit. */
    private readonly ledgerLimits: LedgerLimitOptions = {},
  ) {}

  private async loadSnapshot(
    {
      files,
      entryPoint,
      repoPaths,
      managedPricePaths,
    }: LoadedLedgerWithManagedPrices,
    filter?: string,
    includeSourceDetails = false,
  ) {
    const snapshot = await buildLedgerSnapshot(
      files,
      entryPoint,
      repoPaths,
      filter,
      includeSourceDetails,
    );
    // The file map rides along, so a read that also needs source text
    // (`includeSource`) slices the same revision it parsed (w1/m44).
    return {
      ...snapshot,
      files,
      entryPoint,
      managedPricePaths,
    };
  }

  /** Load the ledger's raw FileMap + entry point from Gitea (source-slice needs the text). */
  private async loadFileMap(
    ledgerId: string,
    userId: string | undefined,
    ref?: string,
  ): Promise<LoadedLedgerWithManagedPrices> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    return loadCachedFileMapForRepo(
      client as GiteaCommitClient,
      this.cacheHelper,
      ledgerOwner,
      ledgerName,
      { ref },
    );
  }

  /** The ledger a slice write names its entries on ({@link SliceWriteBase}). */
  private async loadNamedOn(params: {
    ledgerId: string;
    userId: string;
    base?: SliceWriteBase;
  }): Promise<LoadedLedgerWithManagedPrices> {
    const { ledgerId, userId, base } = params;
    try {
      return await this.loadFileMap(ledgerId, userId, base);
    } catch (error) {
      // A rewritten history no longer holds the commit, nor so the entry.
      if (
        base !== undefined &&
        (error instanceof NotFoundError || isGiteaNotFound(error))
      ) {
        throw new ConflictError("Entry", STALE_TARGET);
      }
      throw error;
    }
  }

  /**
   * The ledger a slice write changes: the latest, or, when a preview on a
   * `base` finds the commit that already made the change, the one that commit
   * was made on, so the write is worked out again exactly as it landed.
   */
  private async loadChangedBy(
    params: {
      ledgerId: string;
      userId: string;
      dryRun?: boolean;
      base?: SliceWriteBase;
    },
    namedOn: LoadedLedgerWithManagedPrices,
    transforms: ReadonlyMap<string, LedgerFileTransform>,
  ): Promise<SliceWriteLedgers> {
    const { ledgerId, userId, dryRun, base } = params;
    if (base === undefined) return { loaded: namedOn };
    if (dryRun) {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const client = await this.giteaClientFactory.getPublicApiClient(
        ledgerId,
        userId,
      );
      const made = await findCommitOfChange(
        client,
        ledgerOwner,
        ledgerName,
        transforms,
        base,
      );
      if (made) {
        return {
          loaded: await this.loadFileMap(ledgerId, userId, made.parent),
          landed: made.commit,
        };
      }
    }
    const latest = await this.loadFileMap(ledgerId, userId);
    return { loaded: latest.ref === namedOn.ref ? namedOn : latest };
  }

  /**
   * Locate an entry's source span for a write, validating a caller-supplied
   * sha256. Every writer goes through here, so a slice inside a managed price
   * feed (a virtual, read-only file) is refused in one place.
   */
  private async locateSlice(
    files: FileMap,
    entryPoint: string,
    managedPricePaths: readonly string[],
    target: WriteTarget,
    sha256sum: string,
    fence: LocationFence,
  ): Promise<EntrySlice> {
    const [found] = await this.locateSlices(
      files,
      entryPoint,
      managedPricePaths,
      [{ target, sha256sum }],
      fence,
    );
    return found;
  }

  /**
   * {@link locateSlice} for a batch, from one parse: refused in order, all or
   * nothing. Locating each in turn re-parsed the ledger per entry, so a
   * 1,000-entry delete took 90 s and committed after its caller was told to
   * retry (w1/237).
   *
   * An entry a re-run no longer finds was there for the first attempt: a
   * concurrent write changed it, the same `CONFLICT` the commit's
   * re-location gives (w31-routine/131).
   */
  private async locateSlices(
    files: FileMap,
    entryPoint: string,
    managedPricePaths: readonly string[],
    requests: readonly { target: WriteTarget; sha256sum: string }[],
    fence: LocationFence,
  ): Promise<EntrySlice[]> {
    const found = await findEntrySlicesAsync(
      files,
      entryPoint,
      requests.map((request) => request.target.id),
    );
    return requests.map(({ target, sha256sum }, index) => {
      const slice = found[index];
      if (!slice) {
        if (fence.rerun) throw new ConflictError("Entry", STALE_TARGET);
        throw target.missing();
      }
      assertNotManagedPricePath(slice.file, managedPricePaths);
      if (slice.sha256 !== sha256sum) {
        throw new ConflictError("Entry", STALE_TARGET);
      }
      return slice;
    });
  }

  /**
   * Resolve a journal ID through any TS-plugin rewrite to its source block ID,
   * refusing one with no block ({@link writableSourceIds}).
   */
  private async resolveSourceEntryId(
    files: FileMap,
    entryPoint: string,
    repoPaths: string[],
    entryHash: string,
  ): Promise<WriteTarget> {
    const snapshot = await parseLedgerFiles(files, entryPoint, { repoPaths });
    const [target] = writableSourceIds(snapshot.directives, [entryHash]);
    return target;
  }

  /**
   * Check a source-slice write's projection against the loaded files, and
   * refuse it when it would leave the ledger with bean-check errors it did
   * not have, as structured adds are refused (w0/m2, w21/m1). The transforms
   * run over the loaded files, so nothing is committed; the commit lands them
   * only on that same content, and a write that another write overtakes runs
   * again from its load (w31-routine/131). Errors the ledger already had never block.
   * The check always runs: `allowInvalid` suppresses only the refusal, and
   * the projection is reported on the response (w23-routine/161).
   *
   * Given where the transforms edited each file (the lines a delete cuts,
   * an edit replaces, an include goes in), a refusal or a `dryRun` names each
   * new error at its line in the file as it stands, since neither commits
   * (w5/1202, w31-routine/101, w31-routine/116). A committed write reports the line after
   * the edit, where the error now lives.
   *
   * Given the lines a move carries to another file (`moved`), an error the
   * ledger had inside them is the same error in that file (w31-routine/126).
   *
   * A budget the write orphans is a new error too, at its line: bean-check
   * never reads a `custom "budget"` account, so dropping the only `open` it
   * relies on read as clean (w31-routine/170, {@link orphanedBudgets}).
   *
   * So is a posting an edit leaves with no lot named, where its account holds
   * any, with no date for a lot that the entry moves, with a gain that no
   * posting takes, with a lot that its account does not hold, or with a lot
   * dated after the entry, a balance that only a pad makes hold on its
   * closing day or without its sign, a posting priced in its own currency,
   * one with no amount that is rounded cents off, and a price that cannot be
   * right beside its day's, unless the entry had it already (w31-routine/797,
   * w31-routine/799 to w31-routine/802, w31-routine/809 to w31-routine/811,
   * w1/549, {@link withEntryErrors}). And so is an entry the write does not
   * touch that it takes the lot from, as a sale below a purchase that is
   * deleted (w31-routine/803), or a balance that it leaves to its pad, as one
   * on the day that spending is re-dated to (w31-routine/804).
   */
  private async projectWriteErrors(
    loaded: LoadedLedgerWithManagedPrices,
    transforms: Map<string, LedgerFileTransform>,
    action: LedgerWriteAction,
    {
      allowInvalid,
      dryRun,
      onProjected,
    }: {
      allowInvalid?: boolean;
      dryRun?: boolean;
      onProjected?: (files: FileMap) => void;
    },
    edits?: LineEdits,
    moved?: readonly MovedLines[],
  ): Promise<ProjectedLedgerErrors> {
    const { files, entryPoint, repoPaths } = loaded;
    const projected = await projectFiles(files, transforms);
    onProjected?.(projected);
    const errorsOf = async (fileMap: FileMap) =>
      toBeancountErrorsPublic(
        (await parseLedgerFiles(fileMap, entryPoint, { repoPaths })).errors,
      );
    const after = await errorsOf(projected);
    // Only an edit rewrites an entry: one that is moved stays as it is.
    const rewritten = action === "update" ? [...(edits ?? [])] : [];
    const linesOf = (count: (edit: LineEdit) => number) =>
      rewritten.flatMap(([file, ranges]) =>
        ranges.map((edit) => ({
          file,
          startLine: edit.start,
          lineCount: count(edit),
        })),
      );
    const checked = await projectNewLedgerErrors(
      await withEntryErrors(
        after,
        { files: projected, entryPoint, repoPaths },
        linesOf(({ lines }) => lines),
        {
          ledger: { files, entryPoint, repoPaths },
          lines: linesOf(({ start, end }) => end - start),
        },
      ),
      () => errorsOf(files),
      moved,
    );
    const orphaned = orphanedBudgets(
      files,
      projected,
      entryPoint,
      transforms.keys(),
    );
    const projection: ProjectedLedgerErrors =
      orphaned.length === 0
        ? checked
        : {
            errorsBefore: checked.errorsBefore,
            errorsAfter: checked.errorsAfter + orphaned.length,
            newErrors: [...checked.newErrors, ...orphaned],
          };
    if (!allowInvalid) refuseProjectedErrors(projection, action, edits);
    return dryRun && edits ? atLinesBeforeEdits(projection, edits) : projection;
  }

  /**
   * Commit source-slice edits (delete/replace) with optimistic-concurrency
   * safety, onto exactly the content `loaded` holds for each file: the
   * content {@link projectWriteErrors} checked. A file another write changed
   * since is a {@link LostWriteRaceError}, which {@link rerunLostRace} answers
   * by running the whole write again. Re-applying the edit to the fresh
   * content committed a change bean-check never saw (w31-routine/131).
   */
  private async commitTransforms(
    ledgerId: string,
    userId: string,
    loaded: LoadedLedgerWithManagedPrices,
    transforms: Map<string, LedgerFileTransform>,
    message: string,
  ): Promise<CommitSha> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    return commitLedgerFiles(
      client as unknown as GiteaFileCommitClient,
      ledgerOwner,
      ledgerName,
      transforms,
      message,
      {
        ledgerLimits: this.ledgerLimits,
        checked: new Map(
          [...transforms.keys()].map((path) => [
            path,
            loaded.files[path] ?? null,
          ]),
        ),
      },
    );
  }

  /**
   * Run a source-slice write, and run it again from its load when another
   * write changes a file it touches before it commits (w31-routine/131). Each attempt
   * loads the ledger, locates the entries, checks the projection, and
   * commits onto exactly the content it checked, so a refusal and the
   * reported projection apply to the ledger the write lands on. The fence
   * keeps every attempt on the blocks the first one found (w23-routine/m1). A dry
   * run commits nothing, so it never loses a race.
   */
  private async rerunLostRace<T>(
    write: (fence: LocationFence) => Promise<T>,
  ): Promise<T> {
    const fence = new LocationFence();
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await write(fence);
      } catch (error) {
        if (!(error instanceof LostWriteRaceError)) throw error;
        if (attempt >= SOURCE_WRITE_ATTEMPTS) {
          throw new ConflictError("Ledger", SOURCE_WRITE_RACE_LOST);
        }
        log.info("source-slice write lost a race; running it again", {
          attempt,
          reason: error.message,
        });
      }
    }
  }

  /**
   * Apply Fava `get_filtered`: the report-stream account filter, then the
   * advanced filter, then — when `time` is set — CLAMP the stream (Fava's
   * TimeFilter runs `summarize.clamp_opt`, synthesizing the opening-balance /
   * retained-earnings / conversion entries) rather than plain-truncating, so
   * the account journal's running balance starts from the pre-window opening
   * balance. Both journals read through here, so a transaction that failed
   * booking is in neither one's opening balance (w31-routine/376). Maps a bad
   * `time`/`filter` to a 400. `window` is the range `time` names.
   */
  private async clampForJournal(
    directives: DirectiveJson[],
    opts: {
      account?: string;
      filter?: string;
      time?: string;
      fiscalYearEnd?: FiscalYearEndOption;
      clamp: ReportAccounts["clamp"];
    },
  ): Promise<{ directives: DirectiveJson[]; window?: IntervalWindow }> {
    try {
      const filtered = await filterDirectivesAsync(directives, {
        account: opts.account,
        filter: opts.filter,
      });
      if (!opts.time) return { directives: filtered };
      const window = parseDateRange(opts.time, opts.fiscalYearEnd);
      return {
        directives: clampListingUnbooked(
          filtered,
          window.begin,
          window.end,
          opts.clamp,
        ),
        window,
      };
    } catch (error) {
      if (
        error instanceof TimeFilterParseError ||
        error instanceof AdvancedFilterParseError
      ) {
        throw new BadUserInputError(error.message);
      }
      throw error;
    }
  }

  /**
   * Serialize a directive, stamping its occurrence-disambiguated entry ID (so
   * two identical entries get distinct IDs — {@link buildEntryIdMap}). Falls
   * back to the bare content hash for a directive absent from the id map (e.g. a
   * synthetic clamp entry), which is never a user-editable duplicate.
   */
  private serialize(
    directive: DirectiveJson,
    entryId: string,
    balanceDiffs?: ReadonlyMap<DirectiveJson, JournalAmountPublic>,
    documentFiles?: ReadonlyMap<DirectiveJson, EntryDocumentFiles>,
  ): JournalItem {
    return {
      ...serializeDirective(directive, balanceDiffs, documentFiles),
      entry_hash: entryId,
    };
  }

  async getJournal(params: {
    ledgerId: string;
    userId: string | undefined;
    query?: JournalQueryParams;
  }): Promise<JournalResult> {
    const { ledgerId, userId, query } = params;
    if (query?.includeSource && (query.limit ?? 20) > MAX_SOURCE_PAGE) {
      throw new BadUserInputError(
        `include_source returns at most ${MAX_SOURCE_PAGE} entries per page; ask for limit ${MAX_SOURCE_PAGE} or fewer and page with offset.`,
      );
    }
    const { limit: pageLimit, offset: pageOffset } = journalPage(query, {
      defaultLimit: 20,
      maxLimit: 1000,
    });
    const snapshot = await this.loadSnapshot(
      await this.loadFileMap(ledgerId, userId),
      query?.filter,
    );

    // Assign occurrence-disambiguated entry IDs over the FULL unfiltered stream
    // (the same stream `getContext`/`findEntrySliceAsync` resolve against), so a
    // duplicate's ID is stable regardless of how the journal is filtered/paged.
    const entryIds = buildEntryIdMap(snapshot.directives);
    // A failed assertion's difference, from the validator (w21/087).
    const balanceDiffs = failedBalanceDiffs(
      snapshot.directives,
      snapshot.errors,
    );
    const documentFiles = documentFilesOf(snapshot.directives, snapshot.files);

    const { directives: filtered, window } = await this.clampForJournal(
      snapshot.directives,
      {
        account: query?.account || undefined,
        filter: query?.filter || undefined,
        time: query?.time || undefined,
        fiscalYearEnd: snapshot.fiscalYearEnd,
        clamp: snapshot.reportAccounts.clamp,
      },
    );

    // Drop the time clamp's conversion ("C") and summarize ("S") transactions,
    // reverse (newest first), then serialize — mirrors journal.py get_journal.
    // Only the clamp's own: they are absent from the ledger's id map, where an
    // entry written with flag S or C is not, and it was missing (w21/745).
    // The clamp also carries each pair's last price from before the window to
    // value it; Fava's journal lists no price, so the listing keeps only the
    // window's own (w31-routine/629).
    let items: JournalItem[] = filtered
      .filter(
        (d) =>
          !(
            (d.type === "transaction" &&
              (d.flag === "C" || d.flag === "S") &&
              !entryIds.has(d)) ||
            (d.type === "price" &&
              window !== undefined &&
              d.date < window.begin)
          ),
      )
      .reverse()
      .map((d) =>
        this.serialize(
          d,
          entryIds.get(d) ?? hashEntry(d),
          balanceDiffs,
          documentFiles,
        ),
      );

    items = items.filter((item) =>
      matchesJournalDisplayFilters(item, query ?? {}),
    );

    const total = items.length;
    const page = items.slice(pageOffset, pageOffset + (pageLimit ?? 20));
    return {
      total,
      data: (query?.includeSource
        ? await this.withSource(snapshot, page)
        : page) as unknown as Record<string, unknown>[],
      // Result-level, not ledger-level: a filter matching nothing on a
      // non-empty ledger answers total 0 with is_empty true, while an
      // out-of-range page over matches elsewhere keeps total and reports
      // false (w23-routine/111).
      is_empty: total === 0,
      date_range: window ?? null,
    };
  }

  /**
   * The page with each entry's source slice, by the rule the source-slice
   * writers use: a journal ID resolves through any TS-plugin rewrite to its
   * source block (`sourceEntryIds`), so a rewritten entry has the source its
   * edit would take. A plugin's or a pad's copy and a managed price include's
   * read-only line get `null`, as `getContext` offers them no edit (w21/443,
   * ADR 015). One batch over the snapshot's own file map (w1/237).
   */
  private async withSource(
    snapshot: Awaited<ReturnType<LedgerJournalService["loadSnapshot"]>>,
    page: JournalItem[],
  ) {
    if (page.length === 0) return [];
    const publicIds = buildEntryIdMap(snapshot.directives);
    const copies = new Set(
      snapshot.directives
        .filter((directive) => isGeneratedDirective(directive))
        .map((directive) => publicIds.get(directive)),
    );
    const sourceIds = sourceEntryIds(snapshot.directives);
    const lookups = page
      .map((item) => String(item.entry_hash))
      .filter((id) => !copies.has(id));
    const found = await findEntrySlicesAsync(
      snapshot.files,
      snapshot.entryPoint,
      lookups.map((id) => sourceIds.get(id) ?? id),
    );
    const slices = new Map(lookups.map((id, index) => [id, found[index]]));
    return page.map((item) => {
      const slice = slices.get(String(item.entry_hash));
      return {
        ...item,
        source:
          slice && !snapshot.managedPricePaths.includes(slice.file)
            ? {
                path: slice.file,
                lineno: slice.startLine + 1, // 1-based
                text: slice.slice,
                sha256sum: slice.sha256,
              }
            : null,
      };
    });
  }

  async getContext(params: {
    ledgerId: string;
    userId: string | undefined;
    entryHash: string;
  }): Promise<EntryContextResult> {
    const { ledgerId, userId, entryHash } = params;
    const { files, entryPoint, repoPaths, managedPrices } =
      await this.loadFileMap(ledgerId, userId);
    const { directives, errors } = await parseLedgerFiles(files, entryPoint, {
      repoPaths,
    });
    const entryIds = buildEntryIdMap(directives);
    const directive = directives.find(
      (item) => entryIds.get(item) === entryHash,
    );
    const sourceEntryHash =
      directive === undefined
        ? entryHash
        : (getDirectiveSourceId(directive) ?? entryHash);
    const serialize = (found: DirectiveJson) =>
      this.serialize(
        found,
        entryHash,
        failedBalanceDiffs(directives, errors),
        documentFilesOf(directives, files),
      ) as unknown as Record<string, unknown>;

    // A document the documents folder supplied has no text to look for, and
    // moves no balance: it opens with its file instead of a slice (w5/m15).
    const documentFile =
      directive === undefined ? null : discoveredDocumentFile(directive);
    if (directive !== undefined && documentFile !== null) {
      return {
        entry: serialize(directive),
        balances_before: null,
        balances_after: null,
        sha256sum: "",
        slice: "",
        managed_source: null,
        generated_from: null,
        document_file: documentFile,
      };
    }

    const balances = entryBalances(directives, entryHash);
    let found = await findEntrySliceAsync(files, entryPoint, sourceEntryHash);
    let generatedFrom =
      directive !== undefined && isGeneratedDirective(directive)
        ? sourceEntryHash
        : null;
    if (!found) {
      if (directive === undefined) throw new NotFoundError("Entry", entryHash);
      // The journal lists it with no text of its own: an entry one of
      // Beancount's plugins adds opens on the text of the entry it comes
      // from, as a copy does (w31-routine/440).
      const origin = await pluginEntryOrigin(
        files,
        entryPoint,
        directives,
        entryIds,
        directive,
      );
      if (origin === null) {
        // None to show: it opens with no text, as Fava opens a generated
        // entry, and an edit or delete of it is refused.
        return {
          entry: serialize(directive),
          balances_before: balances?.before ?? null,
          balances_after: balances?.after ?? null,
          sha256sum: "",
          slice: "",
          managed_source: null,
          generated_from: null,
          document_file: null,
        };
      }
      found = origin.slice;
      generatedFrom = origin.hash;
    }
    return {
      entry: attachResolvedSourceMeta(
        directive ? serialize(directive) : {},
        found,
      ),
      balances_before: balances?.before ?? null,
      balances_after: balances?.after ?? null,
      sha256sum: found.sha256,
      slice: found.slice,
      managed_source: managedPriceSourceFor(found.file, managedPrices),
      generated_from: generatedFrom,
      document_file: null,
    };
  }

  async plaintextJournal(params: {
    ledgerId: string;
    userId: string | undefined;
    query?: {
      account?: string;
      filter?: string;
      time?: string;
    } & PlaintextPage;
  }): Promise<PlaintextJournalResult> {
    const { ledgerId, userId, query } = params;
    const { limit, offset } = journalPage(query, {});
    const ledger = await this.loadFileMap(ledgerId, userId);
    const rootPlan = plaintextJournalRoots(ledger.files, ledger.entryPoint);
    const snapshot = await this.loadSnapshot(
      ledger,
      query?.filter,
      rootPlan.needsSource,
    );
    const { directives: filtered } = await this.clampForJournal(
      snapshot.directives,
      {
        account: query?.account || undefined,
        filter: query?.filter || undefined,
        time: query?.time || undefined,
        fiscalYearEnd: snapshot.fiscalYearEnd,
        clamp: snapshot.reportAccounts.clamp,
      },
    );

    // The parsed title is a raw string that may itself contain quotes (escaped
    // quotes are legal beancount syntax); re-escape it so the emitted option
    // directive stays parseable instead of producing an invalid export.
    const title = (snapshot.options.title ?? "Journal Export")
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');
    const roots = snapshot.reportAccounts.roots;
    const originalRoots = {
      name_assets: roots.assets,
      name_liabilities: roots.liabilities,
      name_equity: roots.equity,
      name_income: roots.income,
      name_expenses: roots.expenses,
    };
    const originalRootLines = rootOptionLines(originalRoots);
    let content = ";; -*- mode: org; mode: beancount; -*-\n\n";
    content += `option "title" "${title} - Journal Export"\n\n`;
    for (const currency of snapshot.options.operating_currencies) {
      content += `option "operating_currency" "${currency}"\n`;
    }
    // Emit the ledger's ACTUAL root-account names (recovered from the source,
    // since the WASM doesn't surface `name_*` overrides). Hardcoding the
    // beancount defaults would make a ledger that renames a root — e.g.
    // `option "name_assets" "Actif"` — export an INVALID file where every
    // `Actif:*` posting fails validation (E1005) on re-parse.
    content += `\n${originalRootLines}`;
    // The tolerance and booking options too, and the `open` of each account
    // that names its own booking method, since `auto_accounts` opens the rest
    // with the default: without them a ledger that checks clean exported text
    // that does not balance or book (w31-routine/175). They lead every page.
    for (const line of validityOptionLines(
      snapshot.files[snapshot.entryPoint],
    )) {
      content += `${line}\n`;
    }
    content += 'plugin "beancount.plugins.auto_accounts"\n\n';
    // The engine's parse turns a number or a date in metadata into text, so
    // the source says which of those values it quoted: `invoice: "00123"`
    // was written `invoice: 00123`, the number 123, and `"0000-00-00"`
    // failed the export's bean-check (w31-routine/257).
    const quotedMeta = quotedMetaInSource(snapshot.files, snapshot.entryPoint);
    const textOf = (directive: DirectiveJson) =>
      directiveToText(directive, {
        quotedInSource:
          quotedMeta &&
          ((key, value) => quotedMeta(directive.date, key, value)),
      });
    let activeRoots = originalRoots;
    let switchedRoots = false;
    const append = (directive: DirectiveJson) => {
      const needed = rootPlan.forDirective(directive, originalRoots);
      const switches = rootOptionLines(needed, activeRoots);
      if (switches) {
        content += `${switches}\n`;
        activeRoots = needed;
        switchedRoots = true;
      }
      content += textOf(directive);
    };
    const bookingOpens = snapshot.directives.filter(
      (directive) => directive.type === "open" && directive.booking,
    );
    for (const open of bookingOpens) append(open);
    if (bookingOpens.length > 0) content += "\n";

    const exported = plaintextExportDirectives(filtered, {
      windowed: Boolean(query?.time),
      ledger: snapshot.directives,
    });
    // Every page keeps the option header, so each one parses on its own; the
    // whole ledger in one read was a context blowup for agents (w23-routine/044).
    // Nothing carries the balances from before a later page, so its
    // assertions and lot reductions validate only across the whole export
    // (w1/232); a time window keeps its opening summaries for that.
    const page =
      limit === undefined
        ? exported.slice(offset)
        : exported.slice(offset, offset + limit);
    for (const directive of page) {
      append(directive);
      content += "\n";
    }
    // The parser uses the roots in force at each entry, while booking and
    // reports use the entry file's final options after the whole file is read.
    if (switchedRoots) content += originalRootLines;

    return {
      content,
      total: exported.length,
      truncated: offset + page.length < exported.length,
    };
  }

  async getAccountJournal(params: {
    ledgerId: string;
    userId: string | undefined;
    query: AccountJournalQueryParams;
  }): Promise<AccountJournalResult> {
    const { ledgerId, userId, query } = params;
    const { limit: pageLimit, offset: pageOffset } = journalPage(query, {
      defaultLimit: 20,
      maxLimit: 1000,
    });
    const conversion = query.conversion || "at_cost";

    const snapshot = await this.loadSnapshot(
      await this.loadFileMap(ledgerId, userId),
      query.filter,
    );
    // Omitted, the ledger's own `account-journal-include-children` Fava
    // option decides, as in Fava's account report (`true` when unset); an
    // explicit value still wins (w31-routine/426).
    const withChildren =
      query.with_children ??
      parseFavaOptions(snapshot.directives).account_journal_include_children;
    // An explicit conversion is held to the statements' rule (w23-routine/156): a
    // typo, a case variant or a currency the ledger never names was ignored
    // and answered the units view as if it had been honoured (w1/204).
    if (query.conversion) {
      resolveConversion(
        query.conversion,
        snapshot.directives,
        snapshot.options.operating_currencies ?? [],
        collectLedgerCommodities(snapshot.directives),
      );
    }
    // Occurrence-disambiguated IDs over the full stream (as in getJournal), so
    // the account view's edit/delete links target the right duplicate.
    const entryIds = buildEntryIdMap(snapshot.directives);
    const balanceDiffs = failedBalanceDiffs(
      snapshot.directives,
      snapshot.errors,
    );
    const documentFiles = documentFilesOf(snapshot.directives, snapshot.files);
    // Clamp (not truncate) on `time` so the running balance carries the opening
    // balance into the window; honors the ledger's fiscal-year-end + clamp
    // account names. Target-account selection stays in accountJournalItems,
    // so the whole stream is clamped here.
    const { directives: filtered } = await this.clampForJournal(
      snapshot.directives,
      {
        account: query.filter_account || undefined,
        filter: query.filter || undefined,
        time: query.time || undefined,
        fiscalYearEnd: snapshot.fiscalYearEnd,
        clamp: snapshot.reportAccounts.clamp,
      },
    );
    // Value/currency conversions use the FULL ledger's price map (fava values
    // against `ledger.prices`, not the filtered/clamped stream).
    const prices =
      conversion !== "units" &&
      conversion !== "units_by_cost" &&
      conversion !== "at_cost"
        ? buildScaledPriceMap(snapshot.directives)
        : undefined;
    // account_journal returns chronological; reverse for newest-first display.
    // Serialize and apply display selectors before total/offset/limit so paging
    // and counts match the selected rows while change/balance retain the
    // unfiltered running-balance values for each kept row.
    const { income, expenses } = snapshot.reportAccounts.roots;
    // `bea report register`'s rules apply to the register alone; the account
    // journal stays Fava's (w31-routine/483).
    const register = query.register === true;
    const journal = accountJournal(
      register ? withoutSummaryPlugs(filtered, entryIds) : filtered,
      query.account,
      { withChildren, conversion, prices, flowRoots: [income, expenses] },
    );
    const items = journal.items
      .reverse()
      .map((row) => ({
        entry: this.serialize(
          row.entry,
          entryIds.get(row.entry) ?? hashEntry(row.entry),
          balanceDiffs,
          documentFiles,
        ),
        change: row.change,
        balance: row.balance,
      }))
      .filter((row) => matchesJournalDisplayFilters(row.entry, query));
    const total = items.length;
    return {
      items: items
        .slice(pageOffset, pageOffset + (pageLimit ?? 20))
        .map((row) => ({
          entry: row.entry as unknown as Record<string, unknown>,
          change: row.change,
          balance: row.balance,
        })),
      total,
      account: query.account,
      with_children: withChildren,
      ...(register && {
        closing: registerClosing(
          journal,
          items[0]?.balance,
          registerAsOf(snapshot.directives, query.time, snapshot.fiscalYearEnd),
        ),
      }),
    };
  }

  async deleteSourceSlice(params: {
    ledgerId: string;
    userId: string;
    entryHash: string;
    sha256sum: string;
    /** Commit even when the delete adds bean-check errors. */
    allowInvalid?: boolean;
    /** Run every check and commit nothing. */
    dryRun?: boolean;
    base?: SliceWriteBase;
  }): Promise<DeleteSliceResult> {
    return this.rerunLostRace((fence) =>
      this.deleteSourceSliceOnce(params, fence),
    );
  }

  private async deleteSourceSliceOnce(
    params: Parameters<LedgerJournalService["deleteSourceSlice"]>[0],
    fence: LocationFence,
  ): Promise<DeleteSliceResult> {
    const { ledgerId, userId, entryHash, sha256sum, allowInvalid, dryRun } =
      params;
    const namedOn = await this.loadNamedOn(params);
    const { files, entryPoint, repoPaths, managedPricePaths } = namedOn;
    const source = await this.resolveSourceEntryId(
      files,
      entryPoint,
      repoPaths,
      entryHash,
    );

    // Locate on the loaded snapshot to find WHICH file the entry is in (and
    // fast-fail if it changed since the client loaded it); the commit lands
    // the delete on that same content.
    const found = await this.locateSlice(
      files,
      entryPoint,
      managedPricePaths,
      source,
      sha256sum,
      fence,
    );
    const target = sliceTarget(
      files,
      found,
      parseEntryId(source.id).base,
      sha256sum,
    );
    fence.hold([{ file: found.file, matchCount: target.matchCount }]);
    const edits: LineEdits = new Map();
    const transforms = new Map([
      [found.file, makeDeleteTransform(found.file, [target], edits)],
    ]);
    const { loaded, landed } = await this.loadChangedBy(
      params,
      namedOn,
      transforms,
    );
    const preview = dryRun && !landed;
    const validation = await this.projectWriteErrors(
      loaded,
      transforms,
      "delete",
      { allowInvalid: allowInvalid || landed !== undefined, dryRun: preview },
      edits,
    );
    let commit: CommitSha = landed ? { commit: landed } : {};
    if (!dryRun) {
      commit = await this.commitTransforms(
        ledgerId,
        userId,
        loaded,
        transforms,
        entryCommitMessage("Delete", found.slice),
      );
    }
    return {
      message: preview
        ? "Would delete the entry"
        : "Entry deleted successfully",
      entryHash,
      files: [found.file],
      preview: [{ path: found.file, text: found.slice }],
      validation,
      ...commit,
    };
  }

  async deleteMultiSourceSlices(params: {
    ledgerId: string;
    userId: string;
    entries: { entryHash: string; sha256sum: string }[];
    /** Commit even when the deletes add bean-check errors. */
    allowInvalid?: boolean;
    /** Run every check and commit nothing. */
    dryRun?: boolean;
    base?: SliceWriteBase;
  }): Promise<DeleteMultiSlicesResult> {
    if (params.entries.length === 0) {
      throw new BadUserInputError(
        "entries must name at least one entry",
        "entries",
      );
    }
    return this.rerunLostRace((fence) =>
      this.deleteMultiSourceSlicesOnce(params, fence),
    );
  }

  private async deleteMultiSourceSlicesOnce(
    params: Parameters<LedgerJournalService["deleteMultiSourceSlices"]>[0],
    fence: LocationFence,
  ): Promise<DeleteMultiSlicesResult> {
    const { ledgerId, userId, entries, allowInvalid, dryRun } = params;
    const namedOn = await this.loadNamedOn(params);
    const edits: LineEdits = new Map();
    const { removed, transforms } = await this.planSliceRemoval(
      namedOn,
      entries,
      fence,
      edits,
    );
    const deletedHashes = removed.map(({ hash }) => hash);

    const { loaded, landed } = await this.loadChangedBy(
      params,
      namedOn,
      transforms,
    );
    const preview = dryRun && !landed;
    const validation = await this.projectWriteErrors(
      loaded,
      transforms,
      "delete",
      { allowInvalid: allowInvalid || landed !== undefined, dryRun: preview },
      edits,
    );
    let commit: CommitSha = landed ? { commit: landed } : {};
    if (!dryRun) {
      commit = await this.commitTransforms(
        ledgerId,
        userId,
        loaded,
        transforms,
        "Delete entries",
      );
    }
    return {
      // "1 entries" read wrong in every preview of a single delete (w1/226).
      message: preview
        ? `Would delete ${entryCount(deletedHashes.length)}`
        : `Deleted ${entryCount(deletedHashes.length)} successfully`,
      deletedHashes,
      files: [...transforms.keys()],
      preview: removed.map(({ slice }) => ({
        path: slice.file,
        text: slice.slice,
      })),
      validation,
      ...commit,
    };
  }

  /**
   * Remove entries' source blocks, as the batch delete and the move both do:
   * resolve each hash through any plugin rewrite, locate and checksum every
   * slice on one snapshot (all-or-nothing, fast-failing on a stale load), and
   * build one re-locating delete transform per file.
   *
   * Pairs are de-duplicated by resolved identity first: a double-submitted
   * {entryHash, sha256sum} resolves to the same block, and applying the same
   * line-range deletion twice (bottom-to-top) would delete whatever content
   * shifted into the range on the second pass. Each file's transform then
   * re-locates and deletes bottom-to-top against fresh content.
   */
  private async planSliceRemoval(
    loaded: LoadedLedgerWithManagedPrices,
    entries: readonly { entryHash: string; sha256sum: string }[],
    fence: LocationFence,
    edits?: LineEdits,
  ): Promise<{
    /** Each removed entry once, as the caller named it, in request order. */
    removed: { hash: string; slice: EntrySlice }[];
    transforms: Map<string, LedgerFileTransform>;
  }> {
    const { files, entryPoint, repoPaths, managedPricePaths } = loaded;
    const snapshot = await parseLedgerFiles(files, entryPoint, { repoPaths });
    const sources = writableSourceIds(
      snapshot.directives,
      entries.map((entry) => entry.entryHash),
    );
    const located = await this.locateSlices(
      files,
      entryPoint,
      managedPricePaths,
      entries.map((entry, index) => ({
        target: sources[index],
        sha256sum: entry.sha256sum,
      })),
      fence,
    );
    const indexes = new Map<string, ReturnType<typeof indexDatedBlocks>>();
    const targets = located.map((slice, index) =>
      sliceTarget(
        files,
        slice,
        parseEntryId(sources[index].id).base,
        entries[index].sha256sum,
        indexes,
      ),
    );
    fence.hold(
      located.map((slice, index) => ({
        file: slice.file,
        matchCount: targets[index].matchCount,
      })),
    );
    const byFile = new Map<string, SliceTarget[]>();
    const seen = new Set<string>();
    const removed: { hash: string; slice: EntrySlice }[] = [];
    located.forEach((slice, index) => {
      const identity = `${slice.file}\u0000${slice.sha256}\u0000${slice.localOccurrence}`;
      if (seen.has(identity)) return;
      seen.add(identity);
      removed.push({ hash: entries[index].entryHash, slice });
      const target = targets[index];
      const list = byFile.get(slice.file);
      if (list) list.push(target);
      else byFile.set(slice.file, [target]);
    });
    return {
      removed,
      transforms: new Map(
        [...byFile.entries()].map(
          ([file, targets]) =>
            [file, makeDeleteTransform(file, targets, edits)] as const,
        ),
      ),
    };
  }

  /**
   * Move entries into another file in one commit (w1/m45; contract in
   * `.pm/w1/m45/done/t001.md`): each slice leaves its file through the batch
   * delete's re-locating transform and is appended, byte for byte and in
   * ledger order, to `toPath` (created when absent). A slice inside its file's
   * `pushtag`/`pushmeta` scope first gets that scope's tags and metadata
   * written onto it, since the scope stays behind (w31-routine/016); the preview shows
   * the text the target receives. `includeFrom`, a loaded
   * file, gains `include "<toPath>"` when the target is not already reached
   * (a new target a glob include covers is reached, w31-routine/332);
   * without it an unreached target is refused, as appending to an unloaded
   * file is (w23-routine/035), since the entries would count nowhere.
   */
  async moveSourceSlices(params: {
    ledgerId: string;
    userId: string;
    entries: { entryHash: string; sha256sum: string }[];
    toPath: string;
    includeFrom?: string;
    allowInvalid?: boolean;
    dryRun?: boolean;
  }): Promise<MoveSlicesResult> {
    const { entries, toPath } = params;
    if (entries.length === 0) {
      throw new BadUserInputError(
        "entries must name at least one entry",
        "entries",
      );
    }
    assertSafeRepoPath(toPath, "toPath");
    if (!BEAN_FILE_RE.test(toPath)) {
      throw new BadUserInputError(
        `toPath ${toPath} is not a ledger file; name a .bean or .beancount file`,
        "toPath",
      );
    }
    return this.rerunLostRace((fence) =>
      this.moveSourceSlicesOnce(params, fence),
    );
  }

  private async moveSourceSlicesOnce(
    params: Parameters<LedgerJournalService["moveSourceSlices"]>[0],
    fence: LocationFence,
  ): Promise<MoveSlicesResult> {
    const {
      ledgerId,
      userId,
      entries,
      toPath,
      includeFrom,
      allowInvalid,
      dryRun,
    } = params;
    const loaded = await this.loadFileMap(ledgerId, userId);
    const { entryPoint, repoPaths, sourceFiles } = loaded;
    // Reach is read on the files the move leaves, where a new toPath exists:
    // a glob include that covers it loads it with no include of its own, and
    // a literal one beside the glob is a duplicate (w31-routine/332).
    const reached =
      sourceFiles.includes(toPath) ||
      (!Object.hasOwn(loaded.files, toPath) &&
        collectSourceFiles(
          { ...loaded.files, [toPath]: "" },
          entryPoint,
        ).includes(toPath));
    if (includeFrom !== undefined) {
      assertSafeRepoPath(includeFrom, "includeFrom");
      if (!sourceFiles.includes(includeFrom)) {
        throw new BadUserInputError(
          `includeFrom ${includeFrom} is not a file the ledger loads; name one, such as ${entryPoint}`,
          "includeFrom",
        );
      }
    } else if (!reached) {
      throw new BadUserInputError(
        `${toPath} is not included by the ledger (${entryPoint} does not reach it), so moved entries would count nowhere; pass includeFrom (for example ${entryPoint}) to add its include in the same commit`,
        "toPath",
      );
    }
    if (!repoPaths.includes(toPath)) assertPortableRepoPath(toPath, "toPath");
    if (includeFrom !== undefined && !reached) {
      assertLiteralIncludePath(toPath, "toPath");
    }
    // A file the load could not decode as text holds nothing for the check to
    // judge, so the commit would write onto bytes no check saw (w31-routine/131).
    for (const [path, field] of [
      [toPath, "toPath"],
      [includeFrom, "includeFrom"],
    ] as const) {
      if (path !== undefined && loaded.files[path] === UNDECODABLE_SOURCE) {
        throw new BadUserInputError(
          `${path} is not text the ledger can read, so nothing can be written to it; fix or replace that file first`,
          field,
        );
      }
    }
    const edits: LineEdits = new Map();
    const { removed, transforms } = await this.planSliceRemoval(
      loaded,
      entries,
      fence,
      edits,
    );
    if (removed.some(({ slice }) => slice.file === toPath)) {
      throw new BadUserInputError(
        `an entry already lives in ${toPath}; move only entries from other files`,
        "toPath",
      );
    }

    // Ledger order: by file path (the loaded files' order), then line.
    const fileOrder = new Map(sourceFiles.map((file, at) => [file, at]));
    const order = (file: string) =>
      fileOrder.get(file) ?? Number.MAX_SAFE_INTEGER;
    const moved = [...removed].sort(
      (a, b) =>
        order(a.slice.file) - order(b.slice.file) ||
        a.slice.startLine - b.slice.startLine,
    );
    const scoped = slicesWithPushScopes(
      loaded.files,
      moved.map(({ slice }) => slice),
    );
    // A relative document filename names a file beside its own file, so it
    // is rewritten to name that file from toPath's folder (w31-routine/133).
    const repoFiles = new Set(repoPaths);
    const texts = scoped.map((text, index) =>
      withDocumentPathFor(text, moved[index].slice.file, toPath, (path) =>
        repoFiles.has(path),
      ),
    );
    // After a blank line, in the target's own line ending (w21/673), isolated
    // from any open pushtag/pushmeta scope at EOF of toPath (w31-routine/493).
    // Where each block lands locates every moved entry's post-move hash.
    // toPath has none of its lines yet, so a refusal names an error in them
    // by the entry being moved, not by a line past toPath's end (w23-routine/431).
    const adds = `in ${moved.length === 1 ? "the entry" : "an entry"} being moved to ${toPath}`;
    let ranges: ReplacedSourceRange[] = [];
    transforms.set(toPath, (current) => {
      const appended = appendBlocks(
        current ?? "",
        texts,
        texts.map(() => adds),
      );
      ranges = appended.blocks.map((block) => ({ file: toPath, ...block }));
      edits.set(toPath, appended.edits);
      return appended.text;
    });
    const includeAdded = includeFrom !== undefined && !reached;
    if (includeFrom !== undefined && !reached) {
      const target = posix.relative(posix.dirname(includeFrom), toPath);
      const prior = transforms.get(includeFrom);
      // Escaped, in the file's line ending, after its last include (w23-routine/062).
      // It goes in after the file's cuts, in the text they left (w31-routine/116).
      transforms.set(includeFrom, async (current) => {
        const cut = prior ? await prior(current) : (current ?? "");
        const cuts = prior ? (edits.get(includeFrom) ?? []) : [];
        return addIncludes(cut, [target], "toPath", (start, lines) =>
          edits.set(includeFrom, [...cuts, { start, end: start, lines }]),
        );
      });
    }

    let projected: FileMap = loaded.files;
    // An error the ledger had inside a moved entry moves with it (w31-routine/126).
    const validation = await this.projectWriteErrors(
      loaded,
      transforms,
      "move",
      {
        allowInvalid,
        dryRun,
        onProjected: (files) => {
          projected = files;
        },
      },
      edits,
      moved.map(({ slice }) => ({
        file: slice.file,
        start: slice.startLine,
        end: slice.endLine,
        to: toPath,
      })),
    );
    // Resolve every moved entry's post-move hash from the projected files (the
    // commit lands on exactly this content, w31-routine/131): a rewritten
    // document filename (w31-routine/133) or an identical twin whose position
    // shifts (w31-routine/493) changes the hash even when the entry's text did
    // not.
    const resolved = await this.resolveEntryHashesAt(
      projected,
      entryPoint,
      repoPaths,
      ranges,
    );
    // Unlike an edit's new text (w31-routine/636), a moved block is text the
    // engine already read as this entry, changed only by its scope's tags and
    // metadata and a document's filename, and these are the files the check
    // just parsed. So every block resolves, and the fallback is only for a
    // failed resolve parse: an unrewritten entry keeps its hash.
    const movedHashes = moved.map(({ hash }, index) => resolved[index] ?? hash);
    let commit: CommitSha = {};
    if (!dryRun) {
      commit = await this.commitTransforms(
        ledgerId,
        userId,
        loaded,
        transforms,
        `Move ${entryCount(moved.length)} to ${toPath}`,
      );
    }
    return {
      message: `${dryRun ? "Would move" : "Moved"} ${entryCount(moved.length)} to ${toPath}${includeAdded ? `; ${includeFrom} ${dryRun ? "would include" : "now includes"} it` : ""}`,
      movedHashes,
      includeAdded,
      files: [...transforms.keys()],
      preview: moved.map(({ slice }, index) => ({
        path: slice.file,
        text: texts[index],
      })),
      validation,
      ...commit,
    };
  }

  async updateSourceSlice(params: {
    ledgerId: string;
    userId: string;
    entryHash: string;
    sha256sum: string;
    newContent: string;
    /** Commit even when the edit adds bean-check errors. */
    allowInvalid?: boolean;
    /** Run every check and commit nothing. */
    dryRun?: boolean;
    base?: SliceWriteBase;
  }): Promise<UpdateSliceResult> {
    const { newContent } = params;
    // Control characters are checked against the entry being replaced, once
    // it is found (w21/816).
    assertSingleEntryText(newContent, "newContent", { controls: false });
    return this.rerunLostRace((fence) =>
      this.updateSourceSliceOnce(params, fence),
    );
  }

  private async updateSourceSliceOnce(
    params: Parameters<LedgerJournalService["updateSourceSlice"]>[0],
    fence: LocationFence,
  ): Promise<UpdateSliceResult> {
    const {
      ledgerId,
      userId,
      entryHash,
      sha256sum,
      newContent,
      allowInvalid,
      dryRun,
    } = params;
    const namedOn = await this.loadNamedOn(params);
    const { files, entryPoint, repoPaths, managedPricePaths } = namedOn;
    const source = await this.resolveSourceEntryId(
      files,
      entryPoint,
      repoPaths,
      entryHash,
    );

    const found = await this.locateSlice(
      files,
      entryPoint,
      managedPricePaths,
      source,
      sha256sum,
      fence,
    );
    assertNoNewControlCharacters(newContent, "newContent", found.slice);
    // A date spelled `2026/08/25` is refused in new text, but the entry's own
    // slice, sent back as served, writes nothing and says so (w31-routine/110).
    const current = files[found.file] ?? "";
    if (
      replaceSliceInFile(
        current,
        found.startLine,
        found.endLine,
        newContent,
      ) !== current
    ) {
      assertDashedEntryDate(newContent, "newContent");
    }
    const target = sliceTarget(
      files,
      found,
      parseEntryId(source.id).base,
      sha256sum,
    );
    fence.hold([{ file: found.file, matchCount: target.matchCount }]);
    const applied: { current?: AppliedReplace } = {};
    const edits: LineEdits = new Map();
    const transforms = new Map([
      [
        found.file,
        makeReplaceTransform(
          found.file,
          target,
          newContent,
          (result) => {
            applied.current = result;
          },
          edits,
        ),
      ],
    ]);
    const { loaded, landed } = await this.loadChangedBy(
      params,
      namedOn,
      transforms,
    );
    const preview = dryRun && !landed;
    // The projection also reports to `applied`; the commit's run overwrites it.
    // On a dry run the projection's report is the preview's ground truth.
    const validation = await this.projectWriteErrors(
      loaded,
      transforms,
      "update",
      { allowInvalid: allowInvalid || landed !== undefined, dryRun: preview },
      edits,
    );
    let commit: CommitSha = landed ? { commit: landed } : {};
    if (!dryRun) {
      commit = await this.commitTransforms(
        ledgerId,
        userId,
        loaded,
        transforms,
        entryCommitMessage("Update", newContent),
      );
    }
    // The entry's identity is content-derived, so the edit almost always
    // changed it. Resolve the NEW hash from the committed content so a client
    // can keep the edited entry on screen. Dated text the engine does not read
    // as an entry (`balance … 49.75 usd` under allowInvalid) leaves no entry at
    // those lines, and the request's hash names nothing after the commit, so
    // the answer is null rather than that hash (w31-routine/636).
    // newEntryHash repeats the new identity explicitly for clients (REST,
    // MCP) that key follow-up edits off a named field.
    const newEntryHash =
      applied.current === undefined
        ? entryHash
        : ((
            await this.resolveEntryHashesAt(
              { ...loaded.files, [found.file]: applied.current.content },
              entryPoint,
              loaded.repoPaths,
              [
                {
                  file: found.file,
                  startLine: applied.current.startLine,
                  lineCount: applied.current.stored.split("\n").length,
                },
              ],
            )
          )[0] ?? null);
    return {
      message: preview
        ? "Would update the entry"
        : "Entry updated successfully",
      entryHash: newEntryHash,
      files: [found.file],
      ...commit,
      // The entry's block as a fresh read serves it: the checksum the entry's
      // next edit presents (w21/252), without a comment stored beside it
      // (w21/813).
      newSha256sum: sliceSha256(
        applied.current === undefined
          ? newContent
          : (servedReplacementSlice(
              applied.current.content,
              applied.current.startLine,
              applied.current.stored.split("\n").length,
            ) ?? servedSliceText(applied.current.stored)),
      ),
      newEntryHash,
      unchanged:
        applied.current !== undefined &&
        applied.current.content === applied.current.previous,
      preview: [
        {
          path: found.file,
          text: applied.current?.stored ?? newContent,
        },
      ],
      validation,
    };
  }

  /**
   * Public entry ID of each block a source-slice write produces (an edit's
   * replacement, a move's rewritten entries), from one full, correctly booked
   * parse of the files the write leaves. Best-effort: a parse failure here
   * must not fail the write — it only costs the client the fresh identities.
   */
  private async resolveEntryHashesAt(
    files: FileMap,
    entryPoint: string,
    repoPaths: string[],
    ranges: readonly ReplacedSourceRange[],
  ): Promise<(string | undefined)[]> {
    try {
      const snapshot = await parseLedgerFiles(files, entryPoint, {
        repoPaths,
        includeSourceDetails: true,
      });
      return resolveEntryIdsAtSources(snapshot, ranges);
    } catch (error) {
      log.warn("could not resolve the written entries' hashes", {
        files: [...new Set(ranges.map((range) => range.file))],
        error: error instanceof Error ? error.message : String(error),
      });
      return ranges.map(() => undefined);
    }
  }
}
