import {
  INCLUDE_SOURCE_NAMES,
  resolveFlagAlias,
} from "@/features/ledger/utils/flag-alias";
import { parseLedgerId } from "@/shared/str";
import { unwrapFavaResponse } from "@/foundation/fava";
import type { Identity } from "@/server/api/identity";
import {
  authorizeLedger,
  AuthorizedLedgerService,
} from "@/features/ledger/utils/authorize-ledger";
import {
  AUTHORIZATION_ACTIONS,
  type AuthorizationAction,
} from "@/server/api/authorization/authorization-contract";
import { BadUserInputError } from "@/shared/errors";
import { assertBulkEntriesSize } from "@/features/ledger/utils/bulk-entries-cap";
import {
  toReportedProjection,
  type ReportedProjection,
} from "@/features/ledger/utils/bean-check-errors";
import {
  type Replayable,
  runIdempotentSliceWrite,
  type SliceSend,
} from "@/features/ledger/utils/source-slice-idempotency";
import {
  explainUnconfirmed,
  TWIN_HINT,
} from "@/features/ledger/utils/unconfirmed-write";
import { directiveLimitExemptParams } from "@/features/ledger/operations/directive-limit-bypass";
import { normalizeJournalKinds } from "@/features/ledger/utils/journal-kinds";
import { assertAmountsFitEngineDecimal } from "@/features/ledger/utils/engine-decimal";
import {
  assertEntryHashFormat,
  assertSha256Format,
} from "@/features/ledger/utils/entry-hash-alias";
import { assertSafeRepoPath } from "@/features/ledger/utils/safe-repo-path";
import { assertLiteralIncludePath } from "@/features/ledger/utils/include-target";
import { assertNoPortableTwin } from "@/features/ledger/utils/portable-twin";
import {
  checkBudgetAccountsExist,
  extractSingleBudget,
  withBudgetIssues,
} from "@/features/ledger/utils/budget-account-check";

/**
 * The page a journal read asks for: limit 1–1000 (default 20), offset 0 or
 * more (default 0), both safe integers.
 *
 * Checked here because GraphQL's `Number` arguments arrive unchecked, and the
 * ledger pages with `items.slice(offset, offset + limit)`: a negative limit
 * silently dropped the last entries, a fraction truncated, and zero answered
 * an empty page beside a nonzero total (w6/007). REST and MCP refuse the same
 * values in their schemas; this holds GraphQL to that contract before any
 * authorization or ledger work, as the commits service does for its pages.
 */
function journalPage(query?: { limit?: number; offset?: number }): {
  limit: number;
  offset: number;
} {
  const limit = query?.limit ?? 20;
  const offset = query?.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new BadUserInputError(
      "limit must be an integer from 1 to 1000",
      "limit",
    );
  }
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new BadUserInputError(
      "offset must be a non-negative integer",
      "offset",
    );
  }
  return { limit, offset };
}

export type JournalResult = {
  total: number;
  data: Record<string, unknown>[];
  is_empty: boolean;
};

export type EntryContextResult = {
  entry: Record<string, unknown>;
  balances_before?: Record<string, string[]> | null;
  balances_after?: Record<string, string[]> | null;
  sha256sum: string;
  slice: string;
  /**
   * The feed URL when the entry comes from a managed price include (ADR 015),
   * else null: the entry is read-only, with no source file to open.
   */
  managed_source: string | null;
  /**
   * The entry hash of the source entry when this entry is a copy a plugin or a
   * pad generated from it (amortize_over, forecast, padding), else null. A copy
   * shares its source's text and checksum, so editing or deleting it changes the
   * source and every other copy: clients offer neither (w21/443).
   */
  generated_from: string | null;
  /**
   * The repository path of the file when this entry is a document the
   * `option "documents"` folder supplied, else null. It has no line in the
   * ledger, so `slice` and `sha256sum` are empty and the ledger refuses to
   * edit or delete it as text: its file is renamed, moved or deleted instead
   * (w5/m15).
   */
  document_file: string | null;
};

export type PlaintextJournalResult = {
  content: string;
  /** Entries the filters select, before `offset`/`limit` (w23-routine/044). */
  total: number;
  /** Whether entries remain after this page. */
  truncated: boolean;
};

/** The most entries one page of the plaintext export may hold. */
export const PLAINTEXT_PAGE_MAX = 1000;

type PlaintextJournalQuery = {
  account?: string;
  filter?: string;
  time?: string;
  /** Omitted, every entry: the dashboard's export reads the whole ledger. */
  limit?: number | null;
  offset?: number | null;
};

export type AccountJournalResult = {
  items: {
    entry: Record<string, unknown>;
    change: Record<string, string>;
    balance: Record<string, string>;
  }[];
  total: number;
  account: string;
  with_children: boolean;
};

/**
 * The files a slice write rewrote, each once, as the ledger reports them; an
 * older ledger service sends none. MCP reports them as `wrote` (w23-routine/042).
 */
type TouchedFiles = { files: string[] };

/** The sha of the commit a write made; absent on a preview (w23-routine/m42). */
type CommitSha = { commit?: string };

/** The affected block per file: stored replacement on update, removed slice on delete. */
type SlicePreview = Array<{ path: string; text: string }>;

/**
 * The ledger's projection check for the write, always reported — even under
 * `allowInvalid`, which suppresses only the refusal (w23-routine/161).
 */
type ReportedWrite = { validation: ReportedProjection };

export type DeleteSliceResult = {
  message: string;
  dryRun: boolean;
  entryHash: string;
  /** Per-file affected text; populated on dry runs only (w23-routine/m7/t003). */
  preview?: SlicePreview;
} & TouchedFiles &
  CommitSha &
  Replayable &
  ReportedWrite;

export type DeleteMultiSlicesResult = {
  message: string;
  dryRun: boolean;
  /** How many entries were deleted — hashes are stale the moment they are. */
  deletedCount: number;
  /** Per-file affected text; populated on dry runs only (w23-routine/m7/t003). */
  preview?: SlicePreview;
} & TouchedFiles &
  CommitSha &
  Replayable &
  ReportedWrite;

export type MoveSlicesResult = {
  message: string;
  dryRun: boolean;
  /** The moved entries' hashes, each once, in ledger order (w1/m45). */
  movedHashes: string[];
  toPath: string;
  /** Whether includeFrom gained (on a preview, would gain) toPath's include line. */
  includeAdded: boolean;
  /** Each moved entry's text as toPath receives it, with the file it leaves. */
  preview: SlicePreview;
} & TouchedFiles &
  CommitSha &
  ReportedWrite;

export type UpdateSliceResult = TouchedFiles &
  CommitSha &
  Replayable &
  ReportedWrite & {
    message: string;
    dryRun: boolean;
    /** The same as `newEntryHash`. */
    entryHash: string | null;
    /** Per-file affected text; populated on dry runs only (w23-routine/m7/t003). */
    preview?: SlicePreview;
    newSha256sum: string;
    /**
     * The entry's public ID after the commit, re-read post-commit (w2/m26);
     * null when the new text is not read as an entry (w31-routine/636).
     */
    newEntryHash: string | null;
    /**
     * The edit leaves the entry's text as it was: nothing is written, no
     * commit is made and `files` is empty (w23-routine/m43).
     */
    unchanged: boolean;
  };

export type JournalQueryParams = {
  account?: string;
  filter?: string;
  time?: string;
  /** Matched case-insensitively against `DirectiveType` (w23-routine/006). */
  directiveTypes?: readonly string[] | null;
  transactionSubtypes?: readonly string[] | null;
  documentSubtypes?: readonly string[] | null;
  customSubtypes?: readonly string[] | null;
  limit?: number;
  offset?: number;
  /** `INCLUDE_SOURCE_DESCRIPTION`; either spelling, resolved here once for every surface. */
  include_source?: boolean | null;
  includeSource?: boolean | null;
};

export type AccountJournalQueryParams = {
  account: string;
  /** Shared report-stream AccountFilter; maps to ledger `filter_account`. */
  filterAccount?: string;
  filter?: string;
  time?: string;
  /** Matched case-insensitively against `DirectiveType` (w23-routine/006). */
  directiveTypes?: readonly string[] | null;
  transactionSubtypes?: readonly string[] | null;
  documentSubtypes?: readonly string[] | null;
  customSubtypes?: readonly string[] | null;
  limit?: number;
  offset?: number;
  with_children?: boolean;
  conversion?: string;
};

export interface ILedgerJournalService {
  getJournal(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query?: JournalQueryParams;
  }): Promise<JournalResult>;

  getContext(params: {
    ledgerId: string;
    identity: Identity | undefined;
    entryHash: string;
  }): Promise<EntryContextResult>;

  plaintextJournal(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query?: PlaintextJournalQuery;
  }): Promise<PlaintextJournalResult>;

  getAccountJournal(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query: AccountJournalQueryParams;
  }): Promise<AccountJournalResult>;

  deleteSourceSlice(params: {
    ledgerId: string;
    identity: Identity;
    entryHash: string;
    sha256sum: string;
    /** Commit even when the delete adds bean-check errors (w21/m1). */
    allowInvalid?: boolean;
    /** Run every check and commit nothing (w23-routine/m7/t003). */
    dryRun?: boolean;
    /** Retry key: a repeat with it returns the first result (w23-routine/549). */
    requestId?: string | null;
  }): Promise<DeleteSliceResult>;

  deleteMultiSourceSlices(params: {
    ledgerId: string;
    identity: Identity;
    entries: { entryHash: string; sha256sum: string }[];
    /** Commit even when the deletes add bean-check errors (w21/m1). */
    allowInvalid?: boolean;
    /** Run every check and commit nothing (w23-routine/m7/t003). */
    dryRun?: boolean;
    /** Retry key: a repeat with it returns the first result (w23-routine/549). */
    requestId?: string | null;
  }): Promise<DeleteMultiSlicesResult>;

  /**
   * Move entries' source into another file, with its include line when asked,
   * in one commit (w1/m45). Creating a file is file-write authority, so it is
   * authorized as `ledger.files.write`, as the file tools are.
   */
  moveSourceSlices(params: {
    ledgerId: string;
    identity: Identity;
    entries: { entryHash: string; sha256sum: string }[];
    toPath: string;
    includeFrom?: string;
    /** Commit even when the move adds bean-check errors. */
    allowInvalid?: boolean;
    /** Run every check and commit nothing. */
    dryRun?: boolean;
  }): Promise<MoveSlicesResult>;

  updateSourceSlice(params: {
    ledgerId: string;
    identity: Identity;
    entryHash: string;
    sha256sum: string;
    newContent: string;
    /** Mobile writes are exempt from the directive limit; the default is web. */
    platform?: "web" | "mobile";
    /** Commit even when the edit adds bean-check errors (w21/m1). */
    allowInvalid?: boolean;
    /** Run every check and commit nothing (w23-routine/m7/t003). */
    dryRun?: boolean;
    /** Retry key: a repeat with it returns the first result (w23-routine/549). */
    requestId?: string | null;
  }): Promise<UpdateSliceResult>;
}

/**
 * A slice write's flags on the wire. A preview returns the errors it would add
 * rather than refusing them.
 */
function sliceWriteFlags(
  { allowInvalid, dryRun }: { allowInvalid?: boolean; dryRun?: boolean },
  { base, ask }: SliceSend,
) {
  return {
    ...((allowInvalid || dryRun) && { allowInvalid: true }),
    ...((dryRun || ask) && { dryRun: true }),
    ...(base && { base }),
  };
}

export class LedgerJournalService
  extends AuthorizedLedgerService
  implements ILedgerJournalService
{
  /** Shared by all seven verbs: authorize, then hand back a ready Fava client. */
  private async getClient(
    ledgerId: string,
    identity: Identity | undefined,
    action: AuthorizationAction,
  ) {
    await authorizeLedger(identity, ledgerId, action, this.authDeps);
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );
    return { favaApiClient, ledgerOwner, ledgerName };
  }

  async getJournal(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query?: JournalQueryParams;
  }): Promise<JournalResult> {
    const { ledgerId, identity, query } = params;
    const page = journalPage(query);
    const kinds = normalizeJournalKinds(query);
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
    );

    const data = await unwrapFavaResponse(
      favaApiClient.journal.getJournal(ledgerOwner, ledgerName, {
        account: query?.account || undefined,
        filter: query?.filter || undefined,
        time: query?.time || undefined,
        ...page,
        ...kinds,
        // Only when asked: the ledger answers unchanged without it.
        ...(resolveFlagAlias(
          { primary: query?.include_source, legacy: query?.includeSource },
          INCLUDE_SOURCE_NAMES,
        ) && { include_source: true }),
      }),
      "get ledger journal entries",
    );
    return {
      total: data.total,
      data: data.items as unknown as Record<string, unknown>[],
      is_empty: data.is_empty,
    };
  }

  async getContext(params: {
    ledgerId: string;
    identity: Identity | undefined;
    entryHash: string;
  }): Promise<EntryContextResult> {
    const { ledgerId, identity, entryHash } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
    );
    assertEntryHashFormat(entryHash);

    // Entry hashes are content-derived, so a stale hash is a NORMAL outcome
    // after an edit: the ledger service answers 404/409, which unwrapFavaResponse
    // maps to NotFound/Conflict instead of an opaque 500.
    const ctx = await unwrapFavaResponse(
      favaApiClient.journal.getContext(ledgerOwner, ledgerName, entryHash),
      "get entry context",
    );
    return {
      entry: ctx.entry as unknown as Record<string, unknown>,
      balances_before: ctx.balances_before,
      balances_after: ctx.balances_after,
      sha256sum: ctx.sha256sum,
      slice: ctx.slice,
      managed_source: ctx.managed_source ?? null,
      generated_from: ctx.generated_from ?? null,
      document_file: ctx.document_file ?? null,
    };
  }

  async plaintextJournal(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query?: PlaintextJournalQuery;
  }): Promise<PlaintextJournalResult> {
    const { ledgerId, identity, query } = params;
    // GraphQL's Int arguments arrive unchecked; REST and MCP parse the same
    // bounds in their query schema.
    const { limit, offset } = query ?? {};
    if (
      limit != null &&
      (!Number.isInteger(limit) || limit < 1 || limit > PLAINTEXT_PAGE_MAX)
    ) {
      throw new BadUserInputError(
        `limit must be an integer from 1 to ${PLAINTEXT_PAGE_MAX}`,
        "limit",
      );
    }
    if (offset != null && (!Number.isInteger(offset) || offset < 0)) {
      throw new BadUserInputError(
        "offset must be a non-negative integer",
        "offset",
      );
    }
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
    );

    const data = await unwrapFavaResponse(
      favaApiClient.journal.plaintextJournal(ledgerOwner, ledgerName, {
        account: query?.account || undefined,
        filter: query?.filter || undefined,
        time: query?.time || undefined,
        limit: limit ?? undefined,
        offset: offset ?? undefined,
      }),
      "get plaintext journal",
    );
    return {
      content: data.content,
      total: data.total,
      truncated: data.truncated,
    };
  }

  async getAccountJournal(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query: AccountJournalQueryParams;
  }): Promise<AccountJournalResult> {
    const { ledgerId, identity, query } = params;
    // Empty or whitespace-only account strings pass REST/MCP string schemas and
    // GraphQL's non-null String, so guard here for all three surfaces before
    // authorizing or calling the ledger (w31-routine/036).
    if (query.account.trim() === "") {
      throw new BadUserInputError("account is required", "account");
    }
    const page = journalPage(query);
    const kinds = normalizeJournalKinds(query);
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
    );

    const data = await unwrapFavaResponse(
      favaApiClient.journal.getAccountJournal(ledgerOwner, ledgerName, {
        account: query.account,
        filter_account: query.filterAccount || undefined,
        filter: query.filter || undefined,
        time: query.time || undefined,
        ...page,
        // Missing stays missing: the ledger service defaults it to the
        // ledger's `account-journal-include-children` option (w31-routine/426).
        with_children: query.with_children,
        conversion: query.conversion || "at_cost",
        ...kinds,
      }),
      "get account journal entries",
    );
    return {
      items: data.items.map((item) => ({
        entry: item.entry as unknown as Record<string, unknown>,
        change: item.change,
        balance: item.balance,
      })),
      total: data.total,
      account: data.account,
      with_children: data.with_children,
    };
  }

  async deleteSourceSlice(params: {
    ledgerId: string;
    identity: Identity;
    entryHash: string;
    sha256sum: string;
    allowInvalid?: boolean;
    dryRun?: boolean;
    requestId?: string | null;
  }): Promise<DeleteSliceResult> {
    const {
      ledgerId,
      identity,
      entryHash,
      sha256sum,
      allowInvalid,
      dryRun,
      requestId,
    } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
    );
    assertEntryHashFormat(entryHash);
    assertSha256Format(sha256sum);

    return runIdempotentSliceWrite<DeleteSliceResult>({
      client: favaApiClient,
      ledgerOwner,
      ledgerName,
      userId: identity.userId,
      operation: "deleteEntry",
      requestId,
      request: { entryHash, sha256sum, allowInvalid },
      dryRun,
      send: async (how) => {
        const data = await unwrapFavaResponse(
          favaApiClient.journal.deleteSourceSlice(ledgerOwner, ledgerName, {
            entry_hash: entryHash,
            sha256sum,
            ...sliceWriteFlags(params, how),
          }),
          "delete source slice",
        );
        return {
          message: data.message,
          dryRun: dryRun ?? false,
          entryHash: data.entry_hash,
          files: dryRun ? [] : (data.files ?? []),
          ...(data.commit && { commit: data.commit }),
          preview: (data.preview ?? []).map((file) => ({
            path: file.path,
            text: file.text,
          })),
          validation: toReportedProjection(data),
        };
      },
    });
  }

  async deleteMultiSourceSlices(params: {
    ledgerId: string;
    identity: Identity;
    entries: { entryHash: string; sha256sum: string }[];
    allowInvalid?: boolean;
    dryRun?: boolean;
    requestId?: string | null;
  }): Promise<DeleteMultiSlicesResult> {
    const { ledgerId, identity, entries, allowInvalid, dryRun, requestId } =
      params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
    );

    if (entries.length === 0) {
      throw new BadUserInputError(
        "entries must name at least one entry",
        "entries",
      );
    }
    // GraphQL's entries argument arrives unchecked, so the schema maxItems
    // alone would leave that surface uncapped (w23-routine/103).
    assertBulkEntriesSize(entries, "deleted");
    for (const entry of entries) {
      assertEntryHashFormat(entry.entryHash);
      assertSha256Format(entry.sha256sum);
    }

    const refs = entries.map(({ entryHash, sha256sum }) => ({
      entryHash,
      sha256sum,
    }));
    return runIdempotentSliceWrite<DeleteMultiSlicesResult>({
      client: favaApiClient,
      ledgerOwner,
      ledgerName,
      userId: identity.userId,
      operation: "deleteEntries",
      requestId,
      request: { entries: refs, allowInvalid },
      dryRun,
      send: async (how) => {
        const data = await unwrapFavaResponse(
          favaApiClient.journal.deleteMultiSourceSlices(
            ledgerOwner,
            ledgerName,
            {
              entries: refs.map((e) => ({
                entry_hash: e.entryHash,
                sha256sum: e.sha256sum,
              })),
              ...sliceWriteFlags(params, how),
            },
          ),
          "delete source slices",
        );
        return {
          message: data.message,
          dryRun: dryRun ?? false,
          deletedCount: data.deleted_hashes.length,
          files: dryRun ? [] : (data.files ?? []),
          ...(data.commit && { commit: data.commit }),
          preview: (data.preview ?? []).map((file) => ({
            path: file.path,
            text: file.text,
          })),
          validation: toReportedProjection(data),
        };
      },
    });
  }

  async moveSourceSlices(params: {
    ledgerId: string;
    identity: Identity;
    entries: { entryHash: string; sha256sum: string }[];
    toPath: string;
    includeFrom?: string;
    allowInvalid?: boolean;
    dryRun?: boolean;
  }): Promise<MoveSlicesResult> {
    const {
      ledgerId,
      identity,
      entries,
      toPath,
      includeFrom,
      allowInvalid,
      dryRun,
    } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
    );
    assertBulkEntriesSize(entries, "moved");
    for (const entry of entries) {
      assertEntryHashFormat(entry.entryHash);
      assertSha256Format(entry.sha256sum);
    }
    assertSafeRepoPath(toPath, "toPath");
    if (includeFrom !== undefined) {
      assertSafeRepoPath(includeFrom, "includeFrom");
      // Writing `include "<toPath>"` for a path with glob metacharacters would
      // expand as a glob on load instead of targeting the file literally (w31-routine/093).
      assertLiteralIncludePath(toPath, "toPath");
    }
    // Refuse case/Unicode/invisible-character twins and file-vs-folder
    // collisions upfront (dry-run and commit alike), matching create/rename/PR
    // file guards (w31-routine/086).
    await assertNoPortableTwin(toPath, async (dir) =>
      (
        await unwrapFavaResponse(
          favaApiClient.ledgers.getLedgerDirContent(ledgerOwner, ledgerName, {
            ...(dir === undefined ? {} : { dir_path: dir }),
          }),
          "check target file path",
        )
      ).map((entry) => ({
        path: entry.path,
        type: entry.type === "dir" ? ("dir" as const) : ("file" as const),
      })),
    );

    const data = await explainUnconfirmed(TWIN_HINT, () =>
      unwrapFavaResponse(
        favaApiClient.journal.moveSourceSlices(ledgerOwner, ledgerName, {
          entries: entries.map((e) => ({
            entry_hash: e.entryHash,
            sha256sum: e.sha256sum,
          })),
          to_path: toPath,
          ...(includeFrom !== undefined && { include_from: includeFrom }),
          ...((allowInvalid || dryRun) && { allowInvalid: true }),
          ...(dryRun && { dryRun: true }),
        }),
        "move source slices",
      ),
    );
    return {
      message: data.message,
      dryRun: dryRun ?? false,
      movedHashes: data.moved_hashes,
      toPath,
      includeAdded: data.include_added,
      files: dryRun ? [] : (data.files ?? []),
      ...(data.commit && { commit: data.commit }),
      preview: (data.preview ?? []).map((file) => ({
        path: file.path,
        text: file.text,
      })),
      validation: toReportedProjection(data),
    };
  }

  async updateSourceSlice(params: {
    ledgerId: string;
    identity: Identity;
    entryHash: string;
    sha256sum: string;
    newContent: string;
    platform?: "web" | "mobile";
    allowInvalid?: boolean;
    dryRun?: boolean;
    requestId?: string | null;
  }): Promise<UpdateSliceResult> {
    const {
      ledgerId,
      identity,
      entryHash,
      sha256sum,
      newContent,
      platform = "web",
      allowInvalid,
      dryRun,
      requestId,
    } = params;
    const { favaApiClient, ledgerOwner, ledgerName } = await this.getClient(
      ledgerId,
      identity,
      AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
    );
    assertEntryHashFormat(entryHash);
    assertSha256Format(sha256sum);
    // An empty edit would replace the entry with a blank line: a delete that
    // skipped the delete confirmation and reported "saved" (w21/120). REST,
    // GraphQL and MCP all edit through here.
    if (!newContent.trim()) {
      throw new BadUserInputError(
        "newContent is empty; delete the entry instead of saving it blank",
      );
    }
    // The slice commits verbatim; an amount past the engine's 28 digits would
    // read back rounded with no check failing (w23-routine/081).
    assertAmountsFitEngineDecimal(newContent);

    // bean-check ignores `custom "budget"` account tokens, so editing an entry
    // into (or modifying) a budget for an unopened account, one every account
    // under it is closed by its date, or in a currency its opens forbid, must
    // match addLedgerEntries / appendLedgerText (w23-routine/071, w31-routine/094, w31-routine/096,
    // w1/444, w1/468, w31-routine/587). Always compute the check — allowInvalid
    // suppresses only the refusal, never the reported validation errors.
    const budget = extractSingleBudget(newContent);
    const checkBudget = () =>
      budget === undefined
        ? Promise.resolve([])
        : checkBudgetAccountsExist({
            favaApiClient,
            ledgerOwner,
            ledgerName,
            budgets: [{ index: 0, ...budget }],
            openedInCall: [],
            field: "newContent",
            itemLabel: "entry",
          });

    return runIdempotentSliceWrite<UpdateSliceResult>({
      client: favaApiClient,
      ledgerOwner,
      ledgerName,
      userId: identity.userId,
      operation: "updateEntry",
      requestId,
      request: { entryHash, sha256sum, newContent, allowInvalid },
      dryRun,
      send: async (how) => {
        // On a commit that refuses errors with an invalid budget, probe with
        // `dryRun: true` (without `allowInvalid`) first so missing entryHash
        // (NOT_FOUND), stale sha256sum (CONFLICT), malformed/multi-directive text
        // (BAD_USER_INPUT), bean-check errors, and unchanged no-ops keep their
        // exact precedence without mutating the repository.
        const commitBudgetIssues = dryRun ? [] : await checkBudget();
        const probingForBudgetRefusal =
          !dryRun && !allowInvalid && commitBudgetIssues.length > 0;

        const data = await unwrapFavaResponse(
          favaApiClient.journal.updateSourceSlice(
            ledgerOwner,
            ledgerName,
            {
              entry_hash: entryHash,
              sha256sum,
              new_content: newContent,
              ...sliceWriteFlags(params, how),
              ...(probingForBudgetRefusal && { dryRun: true }),
            },
            directiveLimitExemptParams(platform),
          ),
          "update source slice",
        );
        // The ledger service compares the file before and after; one that predates
        // the field reported every edit as a change.
        const unchanged = data.unchanged === true;
        // A write already made is answered with its commit, whatever became of
        // the budget's account since.
        if (probingForBudgetRefusal && !unchanged && !data.commit) {
          throw commitBudgetIssues[0];
        }
        const reportedBudgetIssues = unchanged
          ? []
          : dryRun
            ? await checkBudget()
            : commitBudgetIssues;
        const validation = withBudgetIssues(
          toReportedProjection(data),
          reportedBudgetIssues,
        );
        return {
          message: unchanged
            ? dryRun
              ? "Would change nothing: the entry already holds this text"
              : "No change: the entry already holds this text; nothing was written"
            : data.message,
          dryRun: dryRun ?? false,
          // The entry's NEW content-derived hash (the ledger service resolves it
          // from the committed content), not an echo of the request.
          entryHash: data.entry_hash,
          newSha256sum: data.new_sha256sum,
          newEntryHash: data.new_entry_hash,
          unchanged,
          files: dryRun || unchanged ? [] : (data.files ?? []),
          ...(data.commit && { commit: data.commit }),
          preview: dryRun
            ? (data.preview ?? []).map((file) => ({
                path: file.path,
                text: file.text,
              }))
            : [],
          validation,
        };
      },
    });
  }
}
