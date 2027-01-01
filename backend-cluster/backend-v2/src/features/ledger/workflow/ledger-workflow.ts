import { assertNoNul } from "@/shared/assert-no-nul";
import { assertPageArgs } from "@/shared/page-info";
import { isUtf8 } from "buffer";
import {
  assertNoPortableTwin,
  assertNoPrefixAmong,
  assertNoTwinsAmong,
  assertNotBlockedByDeleted,
  listingOf,
} from "@/features/ledger/utils/portable-twin";
import { enhanceLegacyJournal } from "@/features/ledger/utils/legacy-journal";
import type {
  LegacyJournalQuery,
  LegacyJournalResult,
} from "./ledger-workflow.types";
import { resolveLegacyLedgerId } from "@/features/ledger/utils/resolve-legacy-ledger";
import { assertAmountsFitEngineDecimal } from "@/features/ledger/utils/engine-decimal";
import { assertBlobShaFormat } from "@/features/ledger/utils/blob-sha";
import type { BeancountOptionsPublic } from "@/foundation/fava";
import { type AppConfig } from "@/config/config";
import { type DbExecutor } from "@/drizzle/drizzle";
import { type IModels } from "@/foundation/models";
import { type ILedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { type IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import { type IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import {
  LedgerCreate,
  LedgerCreateFileOptions,
  LedgerUpdateFileOptions,
  LedgerDeleteFileOptions,
  LedgerChangeFilesOptions,
  LedgerChangeFileOperation,
  LedgerUpdate,
  rethrowFavaError,
  unwrapFavaResponse,
  FavaApiClient,
  ledgerNameExistsConflict,
  ledgerNameReservedConflict,
} from "@/foundation/fava";
import { type IPlaidClient } from "@/features/plaid/service/plaid-client";
import {
  defaultLedgerTemplate,
  ledgerWithMultipleFilesTemplate,
  starterLedgerTemplate,
} from "@/features/ledger/utils/ledger-template";
import { isSupportedCurrency } from "@/features/ledger/setup";
import { parseLedgerId } from "@/shared/str";
import { isLockTimeout, lock, LOCK_KEYS } from "@/shared/lock";
import { directiveLimitExemptParams } from "@/features/ledger/operations/directive-limit-bypass";
import { FavaLedgerPublic } from "@/features/ledger/types/fava-api.types";
import {
  mapToLedger,
  mapToLedgerFileContent,
} from "@/features/ledger/utils/mappers";
import { unloadedLedgerFiles } from "@/features/ledger/utils/file-write-gate";
import {
  CreateLedgerCommand,
  UpdateLedgerCommand,
  CreateLedgerFileCommand,
  UpdateLedgerFileCommand,
  DeleteLedgerFileCommand,
  RenameLedgerFileCommand,
  ListLedgersParams,
  SearchLedgersParams,
  GetLedgerFileParams,
  GetLedgerDirContentParams,
  LedgerData,
  LedgerUpdatePreview,
  LedgerWithDirectiveCountData,
  LedgerFileData,
  DeleteLedgerCommand,
  DeleteLedgerResult,
  LedgerDeletePreview,
  DeleteLedgerFileResult,
  RenameLedgerFileResult,
  RevertLedgerCommitCommand,
  RevertLedgerCommitResult,
  StarLedgerResult,
  LedgerAttributesData,
  LedgerOptionsData,
  FavaOptionsData,
  BcioOptionsData,
  LEDGER_DESCRIPTION_MAX,
  LedgerTemplate,
} from "./ledger-workflow.types";
import { createLedger as createLedgerOperation } from "@/features/ledger/operations/create-ledger";
import type { TierDeps } from "@/features/stripe/operations/get-user-tier";
import {
  DIRECTORY_NOT_FILE_HINT,
  listDirectory,
  RENAME_DIRECTORY_HINT,
} from "@/features/ledger/utils/directory-listing";
import {
  BadUserInputError,
  ConflictError,
  DomainError,
  echoValue,
  ErrorCategory,
  ForbiddenError,
  InternalServerError,
  NotFoundError,
  ResourceLimitReachedError,
  ServiceUnavailableError,
  UnconfirmedWriteError,
  ValidationError,
} from "@/shared/errors";
import {
  buildLedgerFiles,
  previewLedgerSetup,
  type LedgerSetup,
  type LedgerSetupPreview,
  type LedgerSetupValidation,
} from "@/features/ledger/setup/build-ledger";
import {
  assertRequestId,
  type EntryWriteRun,
  idempotencyRequestHash,
  unconfirmedWhileOpen,
} from "@/features/ledger/utils/entry-write-idempotency";
import {
  creationInProgress,
  isCreatedBy,
  type UnansweredCreate,
} from "@/features/ledger/utils/unanswered-create";
import { CACHE_KEYS, TTL, type CacheHelper } from "@/shared/cache";
import { operationNotAllowedFromCause } from "@/features/ledger/utils/operation-not-allowed-from-cause";
import { commitRename } from "@/features/ledger/utils/rename-write-race";
import { inLedgerWriteTurn } from "@/features/ledger/utils/ledger-write-turn";
import {
  explainUnconfirmed,
  GUARDED_FILES_HINT,
  REPEAT_UNDER_ID_HINT,
  REPEATABLE_HINT,
} from "@/features/ledger/utils/unconfirmed-write";
import type { LedgerPinCache } from "@/features/ledger/utils/ledger-pin-resolver";
import type { OwnedLedger } from "@/features/ledger/operations/owned-ledgers";
import { isLedgerGone } from "@/features/ledger/operations/is-ledger-gone";
import { queueReceiptCleanup } from "@/features/ledger/operations/queue-receipt-cleanup";
import { removeBankConnections } from "@/features/ledger/operations/remove-bank-connections";
import {
  alsoConnectedTo,
  alsoConnectedWarnings,
} from "@/features/plaid/utils/same-bank";
import { revokePinnedCredentials } from "@/features/ledger/operations/revoke-pinned-credentials";
import { filterNullish } from "@/shared/tools";
import { processBatch } from "@/shared/batch-processor";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";
import { GITEA_PAGE_SIZE, readGiteaPages } from "@/shared/gitea-pages";
import { HOST_DEFAULT_LIMIT } from "@/shared/host-page";
import {
  effectiveCapabilities,
  systemIdentity,
  type Identity,
  type OperationClass,
} from "@/server/api/identity";
import type {
  IAccountRenameWorkflow,
  RenameAccountInput,
  RenameAccountResult,
} from "@/features/ledger/workflow/account-rename-workflow.types";
import { reportMappingMoves } from "@/features/ledger/workflow/account-rename-workflow";
import {
  AUTHORIZATION_ACTIONS,
  anonymousPrincipal,
  ledgerResource,
  type IAuthorizationService,
  userResource,
} from "@/server/api/authorization";
import {
  assertPortableRepoPath,
  assertSafeRepoPath,
  encodeRepoPath,
} from "@/features/ledger/utils/safe-repo-path";
import {
  toBeanCheckErrors,
  type AccountRenaming,
  type FileRenames,
} from "@/features/ledger/utils/bean-check-errors";
import { revertedAccountRename } from "@/features/ledger/utils/account-rename";
import { assertKeepsEntryPoint } from "@/features/ledger/utils/ledger-entry-point";
import { assertExplicitFileContentSize } from "@/features/ledger/utils/explicit-file-size";
import { assertWritableText, decodeFileContent } from "@/shared/file-content";
import { posix } from "path";
import {
  assertLiteralIncludePath,
  formatDocumentLine,
  formatIncludeLine,
  globMatches,
  includedPath,
  includeTargetFor,
  isGlobPattern,
  isUrlTarget,
  literalIncludePath,
  movedDocumentTarget,
  resolveIncludeTarget,
  scanIncludeLines,
  type IncludeLine,
} from "@/features/ledger/utils/include-target";
import {
  deleteGuardFileAccess,
  findDanglingDeleteIncluders,
  planIncludeRemovals,
  refuseDanglingDeletes,
  scanLedgerIncluders,
} from "@/features/ledger/utils/include-references";
import {
  overlaysOf,
  type FileOverlay,
  type FileWriteGateServices,
} from "@/features/ledger/utils/file-write-gate";
import {
  ledgerClosesUnder,
  ledgerOpensUnder,
} from "@/features/ledger/utils/budget-account-check";
import { runWriteWithValidation } from "@/features/ledger/utils/write-validation";
import { MAKE_PUBLIC_WARNING } from "@/features/ledger/utils/ledger-visibility";
import {
  assertRestorable,
  commitRevert,
  commitSubject,
  defaultRevertMessage,
  modifiedTexts,
  planRevert,
  REVERT_MAX_RESTORED_BYTES,
  REVERT_NEWER_CHANGES_HINT,
  REVERT_ORDINARY_COMMIT_HINT,
  REVERT_SWAP_HINT,
  revertChanges,
  revertedFileRenames,
  revertedStatus,
  type GitBlob,
  type RevertOperation,
} from "@/features/ledger/utils/commit-revert";
import {
  byGitPath,
  findCommit,
} from "@/features/gitea/commits/service/commits-service";
import { assertCommitRef } from "@/shared/commit-ref";
import { COMMIT_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";

const workflowLogger = logger.child({ module: "ledger-workflow" });

// Each miss is a real git clone + beancount parse (see beancount-ledger-v2's
// load-cached-ledger-file-map.ts), so directive-count fan-out stays deliberately narrow.
const DIRECTIVE_COUNT_CONCURRENCY = 3;

/** Gitea's refusal of a delete by anyone but the owner, admins included. */
const OWNER_ONLY_REFUSAL = /\bshould be the owner of the repo\b/i;

/**
 * Refuses a description the repository host would reject as a bare
 * "[Description]: MaxSize". Gitea counts characters, not UTF-16 units.
 */
function assertDescriptionLength(description: string | null | undefined) {
  const length = description == null ? 0 : [...description].length;
  if (length > LEDGER_DESCRIPTION_MAX) {
    throw new BadUserInputError(
      `description is ${length} characters; a ledger description can be at most ${LEDGER_DESCRIPTION_MAX}`,
      "description",
    );
  }
}

/**
 * Render an updateLedger preview from the current settings and the caller's
 * input (w23-routine/m13/t002). Only provided (non-null) fields appear — nulls pass
 * through to the commit path unchanged — and a name equal to the current one
 * is no rename, so it renders no change and no URL warning (w31-routine/006). A
 * privacy flip to public is called out in `warnings`, because that is the one
 * update whose blast radius exceeds the ledger itself.
 */
function previewLedgerUpdate(
  current: LedgerData,
  input: UpdateLedgerCommand,
): LedgerUpdatePreview {
  const preview: LedgerUpdatePreview = { warnings: [] };
  if (input.name != null && input.name !== current.name) {
    preview.name = { from: current.name, to: input.name };
    preview.warnings.push(
      `Renaming to ${input.name} changes the ledger's full name and URLs; update pins and links.`,
    );
  }
  if (input.description != null) {
    preview.description = {
      from: current.description ?? null,
      to: input.description,
    };
  }
  if (typeof input.private === "boolean") {
    preview.private = { from: current.private, to: input.private };
    if (current.private && !input.private) {
      preview.warnings.push(MAKE_PUBLIC_WARNING);
    }
  }
  return preview;
}

/** The ledger a name answers with, or `undefined` when none does. */
async function findLedgerByName(
  favaApiClient: FavaApiClient,
  ledgerOwner: string,
  name: string,
): Promise<FavaLedgerPublic | undefined> {
  try {
    return (await unwrapFavaResponse(
      favaApiClient.ledgers.getLedger(ledgerOwner, name),
      "check ledger name",
    )) as FavaLedgerPublic;
  } catch (error) {
    // A miss is the free name the commit's lookup is after.
    if (error instanceof NotFoundError) return undefined;
    throw error;
  }
}

/**
 * The commit's rename check, run for the preview (w31-routine/006). The ledger
 * service's `PUT /ledgers/{owner}/{repo_name}` looks the new name up as the
 * caller and refuses it when a repository answers (`findExistingRepo` and
 * `nameTakenError` in `backend-cluster/ledger/src/api/ledgers.ts`; packages
 * share no code, so this restates them). The host answers a renamed ledger's
 * former name with the ledger it now names, so an answer under another full
 * name is a reserved name rather than a ledger's (w23-routine/061). An answer that is
 * this ledger itself — renaming back to its own former name — leaves the name
 * free, identified as there by the stable numeric id rather than by names.
 */
async function assertRenameTargetFree(
  favaApiClient: FavaApiClient,
  ledgerId: string,
  newName: string,
): Promise<void> {
  const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
  if (newName === ledgerName) return;
  const target = await findLedgerByName(favaApiClient, ledgerOwner, newName);
  if (!target) return;
  const targetId = target.id;
  if (
    typeof targetId === "number" &&
    Number.isSafeInteger(targetId) &&
    targetId > 0
  ) {
    const source = await findLedgerByName(
      favaApiClient,
      ledgerOwner,
      ledgerName,
    );
    if (source?.id === targetId) return;
  }
  const fullName = target.full_name;
  if (
    typeof fullName === "string" &&
    fullName.toLowerCase() !== `${ledgerOwner}/${newName}`.toLowerCase()
  ) {
    throw ledgerNameReservedConflict(
      `'${newName}' is the former name of ${fullName}: links to it redirect there, so the name stays reserved. Choose a different name.`,
    );
  }
  throw ledgerNameExistsConflict();
}

/**
 * Orchestration for the ledger feature. Owns the cross-service coordination the
 * ledger resolvers used to inline (Fava client provisioning, tier checks,
 * locking, DTO mapping) so the resolvers become thin transport adapters.
 *
 * Dependencies are narrow injected interfaces (no `IService`); request data
 * (`userId`) is passed per method; `src/__tests__/architecture.test.ts` holds the layering.
 */
export interface LegacyLedgerMetadata {
  success: boolean;
  data: {
    accounts: string[];
    currencies: string[];
    errors: number;
    options: Pick<
      BeancountOptionsPublic,
      | "name_assets"
      | "name_equity"
      | "name_expenses"
      | "name_income"
      | "name_liabilities"
      | "operating_currency"
    >;
  };
}

export interface ILedgerWorkflow {
  getLegacyJournal(params: {
    identity: Identity;
    args: LegacyJournalQuery;
  }): Promise<LegacyJournalResult>;
  getLegacyMetadata(params: {
    identity: Identity;
    ledgerId?: string | null;
  }): Promise<LegacyLedgerMetadata>;
  createLedger(params: {
    identity: Identity;
    input: CreateLedgerCommand;
    platform?: "web" | "mobile";
  }): Promise<LedgerData>;
  previewLedgerSetup(params: {
    identity: Identity;
    setup: LedgerSetup;
  }): Promise<LedgerSetupPreview & { validation: LedgerSetupValidation }>;
  updateLedger(params: {
    identity: Identity;
    ledgerId: string;
    input: UpdateLedgerCommand;
  }): Promise<LedgerData>;
  deleteLedger(params: {
    identity: Identity;
    ledgerId: string;
    input?: DeleteLedgerCommand;
  }): Promise<DeleteLedgerResult>;
  createLedgerFile(params: {
    identity: Identity;
    ledgerId: string;
    input: CreateLedgerFileCommand;
    platform: "web" | "mobile";
  }): Promise<LedgerFileData>;
  updateLedgerFile(params: {
    identity: Identity;
    ledgerId: string;
    input: UpdateLedgerFileCommand;
    platform: "web" | "mobile";
  }): Promise<LedgerFileData>;
  deleteLedgerFile(params: {
    identity: Identity;
    ledgerId: string;
    input: DeleteLedgerFileCommand;
  }): Promise<DeleteLedgerFileResult>;
  renameLedgerFile(params: {
    identity: Identity;
    ledgerId: string;
    input: RenameLedgerFileCommand;
  }): Promise<RenameLedgerFileResult>;
  /**
   * Rename one account, and every account under it, across the ledger's
   * loaded files in one commit; bank mappings follow (w1/m43).
   */
  renameAccount(params: {
    identity: Identity;
    ledgerId: string;
    input: RenameAccountInput;
  }): Promise<RenameAccountResult>;
  /**
   * Undo one commit as a new commit: each file it touched is set back to its
   * parent's contents, or refused when a later commit changed it (w23-routine/m42).
   */
  revertLedgerCommit(params: {
    identity: Identity;
    ledgerId: string;
    input: RevertLedgerCommitCommand;
  }): Promise<RevertLedgerCommitResult>;
  starLedger(params: {
    identity: Identity;
    ledgerId: string;
  }): Promise<StarLedgerResult>;
  unstarLedger(params: {
    identity: Identity;
    ledgerId: string;
  }): Promise<StarLedgerResult>;

  listLedgers(params: {
    identity: Identity;
    args: ListLedgersParams;
  }): Promise<LedgerData[]>;
  listUserOwnedLedgers(params: {
    identity: Identity;
    args: ListLedgersParams;
  }): Promise<LedgerData[]>;
  /**
   * Support-only: the admin REST surface asks this about an arbitrary user by
   * email, so `userId` is the *subject*, not the caller — there is no caller
   * identity to thread and the per-ledger counts authorize as `systemIdentity`
   * for that subject. Do not reach for this from a request-backed path; those
   * have a real `Identity` and should carry it.
   */
  listUserOwnedLedgersWithDirectiveCounts(params: {
    userId: string;
  }): Promise<LedgerWithDirectiveCountData[]>;
  searchLedgers(params: {
    identity: Identity;
    args: SearchLedgersParams;
  }): Promise<LedgerData[]>;
  getLedger(params: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerData>;
  /**
   * `getLedger` plus the caller's `isStarred`, for the surfaces that return
   * one serialized object (REST and the MCP `metadata` resource). GraphQL
   * resolves the same field on demand.
   */
  getLedgerMetadata(params: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerData>;
  getLedgerFile(params: {
    ledgerId: string;
    identity?: Identity;
    args: GetLedgerFileParams;
  }): Promise<LedgerFileData | null>;
  getLedgerDirContent(params: {
    ledgerId: string;
    identity?: Identity;
    args: GetLedgerDirContentParams;
  }): Promise<LedgerFileData[]>;
  getLedgerAttributes(params: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerAttributesData>;
  getLedgerOptions(params: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerOptionsData>;
  getLedgerFavaOptions(params: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<FavaOptionsData>;
  getLedgerBcioOptions(params: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<BcioOptionsData>;
  isLedgerStarred(params: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<boolean | undefined>;
}

/** Whether this is the one ledger a pinned credential may see. */
const isPin = (identity: Identity, ledger: { fullName: string }): boolean =>
  ledger.fullName === identity.ledgerScope;

/**
 * The credential-pin disclosure ceiling for a catalog read: a pinned
 * credential's catalog is the pin alone. `ledgers` must hold every match that
 * could be the pin; page 1 holds it when present and every later page is
 * empty, so no answer, page signal included, depends on how many other
 * ledgers there are or where the pin sorts among them (w31-routine/448).
 */
const pinnedCatalog = <L extends { fullName: string }>(
  identity: Identity,
  ledgers: readonly L[],
): L[] => ledgers.filter((ledger) => isPin(identity, ledger));

/** A page that {@link pinnedCatalog} leaves empty, answered without a read. */
const isPastPinnedCatalog = (
  identity: Identity,
  { page }: ListLedgersParams,
): boolean => Boolean(identity.ledgerScope) && (page ?? 1) > 1;

/** One ledger-service catalog call. */
type CatalogPageReader = (query: ListLedgersParams) => Promise<LedgerData[]>;

/** Ledgers `[offset, offset + count)` of a catalog. */
interface CatalogWindow {
  offset: number;
  count: number;
}

/**
 * The window a caller's `page`/`limit` asks for when one upstream call cannot
 * serve it: no paging at all means the whole catalog, and a `limit` above
 * GITEA_PAGE_SIZE spans several upstream pages. `null` means one call with
 * the caller's own page, so small-page reads keep exactly the ledger
 * service's semantics.
 */
function catalogWindow({
  page,
  limit,
}: ListLedgersParams): CatalogWindow | null {
  if (page == null && limit == null) return { offset: 0, count: Infinity };
  if (limit == null || limit <= GITEA_PAGE_SIZE) return null;
  // The ledger service parseInt()s both values, and Gitea reads a page below 1
  // as page 1.
  const count = Math.trunc(limit);
  const offset = (Math.max(1, Math.trunc(page ?? 1)) - 1) * count;
  // GraphQL and the owned-ledgers query accept any number. Past 2^53 page
  // arithmetic is inexact, and the ledger service would read the exponent form
  // `1e+21` as page 1, so such a request keeps the single call it always made.
  return Number.isSafeInteger(offset) ? { offset, count } : null;
}

async function readCatalogWindow(
  readPage: CatalogPageReader,
  { offset, count }: CatalogWindow,
): Promise<LedgerData[]> {
  const skip = offset % GITEA_PAGE_SIZE;
  const end = skip + count;
  const ledgers = await readGiteaPages(readPage, {
    firstPage: Math.floor(offset / GITEA_PAGE_SIZE) + 1,
    enough: (read) => read.length >= end,
  });
  return ledgers.slice(skip, end);
}

function readCatalog(
  readPage: CatalogPageReader,
  args: ListLedgersParams,
): Promise<LedgerData[]> {
  const window = catalogWindow(args);
  // A page asked for without a size gets the default size, sent explicitly,
  // so the page signal knows what a full page is (w31-routine/012).
  return window
    ? readCatalogWindow(readPage, window)
    : readPage({ page: args.page, limit: args.limit ?? HOST_DEFAULT_LIMIT });
}

interface CreateRequestRecord {
  requestHash: string;
  status: "in-progress" | "unanswered" | "done";
  ledger?: LedgerData;
  /** The attempts nobody knows the end of; any may have made the ledger. */
  unanswered?: UnansweredCreate[];
}

/**
 * Canonical fingerprint for idempotent `createLedger` requests (w31-routine/503).
 * Uses the same canonicalizer as entry writes (sorted keys, `null`/`undefined`
 * optionals stripped) and normalizes `private` to `input.private ?? true` to
 * match `ledgerCreate.private`.
 */
function createLedgerRequestHash(input: CreateLedgerCommand): string {
  return idempotencyRequestHash({
    name: input.name,
    description: input.description,
    private: input.private ?? true,
    template: input.template,
    setup: input.setup,
    currency: input.currency,
  });
}

function sameCreateLedgerRequest(
  storedHash: string,
  currentHash: string,
): boolean {
  if (storedHash === currentHash) return true;
  // Records written before w31-routine/503 stored raw JSON rather than a
  // canonical SHA-256 digest; re-hash them once so retries spanning the deploy
  // still replay within the 24-hour TTL.
  if (!storedHash.startsWith("{")) return false;
  try {
    const legacy: unknown = JSON.parse(storedHash);
    if (
      !legacy ||
      typeof legacy !== "object" ||
      Array.isArray(legacy) ||
      typeof (legacy as Partial<CreateLedgerCommand>).name !== "string"
    ) {
      return false;
    }
    return (
      createLedgerRequestHash(legacy as CreateLedgerCommand) === currentHash
    );
  } catch {
    return false;
  }
}

/**
 * Search's own arguments, held to the catalog's other lists (w23-routine/019).
 *
 * The repository host refuses a bad `sort` or `mode` itself, but ignores a
 * bad `order`, a `limit` of 0 (returning every match) and a negative id
 * filter, so a typo like `order=dsc` came back as the default with no signal.
 * Checked here so GraphQL, whose `Number` arguments arrive unchecked, refuses
 * the same values the REST and MCP schema do.
 */
function assertSearchArgs(args: SearchLedgersParams): void {
  assertNoNul(args.q, "q");
  assertPageArgs(args);
  for (const field of [
    "uid",
    "priorityOwnerId",
    "teamId",
    "starredBy",
  ] as const) {
    const id = args[field] ?? undefined;
    if (id !== undefined && (!Number.isSafeInteger(id) || id < 1)) {
      throw new BadUserInputError(`${field} must be a positive integer`, field);
    }
  }
  const order = args.order ?? undefined;
  if (order !== undefined && order !== "asc" && order !== "desc") {
    throw new BadUserInputError('order must be "asc" or "desc"', "order");
  }
}

/**
 * Refuse file text holding an amount past the engine's 28 digits (w23-routine/081).
 * These mutations also carry binary uploads (receipt PDFs from the file
 * uploader), which never reach the engine as amounts and skip the scan.
 * The refusal names the file and line, as REST and MCP do (w31-routine/438).
 */
function assertFileTextFitsEngineDecimal(
  base64Content: string,
  path: string,
): void {
  const bytes = Buffer.from(base64Content.replace(/\s/g, ""), "base64");
  if (!isUtf8(bytes)) return;
  assertAmountsFitEngineDecimal(bytes.toString("utf-8"), {
    path,
    field: "content",
  });
}

export class LedgerWorkflow implements ILedgerWorkflow {
  constructor(
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly giteaClientFactory: IGiteaClientFactory,
    private readonly plaidClient: IPlaidClient,
    private readonly tiers: TierDeps,
    private readonly ledgerDataService: ILedgerDataService,
    private readonly models: Pick<
      IModels,
      | "user"
      | "paidCustomer"
      | "plaidItem"
      | "oauthGrant"
      | "apiKey"
      | "receiptCleanup"
    >,
    private readonly db: DbExecutor,
    private readonly config: Pick<AppConfig, "gitea">,
    private readonly authorization: IAuthorizationService,
    /** Strict store for creation idempotency records (ADR026); optional so
     * requestId-less creation works in consumers that do not wire Redis. */
    private readonly createIdempotencyStore?: Pick<
      CacheHelper,
      "getStrict" | "setStrict" | "delStrict"
    >,
    /** The rename reads and commits through the repo service (w1/m43); a
     * composition without it has no rename. */
    private readonly accountRename?: IAccountRenameWorkflow,
    /** Told when a ledger is renamed or deleted; absent where no credential
     * pin is resolved. */
    private readonly pinCache?: LedgerPinCache,
  ) {}

  private async authorizeContent(
    identity: Identity | undefined,
    ledgerId: string,
    action:
      | typeof AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ
      | typeof AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ
      | typeof AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
  ): Promise<void> {
    await this.authorization.authorizeOrThrow({
      principal: identity ?? anonymousPrincipal(),
      action,
      resource: ledgerResource(ledgerId),
    });
  }

  async getLegacyMetadata({
    identity,
    ledgerId,
  }: {
    identity: Identity;
    ledgerId?: string | null;
  }): Promise<LegacyLedgerMetadata> {
    const target = await resolveLegacyLedgerId(
      this.favaClientFactory,
      this.authorization,
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
    );
    const client = await this.favaClientFactory.getPublicApiClient(
      target,
      identity.userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(target);
    const [options, attributes, errors] = await Promise.all([
      unwrapFavaResponse(
        client.reports.getLedgerOptions(ledgerOwner, ledgerName),
        "get the ledger data",
      ),
      unwrapFavaResponse(
        client.reports.getLedgerAttributes(ledgerOwner, ledgerName),
        "get the ledger data",
      ),
      unwrapFavaResponse(
        client.reports.getLedgerErrors(ledgerOwner, ledgerName),
        "get the ledger data",
      ),
    ]);
    return {
      success: true,
      data: {
        accounts: attributes.accounts,
        currencies: attributes.currencies,
        errors: errors.length,
        options: {
          name_assets: options.name_assets,
          name_equity: options.name_equity,
          name_expenses: options.name_expenses,
          name_income: options.name_income,
          name_liabilities: options.name_liabilities,
          operating_currency: options.operating_currency,
        },
      },
    };
  }

  async getLegacyJournal({
    identity,
    args,
  }: {
    identity: Identity;
    args: LegacyJournalQuery;
  }): Promise<LegacyJournalResult> {
    const userId = identity.userId;
    const ledgerId = await resolveLegacyLedgerId(
      this.favaClientFactory,
      this.authorization,
      identity,
      undefined,
      AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
    );
    const { ledgerOwner, ledgerName: repoName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const query = {
      first: args.first,
      after: args.after,
      last: args.last,
      before: args.before,
      detailed: args.detailed,
      search_query: args.searchQuery,
      account_filter: args.accountFilter,
      amount_min: args.amountMin,
      amount_max: args.amountMax,
      entry_types: args.entryTypes?.join(","),
      sort_by: args.sortBy,
      sort_order: args.sortOrder,
      group_by: args.groupBy,
    };

    const resp = await favaApiClient.legacy
      .getLegacyJournal(ledgerOwner, repoName, query)
      .catch(rethrowFavaError("get the legacy journal"));

    await unwrapFavaResponse(resp, "get the legacy journal");
    const result = resp.data as {
      data: Parameters<typeof enhanceLegacyJournal>[0];
    };
    return enhanceLegacyJournal(result.data, args);
  }

  // --- Mutations ---------------------------------------------------------

  async createLedger({
    identity,
    input,
    platform = "web",
  }: {
    identity: Identity;
    input: CreateLedgerCommand;
    platform?: "web" | "mobile";
  }): Promise<LedgerData> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_CREATE,
      resource: userResource(identity.userId),
    });
    // A created ledger lands outside the pin, so a pinned credential could
    // never see, use, or delete what it created — refuse instead (w23-routine/086).
    if (identity.ledgerScope !== undefined) {
      throw new ForbiddenError(
        `Ledger creation is not allowed for a credential pinned to ${identity.ledgerScope}`,
        "ledger",
        "Use a credential without a ledger pin to create ledgers.",
      );
    }
    const userId = identity.userId;
    assertDescriptionLength(input.description);
    if (input.setup && input.template) {
      throw new ValidationError(
        "setup",
        "setup and template are mutually exclusive",
      );
    }
    if (input.requestId != null) {
      // An empty or whitespace-only id would silently turn idempotency off
      // below or share a blank Redis key across callers (w21/203, w31-routine/044).
      assertRequestId(input.requestId);
    }
    // w3-routine/m62: `currency` only re-denominates the STARTER template. Omitted,
    // the request creates exactly what it did before the field existed, so
    // installed clients that never send it are unaffected.
    if (input.currency != null) {
      if (input.setup || input.template === LedgerTemplate.SAMPLE) {
        throw new ValidationError(
          "currency",
          "currency applies to a STARTER ledger only; a setup takes setup.operatingCurrency and SAMPLE stays in USD",
        );
      }
      if (!isSupportedCurrency(input.currency)) {
        throw new ValidationError(
          "currency",
          `Unsupported currency "${echoValue(input.currency)}"; use an ISO 4217 code a new ledger can take`,
        );
      }
    }
    const files = input.setup
      ? buildLedgerFiles(input.setup)
      : input.template === LedgerTemplate.SAMPLE
        ? ledgerWithMultipleFilesTemplate
        : input.currency != null
          ? starterLedgerTemplate(input.currency)
          : defaultLedgerTemplate;
    // ADR026: a setup's files are validated before the ledger service is
    // called, so a new ledger never starts with a bean-check error (w23-routine/048).
    if (input.setup) {
      const validation = await this.checkSetupFiles(userId, files);
      if (!validation.ok) {
        const [first] = validation.errors;
        throw new ValidationError(
          "setup",
          `the ledger this setup creates would not load: ${first.message}${
            first.source ? ` (${first.source})` : ""
          }`,
        );
      }
    }
    const ledgerCreate: LedgerCreate = {
      name: input.name,
      description: input.description,
      // A ledger is financial records: an omitted or null `private` keeps it
      // private. Left unset, the repository host would create it public
      // (w1/173). Publishing takes an explicit `private: false`.
      private: input.private ?? true,
      files,
    };

    const lockKey = LOCK_KEYS.LEDGER.create(userId);
    const creation = lock.acquire(lockKey, async () => {
      // Idempotent creation (ADR026): inside the per-user lock, a repeated
      // requestId with the same request returns the original ledger, the
      // same id with a different request is a validation error, and a repeat
      // while the first attempt runs reports in-progress instead of creating
      // a second ledger. Records expire after 24 hours. An attempt that was
      // sent and never answered leaves the id with what tells its ledger from
      // any other, and a repeat looks for that ledger before it creates one.
      const store = this.createIdempotencyStore;
      const idempotency =
        input.requestId && store
          ? {
              store,
              key: CACHE_KEYS.ledger.createRequestByUserAndId(
                userId,
                input.requestId,
              ),
              hash: createLedgerRequestHash(input),
            }
          : null;
      const run: EntryWriteRun<UnansweredCreate> = { unanswered: [] };
      if (idempotency) {
        const raw = await idempotency.store.getStrict<string>(idempotency.key);
        const record = raw ? (JSON.parse(raw) as CreateRequestRecord) : null;
        if (record) {
          if (!sameCreateLedgerRequest(record.requestHash, idempotency.hash)) {
            throw new ValidationError(
              "requestId",
              "requestId was already used with a different creation request",
            );
          }
          if (record.status === "done" && record.ledger) {
            return record.ledger;
          }
          if (record.status !== "unanswered") throw creationInProgress();
          run.unanswered.push(...(record.unanswered ?? []));
        }
        await idempotency.store.setStrict(
          idempotency.key,
          JSON.stringify({
            requestHash: idempotency.hash,
            status: "in-progress",
          }),
          TTL.HOUR_24,
        );
      }

      let ledger: LedgerData;
      try {
        const { favaApiClient, favaUser } =
          await this.favaClientFactory.getApiContext(userId);
        const findMade = async () => {
          if (run.unanswered.length === 0) return undefined;
          const found = await findLedgerByName(
            favaApiClient,
            favaUser.username,
            input.name,
          );
          if (!found) return undefined;
          const gitea = await this.giteaClientFactory.getUserApiClient(userId);
          if (!(await isCreatedBy(run.unanswered, found, gitea))) {
            return undefined;
          }
          return mapToLedger(
            found,
            this.config.gitea,
            effectiveCapabilities(identity),
          );
        };

        // Tier enforcement + Fava ledger creation lives in the cross-service
        // operation (still shared with the auth signup flow); the workflow owns
        // the lock + client provisioning around it.
        const create = () =>
          createLedgerOperation({
            favaApiClient,
            models: this.models,
            postgresDb: this.db,
            ...this.tiers,
            config: this.config,
            ledgerCreate,
            userId,
            platform,
            capabilities: effectiveCapabilities(identity),
            run,
          });
        // Asked before the plan's limit, which the ledger found counts towards.
        ledger = await unconfirmedWhileOpen(
          run,
          async () =>
            (await findMade()) ??
            (await create().catch(async (error: unknown) => {
              // An earlier attempt may have made it since it was asked about.
              const taken =
                error instanceof ConflictError ||
                error instanceof ResourceLimitReachedError;
              const made = taken ? await findMade() : undefined;
              if (!made) throw error;
              return made;
            })),
        );
      } catch (error) {
        // A refused or failed attempt is finished, not in progress: release
        // the requestId so the documented retry runs again and returns its
        // real outcome instead of CONFLICT for 24 hours (w23-routine/008). Still
        // inside the per-user lock, so no concurrent attempt can slip in.
        // The attempt's own error is what the caller needs; a failed release
        // is logged by the strict store and must not replace it.
        if (idempotency) {
          const { store, key, hash } = idempotency;
          const { unanswered } = run;
          await (
            unanswered.length > 0
              ? store.setStrict(
                  key,
                  JSON.stringify({
                    requestHash: hash,
                    status: "unanswered",
                    unanswered,
                  }),
                  TTL.HOUR_24,
                )
              : store.delStrict(key)
          ).catch(() => undefined);
        }
        // Without an id, a repeat finds the name taken.
        throw error instanceof UnconfirmedWriteError
          ? error.withHint(idempotency ? REPEAT_UNDER_ID_HINT : REPEATABLE_HINT)
          : error;
      }

      if (idempotency) {
        await idempotency.store.setStrict(
          idempotency.key,
          JSON.stringify({
            requestHash: idempotency.hash,
            status: "done",
            ledger,
          }),
          TTL.HOUR_24,
        );
      }
      return ledger;
    });
    if (input.requestId == null) return creation;
    // An attempt holds the lock for as long as it waits for the ledger service,
    // which is longer than a repeat waits for the lock.
    return creation.catch((error: unknown) => {
      throw isLockTimeout(error) ? creationInProgress() : error;
    });
  }

  async previewLedgerSetup({
    identity,
    setup,
  }: {
    identity: Identity;
    setup: LedgerSetup;
  }): Promise<LedgerSetupPreview & { validation: LedgerSetupValidation }> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_CREATE,
      resource: userResource(identity.userId),
    });
    const preview = previewLedgerSetup(setup);
    return {
      ...preview,
      validation: await this.checkSetupFiles(identity.userId, preview.files),
    };
  }

  /**
   * bean-check over the files a setup would create, through the ledger
   * service's repository-free check: the preview reports it and creation
   * refuses on it, as ADR026 requires (w23-routine/048).
   */
  private async checkSetupFiles(
    userId: string,
    files: Record<string, string>,
  ): Promise<LedgerSetupValidation> {
    const { favaApiClient } =
      await this.favaClientFactory.getApiContext(userId);
    const errors = toBeanCheckErrors(
      await unwrapFavaResponse(
        favaApiClient.reports.checkLedgerFiles({
          files: Object.entries(files).map(([path, text]) => ({
            path,
            content: Buffer.from(text, "utf8").toString("base64"),
          })),
        }),
        "check setup files",
      ),
    );
    return {
      ok: errors.length === 0,
      errors: errors.map(({ message, source }) => ({
        message,
        ...(source !== undefined && { source }),
      })),
    };
  }

  async updateLedger({
    identity,
    ledgerId,
    input,
  }: {
    identity: Identity;
    ledgerId: string;
    input: UpdateLedgerCommand;
  }): Promise<LedgerData> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_UPDATE,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    assertDescriptionLength(input.description);
    const dryRun = input.dryRun === true;
    if (dryRun) {
      // The preview reads the current settings through the same getter the
      // reads use and renders the diff; the PUT below never runs (w23-routine/m13/t002).
      // Authorization stays the commit's: previewing admin changes requires
      // admin, exactly as committing them does, and the name check runs under
      // the caller's ledger credentials, as the commit's does (w31-routine/006).
      const current = await this.getLedger({ ledgerId, identity });
      if (input.name != null && input.name !== current.name) {
        await assertRenameTargetFree(
          await this.favaClientFactory.getPublicApiClient(ledgerId, userId),
          ledgerId,
          input.name,
        );
      }
      return {
        ...current,
        dryRun: true,
        preview: previewLedgerUpdate(current, input),
      };
    }
    const ledgerUpdate: LedgerUpdate = {
      name: input.name,
      description: input.description,
      private: input.private,
    };
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const data = await explainUnconfirmed(REPEATABLE_HINT, () =>
      unwrapFavaResponse(
        favaApiClient.ledgers.updateLedger(
          ledgerOwner,
          ledgerName,
          ledgerUpdate,
        ),
        "update ledger",
      ),
    );

    if (!data) {
      throw new InternalServerError("Failed to update ledger");
    }
    if (input.name != null) this.pinCache?.forget();

    return {
      ...mapToLedger(
        data as FavaLedgerPublic,
        this.config.gitea,
        effectiveCapabilities(identity),
      ),
      dryRun: false,
    };
  }

  async deleteLedger({
    identity,
    ledgerId,
    input,
  }: {
    identity: Identity;
    ledgerId: string;
    input?: DeleteLedgerCommand;
  }): Promise<DeleteLedgerResult> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
      resource: ledgerResource(ledgerId),
    });
    // The preview reads the ledger that would be destroyed and renders the
    // summary; nothing below the preview branch runs — no revocation, no
    // Plaid cleanup, no delete (w23-routine/m13/t003). Authorization stays the
    // commit's: previewing a destroy requires destroy authority.
    if (input?.dryRun === true) {
      const current = await this.getLedger({ ledgerId, identity });
      const { warnings, ...elsewhere } = await this.previewBanksElsewhere(
        identity,
        ledgerId,
      );
      const preview: LedgerDeletePreview = {
        ledgerId,
        name: current.name,
        description: current.description ?? null,
        private: current.private,
        empty: current.empty,
        size: current.size,
        ...elsewhere,
        warnings: [
          `This would permanently delete ${ledgerId}, including its full history. This cannot be undone.`,
          "Any linked bank connections would be revoked and their synced items removed.",
          ...warnings,
        ],
      };
      return { ledgerId, dryRun: true, preview };
    }
    const userId = identity.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    // Resolve the numeric Gitea repo id (the FK plaid_items.ledger_repo_id
    // uses, and the repository a credential is pinned to) while the repo
    // still exists — getLedger 404s once it's gone, so this must happen before
    // the delete call below. Best-effort: a failure here only skips local
    // Plaid and credential cleanup and leaves the ledger's receipts in
    // storage, it must not block ledger deletion itself (which never depended
    // on this lookup before).
    const repo = await this.resolveLedgerRepo(
      favaApiClient,
      ledgerOwner,
      ledgerName,
    );

    if (repo !== null) {
      await queueReceiptCleanup(this.models, this.db, repo);
    }

    // The repository goes first: until it is gone, nothing that cannot be
    // undone happens to the ledger's bank connections or credentials.
    try {
      await explainUnconfirmed(REPEATABLE_HINT, () =>
        unwrapFavaResponse(
          favaApiClient.ledgers.deleteLedger(ledgerOwner, ledgerName),
          "delete ledger",
        ),
      );
    } catch (error) {
      if (
        error instanceof ForbiddenError &&
        OWNER_ONLY_REFUSAL.test(error.message)
      ) {
        throw new ForbiddenError(
          `Only the owner of ${ledgerId} can delete it`,
          "ledger",
          "Ask the ledger's owner to delete it.",
        );
      }
      // Any failure but a refusal may have come after the delete took effect.
      if (
        error instanceof ForbiddenError ||
        repo === null ||
        !(await this.isConfirmedGone(repo.ledgerRepoId))
      ) {
        throw error;
      }
    }
    this.pinCache?.forget();

    if (repo !== null) {
      await removeBankConnections(
        {
          models: this.models,
          db: this.db,
          plaidClient: this.plaidClient,
          log: workflowLogger,
          during: "ledger deletion",
        },
        { ledgerRepoId: repo.ledgerRepoId, ledgerId },
      );
      await revokePinnedCredentials(this.models, this.db, {
        ledgerRepoId: repo.ledgerRepoId,
        ledgerId,
      });
    }

    return { ledgerId, dryRun: false };
  }

  /**
   * The caller's own banks on a ledger that other ledgers of theirs have too. What
   * another member has elsewhere is theirs to know, and is not read.
   */
  private async previewBanksElsewhere(
    identity: Identity,
    ledgerId: string,
  ): Promise<Pick<LedgerDeletePreview, "banksElsewhere" | "warnings">> {
    const { favaClientFactory, models, db, authorization } = this;
    let banks;
    try {
      const favaApiClient = await favaClientFactory.getPublicApiClient(
        ledgerId,
        identity.userId,
      );
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const { id } = await unwrapFavaResponse(
        favaApiClient.ledgers.getLedger(ledgerOwner, ledgerName),
        "get ledger",
      );
      banks = await models.plaidItem.getByLedgerRepoIdAndUserId(
        db,
        id,
        identity.userId,
      );
    } catch (error) {
      workflowLogger.warn("Could not read a ledger's banks for a preview", {
        ledgerId,
        error: summarizeHttpError(error),
      });
      return { warnings: [] };
    }
    const deps = { favaClientFactory, models, db, authorization };
    const found = await Promise.all(
      banks.map(async (bank) => ({
        institutionName: bank.institutionName,
        alsoConnectedTo: await alsoConnectedTo(deps, identity, bank),
      })),
    );
    const known = found.flatMap(({ institutionName, alsoConnectedTo }) =>
      alsoConnectedTo ? [{ institutionName, alsoConnectedTo }] : [],
    );
    return {
      banksElsewhere:
        known.length === found.length
          ? known.filter((bank) => bank.alsoConnectedTo.length > 0)
          : undefined,
      warnings: found.flatMap((bank) =>
        alsoConnectedWarnings(bank.institutionName, bank.alsoConnectedTo),
      ),
    };
  }

  private async resolveLedgerRepo(
    favaApiClient: FavaApiClient,
    ledgerOwner: string,
    ledgerName: string,
  ): Promise<Omit<OwnedLedger, "ledgerId"> | null> {
    try {
      const data = await unwrapFavaResponse(
        favaApiClient.ledgers.getLedger(ledgerOwner, ledgerName),
        "get ledger",
      );
      return { ledgerRepoId: data.id, createdAt: data.created_at };
    } catch (error) {
      workflowLogger.warn(
        "Failed to resolve ledgerRepoId before ledger delete; skipping local Plaid and credential cleanup, and its receipts are not queued for deletion",
        { ledgerOwner, ledgerName, error },
      );
      return null;
    }
  }

  /** Whether the host says that the ledger is gone; a failed lookup does not. */
  private async isConfirmedGone(ledgerRepoId: number): Promise<boolean> {
    try {
      return await isLedgerGone(
        this.favaClientFactory.getAdminClient(),
        ledgerRepoId,
      );
    } catch (error) {
      workflowLogger.warn(
        "Could not tell whether a ledger whose delete failed is gone; its bank connections and pinned credentials stay",
        { ledgerRepoId, error: summarizeHttpError(error) },
      );
      return false;
    }
  }

  async createLedgerFile({
    identity,
    ledgerId,
    input,
    platform,
  }: {
    identity: Identity;
    ledgerId: string;
    input: CreateLedgerFileCommand;
    platform: "web" | "mobile";
  }): Promise<LedgerFileData> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    // A new file: its name has to work on every checkout (w23-routine/054).
    assertPortableRepoPath(input.path);
    assertExplicitFileContentSize(input.content, "base64", input.path);
    assertFileTextFitsEngineDecimal(input.content, input.path);
    const fileOptions: LedgerCreateFileOptions = {
      path: input.path,
      content: input.content,
      message: input.message,
    };
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    // Nor be one an existing file's on macOS and Windows (w21/770).
    await assertNoPortableTwin(input.path, (dir) =>
      unwrapFavaResponse(
        favaApiClient.ledgers.getLedgerDirContent(
          ledgerOwner,
          ledgerName,
          filterNullish({ dir_path: dir }),
        ),
        "check new file path",
      ),
    );
    const data = await this.writeGuarded(ledgerId, () =>
      unwrapFavaResponse(
        favaApiClient.ledgers.createLedgerFile(
          ledgerOwner,
          ledgerName,
          fileOptions,
          directiveLimitExemptParams(platform),
        ),
        "create ledger file",
        (cause) => operationNotAllowedFromCause("create ledger file", cause),
      ),
    );

    return this.withNotLoaded(
      identity,
      ledgerId,
      input.path,
      input.content,
      mapToLedgerFileContent(data),
    );
  }

  async updateLedgerFile({
    identity,
    ledgerId,
    input,
    platform,
  }: {
    identity: Identity;
    ledgerId: string;
    input: UpdateLedgerFileCommand;
    platform: "web" | "mobile";
  }): Promise<LedgerFileData> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    assertSafeRepoPath(input.path);
    assertBlobShaFormat(input.sha);
    assertExplicitFileContentSize(input.content, "base64", input.path);
    assertFileTextFitsEngineDecimal(input.content, input.path);
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const fileOptions: LedgerUpdateFileOptions = {
      path: input.path,
      content: input.content,
      sha: input.sha,
      message: input.message,
    };
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const data = await this.writeGuarded(ledgerId, () =>
      unwrapFavaResponse(
        favaApiClient.ledgers.updateLedgerFile(
          ledgerOwner,
          ledgerName,
          fileOptions,
          directiveLimitExemptParams(platform),
        ),
        "update ledger file",
        (cause) => operationNotAllowedFromCause("update ledger file", cause),
      ),
    );

    return this.withNotLoaded(
      identity,
      ledgerId,
      input.path,
      input.content,
      mapToLedgerFileContent(data),
    );
  }

  /** One file write in its turn: a create, or one that takes the file's `sha`. */
  private writeGuarded<T>(
    ledgerId: string,
    write: () => Promise<T>,
  ): Promise<T> {
    return explainUnconfirmed(GUARDED_FILES_HINT, () =>
      inLedgerWriteTurn(ledgerId, write),
    );
  }

  /**
   * The written file named in `notLoaded` when no loaded file includes it,
   * as REST and MCP report it (w1/227). GraphQL content travels as base64.
   */
  private async withNotLoaded(
    identity: Identity,
    ledgerId: string,
    path: string,
    base64Content: string,
    file: LedgerFileData,
  ): Promise<LedgerFileData> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const notLoaded = await unloadedLedgerFiles(
      {
        ledgerRepo: {
          projectedSourceFiles: async ({ overlays }) =>
            unwrapFavaResponse(
              (
                await this.favaClientFactory.getPublicApiClient(
                  ledgerId,
                  identity.userId,
                )
              ).reports.getProjectedSourceFiles(ledgerOwner, ledgerName, {
                files: overlays.map((overlay) => ({
                  path: overlay.path,
                  content: base64Content,
                })),
              }),
              "list projected source files",
            ),
        },
      },
      identity,
      ledgerId,
      [
        {
          path,
          content: Buffer.from(base64Content, "base64").toString("utf8"),
        },
      ],
    );
    return notLoaded.length > 0 ? { ...file, notLoaded } : file;
  }

  async deleteLedgerFile({
    identity,
    ledgerId,
    input,
  }: {
    identity: Identity;
    ledgerId: string;
    input: DeleteLedgerFileCommand;
  }): Promise<DeleteLedgerFileResult> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource(ledgerId),
    });
    const userId = identity.userId;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    assertSafeRepoPath(input.path);
    assertKeepsEntryPoint(input.path, "deleted");
    assertBlobShaFormat(input.sha);

    const fileOptions: LedgerDeleteFileOptions = {
      path: input.path,
      sha: input.sha,
      message: input.message,
    };
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const access = deleteGuardFileAccess(
      favaApiClient,
      ledgerOwner,
      ledgerName,
    );
    return this.writeGuarded(ledgerId, async () => {
      if (input.removeIncludes) {
        // The exact include lines go in the delete's own commit, rewritten by
        // the planner the REST and MCP paths share.
        const removals = await planIncludeRemovals({
          ...access,
          deletedPaths: [input.path],
        });
        if (removals.length > 0) {
          const deleted = await unwrapFavaResponse(
            favaApiClient.ledgers.changeLedgerFiles(ledgerOwner, ledgerName, {
              files: [
                { operation: "delete", path: input.path, sha: input.sha },
                ...removals.map(({ path, content, sha }) => ({
                  operation: "update" as const,
                  path,
                  content: Buffer.from(content, "utf-8").toString("base64"),
                  sha,
                })),
              ],
              message: input.message ?? `Delete ${input.path}`,
            }),
            "delete ledger file",
            (cause) =>
              operationNotAllowedFromCause("delete ledger file", cause),
          );
          return {
            path: input.path,
            ...(deleted?.commit && { commit: deleted.commit }),
          };
        }
      }
      // The same guard as the repo-service path (w23-routine/m4/t002): deleting a
      // still-included file refuses naming the includers and this mutation's
      // `removeIncludes` (w31-routine/398).
      refuseDanglingDeletes(
        await findDanglingDeleteIncluders({
          ...access,
          deletedPaths: [input.path],
        }),
        "removeIncludes",
      );
      const deleted = await unwrapFavaResponse(
        favaApiClient.ledgers.deleteLedgerFile(
          ledgerOwner,
          ledgerName,
          fileOptions,
        ),
        "delete ledger file",
        (cause) => operationNotAllowedFromCause("delete ledger file", cause),
      );

      return {
        path: input.path,
        ...(deleted?.commit && { commit: deleted.commit }),
      };
    });
  }

  /**
   * The ledger's own checks, as the write-verdict helpers read them: the
   * current errors through the data service, bean-check over projected files
   * through the ledger service, and what the budget check reads (the ledger's
   * accounts, the opens and closes under a budgeted account, the written files
   * as they stand and the files the ledger would load). The write is authorized
   * by the caller.
   *
   * Both `revertLedgerCommit` (w31-routine/171, w31-routine/601) and
   * `renameLedgerFile` (w31-routine/619) need budget validation: a revert can
   * strand or restore a budget, and renaming an unloaded file into a path
   * matched by an existing glob `include` newly loads it and can activate an
   * unopened, closed-account, or wrong-currency budget.
   */
  private validationServices(
    ledgerId: string,
    identity: Identity,
  ): FileWriteGateServices {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = () =>
      this.favaClientFactory.getPublicApiClient(ledgerId, identity.userId);
    // `null` projects a deletion.
    const projected = (overlays: FileOverlay[]) => ({
      files: overlays.map((overlay) => ({
        path: overlay.path,
        content:
          overlay.content === null
            ? null
            : Buffer.from(overlay.content, "utf8").toString("base64"),
      })),
    });
    return {
      ledgerData: this.ledgerDataService,
      ledgerRepo: {
        checkProjectedFiles: async ({ overlays }) =>
          unwrapFavaResponse(
            (await client()).reports.checkProjectedErrors(
              ledgerOwner,
              ledgerName,
              projected(overlays),
            ),
            "check projected files",
          ),
        // A file the write creates is not there, so it is not returned.
        getFilesContent: async ({ paths }) =>
          (
            await unwrapFavaResponse(
              (await client()).ledgers.getLedgerFilesContent(
                ledgerOwner,
                ledgerName,
                { files: [...new Set(paths)] },
              ),
              "read ledger files",
            )
          ).map((file) => ({
            path: file.path,
            sha: file.sha,
            content: decodeFileContent(file).content,
          })),
        projectedSourceFiles: async ({ overlays }) =>
          unwrapFavaResponse(
            (await client()).reports.getProjectedSourceFiles(
              ledgerOwner,
              ledgerName,
              projected(overlays),
            ),
            "list projected source files",
          ),
      },
      ledgerAccount: {
        getAccounts: async () =>
          Object.keys(
            await unwrapFavaResponse(
              (await client()).reports.getLedgerAccounts(
                ledgerOwner,
                ledgerName,
              ),
              "get ledger accounts",
            ),
          ),
        getOpensUnder: async (_owner, _name, account) =>
          ledgerOpensUnder(await client(), ledgerOwner, ledgerName, account),
        getClosesUnder: async (_owner, _name, account) =>
          ledgerClosesUnder(await client(), ledgerOwner, ledgerName, account),
      },
    };
  }

  async renameAccount(params: {
    identity: Identity;
    ledgerId: string;
    input: RenameAccountInput;
  }): Promise<RenameAccountResult> {
    if (!this.accountRename) {
      throw new Error("Account rename is not wired in this composition");
    }
    return this.accountRename.renameAccount(params);
  }

  async renameLedgerFile({
    identity,
    ledgerId,
    input,
  }: {
    identity: Identity;
    ledgerId: string;
    input: RenameLedgerFileCommand;
  }): Promise<RenameLedgerFileResult> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource(ledgerId),
    });
    const rename = async () => {
      // The moved file's errors move with it: they are not new for having a new
      // path. A dry run changes nothing, so reading the errors around it would
      // always read clean: the preview projects the rename and says what the
      // commit will say (w1/236).
      const { written, validation } = await runWriteWithValidation({
        services: this.validationServices(ledgerId, identity),
        identity,
        ledgerId,
        previewing: input.dryRun === true,
        renames: new Map([[input.oldPath, input.newPath]]),
        run: (onProjectedFiles) =>
          this.moveLedgerFile({ identity, ledgerId, input, onProjectedFiles }),
      });
      return { ...written, validation };
    };
    return input.dryRun
      ? rename()
      : explainUnconfirmed(REPEATABLE_HINT, () =>
          inLedgerWriteTurn(ledgerId, rename),
        );
  }

  private async moveLedgerFile({
    identity,
    ledgerId,
    input,
    onProjectedFiles,
  }: {
    identity: Identity;
    ledgerId: string;
    input: RenameLedgerFileCommand;
    onProjectedFiles: (overlays: FileOverlay[]) => Promise<void>;
  }): Promise<Omit<RenameLedgerFileResult, "validation">> {
    const userId = identity.userId;
    assertSafeRepoPath(input.oldPath, "oldPath");
    assertPortableRepoPath(input.newPath, "newPath");
    assertKeepsEntryPoint(input.oldPath, "renamed", "oldPath");
    if (input.oldPath === input.newPath) {
      throw new BadUserInputError("oldPath and newPath are the same file");
    }
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    const oldFile = await unwrapFavaResponse(
      favaApiClient.ledgers.getLedgerFile(ledgerOwner, ledgerName, {
        path: input.oldPath,
      }),
      "read ledger file for rename",
      (cause) =>
        operationNotAllowedFromCause("read ledger file for rename", cause),
    );
    if (
      oldFile?.type === "dir" ||
      (!oldFile &&
        (await this.isExistingDirectory(
          favaApiClient,
          ledgerOwner,
          ledgerName,
          input.oldPath,
          "read ledger file for rename",
          (cause) =>
            operationNotAllowedFromCause("read ledger file for rename", cause),
        )))
    ) {
      throw new BadUserInputError(
        `${input.oldPath} is a directory, not a file`,
        "oldPath",
        RENAME_DIRECTORY_HINT,
      );
    }
    if (!oldFile) {
      // NOT_FOUND, as a missing file is on every read and edit path; it was
      // BAD_USER_INPUT here alone (w5/051).
      throw new NotFoundError("File", input.oldPath);
    }
    const existingTarget = await unwrapFavaResponse(
      favaApiClient.ledgers.getLedgerFile(ledgerOwner, ledgerName, {
        path: input.newPath,
      }),
      "read ledger file for rename",
      (cause) =>
        operationNotAllowedFromCause("read ledger file for rename", cause),
    );
    if (existingTarget) {
      throw new BadUserInputError(
        `${input.newPath}: file already exists; rename refused so ${input.oldPath} keeps its content`,
      );
    }

    // Find every includer whose `include` line still points at oldPath, so
    // the rename either refuses or rewrites them in the same commit instead
    // of leaving a stale reference behind. A `.txt` the ledger loads is one
    // (w31-routine/023).
    const { includers, allFiles } = await scanLedgerIncluders(
      (dir) =>
        unwrapFavaResponse(
          favaApiClient.ledgers.getLedgerDirContent(ledgerOwner, ledgerName, {
            ...(dir === undefined ? {} : { dir_path: dir }),
          }),
          "list ledger files for rename",
          (cause) =>
            operationNotAllowedFromCause("list ledger files for rename", cause),
        ),
      () =>
        unwrapFavaResponse(
          favaApiClient.reports.getLedgerSourceFiles(ledgerOwner, ledgerName),
          "list ledger source files for rename",
        ),
    );
    const keptFiles = allFiles.filter((path) => path !== input.oldPath);
    // Nor be one a kept file's on macOS and Windows (w23-routine/068). The file
    // renamed is gone, so changing only its own letter case is not a twin.
    await assertNoPortableTwin(input.newPath, listingOf(keptFiles));
    // But the commit is checked against the tree that still holds it, so it
    // blocks a path beneath itself, and a folder only it holds blocks a file
    // there (w31-routine/459).
    const outside = input.newPath.startsWith(`${input.oldPath}/`)
      ? input.oldPath
      : input.newPath;
    assertNotBlockedByDeleted(
      input.newPath,
      [input.oldPath],
      `Git checks ${input.newPath} against the tree the rename starts from, where ${input.oldPath} still stands. Rename in two calls: first to an interim path outside ${outside}, then from there to ${input.newPath}.`,
    );
    // An include names a file relative to the file that declares it, so it
    // is matched on what it resolves to, not on its text (w23-routine/029).
    const namesOldPath = (
      includingPath: string,
      include: IncludeLine | null,
    ) =>
      include && includedPath(includingPath, include.target) === input.oldPath
        ? include
        : null;
    let includingFiles: {
      path: string;
      content: string;
      lossy: boolean;
      sha: string;
    }[] = [];
    // A glob can't be rewritten for one file; refuse when the file falls out
    // of a pattern that includes it today.
    const lostGlobs: string[] = [];
    const candidates = includers.filter(
      (path) => path !== input.oldPath && path !== input.newPath,
    );
    if (candidates.length > 0) {
      const contents = await unwrapFavaResponse(
        favaApiClient.ledgers.getLedgerFilesContent(ledgerOwner, ledgerName, {
          files: candidates,
        }),
        "read ledger files for rename",
        (cause) =>
          operationNotAllowedFromCause("read ledger files for rename", cause),
      );
      includingFiles = (contents ?? [])
        .map((file) => ({
          path: file.path,
          ...decodeFileContent(file),
          sha: file.sha,
        }))
        .filter(({ path, content }) => {
          let referencesOldPath = false;
          for (const { include } of scanIncludeLines(content)) {
            if (!include || isUrlTarget(include.target)) continue;
            if (namesOldPath(path, include)) {
              referencesOldPath = true;
              continue;
            }
            const pattern = resolveIncludeTarget(path, include.target);
            if (
              isGlobPattern(pattern) &&
              globMatches(pattern, input.oldPath) &&
              !globMatches(pattern, input.newPath)
            )
              lostGlobs.push(`${path} (include "${include.target}")`);
          }
          return referencesOldPath;
        });
    }
    if (lostGlobs.length > 0) {
      throw new BadUserInputError(
        `${input.oldPath} is included by the glob in ${lostGlobs.join(", ")}, which ${input.newPath} would not match; a glob include can't be rewritten for one file`,
        "newPath",
        "Choose a new path the pattern still matches, or change the include line first.",
      );
    }
    if (includingFiles.length > 0) {
      assertLiteralIncludePath(input.newPath, "newPath");
    }
    if (includingFiles.length > 0 && !input.updateIncludes) {
      const names = includingFiles.map((file) => file.path).join(", ");
      throw new BadUserInputError(
        `${input.oldPath} is still included by ${names}; pass updateIncludes: true to rewrite ${
          includingFiles.length === 1 ? "it" : "them"
        } in the same commit`,
        "updateIncludes",
        "Pass `updateIncludes: true` so the rename rewrites the `include` lines in the same commit.",
      );
    }

    const moved = includers.includes(input.oldPath)
      ? this.movedIncludesContent(
          oldFile,
          input.oldPath,
          input.newPath,
          input.updateIncludes === true,
          new Set(allFiles),
        )
      : undefined;
    const movedContent = moved?.content;
    const preservedContent =
      movedContent ??
      (oldFile.encoding === "base64" && oldFile.content
        ? oldFile.content.replace(/\s/g, "")
        : Buffer.from(oldFile.content ?? "", "utf-8").toString("base64"));
    const files: LedgerChangeFileOperation[] = [
      {
        operation: "create",
        path: input.newPath,
        content: preservedContent,
      },
      {
        operation: "delete",
        path: input.oldPath,
        sha: oldFile.sha,
      },
    ];
    const updatedIncludes: string[] = movedContent ? [input.newPath] : [];
    // The preview names the same rewrites in the same order: the moved
    // file's own lines first, then each includer's.
    const preview: { path: string; text: string }[] =
      movedContent && moved
        ? [{ path: input.newPath, text: moved.lines.join("\n") }]
        : [];
    for (const including of includingFiles) {
      // A rewrite re-encodes the whole including file (w23-routine/030).
      assertWritableText(including, "updateIncludes");
      const newLines: string[] = [];
      const rewritten = scanIncludeLines(including.content)
        .map(({ line, include }) => {
          const matched = namesOldPath(including.path, include);
          if (!matched) return line;
          const replacement = formatIncludeLine(
            matched,
            includeTargetFor(including.path, input.newPath, matched.target),
          );
          newLines.push(replacement);
          return replacement;
        })
        .join("\n");
      if (rewritten === including.content) continue;
      files.push({
        operation: "update",
        path: including.path,
        content: Buffer.from(rewritten, "utf-8").toString("base64"),
        sha: including.sha,
      });
      updatedIncludes.push(including.path);
      preview.push({ path: including.path, text: newLines.join("\n") });
    }

    const dryRun = input.dryRun === true;
    await onProjectedFiles(overlaysOf(files));
    const changeOptions: LedgerChangeFilesOptions = {
      files,
      message: input.message ?? `Rename ${input.oldPath} → ${input.newPath}`,
    };
    let changed: { commit?: string | null } | undefined;
    if (!dryRun) {
      changed = await commitRename(() =>
        unwrapFavaResponse(
          favaApiClient.ledgers.changeLedgerFiles(
            ledgerOwner,
            ledgerName,
            changeOptions,
          ),
          "rename ledger file",
          (cause) => operationNotAllowedFromCause("rename ledger file", cause),
        ),
      );
    }

    return {
      newPath: input.newPath,
      oldPath: input.oldPath,
      updatedIncludes,
      message: dryRun
        ? `Would rename ${input.oldPath} → ${input.newPath}`
        : `Renamed ${input.oldPath} → ${input.newPath}`,
      dryRun,
      preview: dryRun ? preview : [],
      ...(changed?.commit && { commit: changed.commit }),
    };
  }

  async revertLedgerCommit({
    identity,
    ledgerId,
    input,
  }: {
    identity: Identity;
    ledgerId: string;
    input: RevertLedgerCommitCommand;
  }): Promise<RevertLedgerCommitResult> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource(ledgerId),
    });
    const revert = async () => {
      // Undoing the commit that added an `open`, or removed a budget, can leave
      // a budget on an account nothing opens: the verdict names it (w31-routine/171).
      const { written, validation } = await runWriteWithValidation({
        services: this.validationServices(ledgerId, identity),
        identity,
        ledgerId,
        previewing: input.dryRun === true,
        run: (onProjectedFiles) =>
          this.undoLedgerCommit({
            identity,
            ledgerId,
            input,
            onProjectedFiles,
          }),
      });
      return { ...written, validation };
    };
    return input.dryRun
      ? revert()
      : explainUnconfirmed(REPEATABLE_HINT, () =>
          inLedgerWriteTurn(ledgerId, revert),
        );
  }

  private async undoLedgerCommit({
    identity,
    ledgerId,
    input,
    onProjectedFiles,
  }: {
    identity: Identity;
    ledgerId: string;
    input: RevertLedgerCommitCommand;
    onProjectedFiles: (
      overlays: FileOverlay[],
      hint?: { renames?: FileRenames; account?: AccountRenaming },
    ) => Promise<void>;
  }): Promise<Omit<RevertLedgerCommitResult, "validation">> {
    const sha = input.sha;
    assertCommitRef(sha, "sha");
    if (sha.trim() === "") {
      throw new BadUserInputError(
        "sha is required",
        "sha",
        COMMIT_NOT_FOUND_HINT,
      );
    }
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const gitea = await this.giteaClientFactory.getUserApiClient(
      identity.userId,
    );
    const commit = await findCommit(gitea, ledgerOwner, ledgerName, sha, {
      stat: false,
    });
    const commitSha = commit.sha;
    if (!commitSha)
      throw new NotFoundError("Commit", sha, COMMIT_NOT_FOUND_HINT);
    const parents = commit.parents ?? [];
    if (parents.length !== 1 || !parents[0]?.sha) {
      throw new BadUserInputError(
        `${commitSha.slice(0, 12)} is a ${parents.length === 0 ? "root" : "merge"} commit, which cannot be reverted`,
        "sha",
        REVERT_ORDINARY_COMMIT_HINT,
      );
    }
    const parentSha = parents[0].sha;
    // In git's order, so the preview, the operations and the conflicts it
    // names do not reorder between identical calls (w31-routine/425).
    const files = (commit.files ?? [])
      .flatMap((file) =>
        file.filename
          ? [{ path: file.filename, status: revertedStatus(file.status) }]
          : [],
      )
      .sort((a, b) => byGitPath(a.path, b.path));

    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity.userId,
    );
    const blobAt = async (path: string, ref: string): Promise<GitBlob> => {
      try {
        const found = await gitea.repos.repoGetContents(
          ledgerOwner,
          ledgerName,
          encodeRepoPath(path),
          { ref },
          { format: "json" },
        );
        const blobSha = found.data?.sha;
        if (!blobSha) return null;
        // Typed as a string, but `null` for a file past Gitea's inline limit,
        // which it answers with its size: a large file, never an empty one
        // (w31-routine/464).
        const content = found.data.content as string | null | undefined;
        if (typeof content === "string") {
          const base64 = content.replace(/\s/g, "");
          const size = Buffer.byteLength(base64, "base64");
          return { sha: blobSha, size, content: base64 };
        }
        // One the revert could not write back is never fetched whole; any
        // other comes from the raw endpoint.
        const size = found.data.size;
        if (size !== undefined && size > REVERT_MAX_RESTORED_BYTES) {
          return { sha: blobSha, size, content: null };
        }
        const raw = await gitea.repos.repoGetRawFile(
          ledgerOwner,
          ledgerName,
          encodeRepoPath(path),
          { ref },
          { format: "arrayBuffer" },
        );
        const bytes = Buffer.from(raw.data as unknown as ArrayBuffer);
        return {
          sha: blobSha,
          size: bytes.byteLength,
          content: bytes.toString("base64"),
        };
      } catch (error) {
        if (error instanceof Response && error.status === 404) return null;
        throw error;
      }
    };
    // Where each file stands now, in one read; the commit's and its parent's
    // versions only where the status says there is one. The reads are
    // independent, so they run together.
    const [nowFiles, atRevisions] = await Promise.all([
      unwrapFavaResponse(
        favaApiClient.ledgers.getLedgerFilesContent(ledgerOwner, ledgerName, {
          files: files.map((file) => file.path),
        }),
        "read ledger files for revert",
        (cause) =>
          operationNotAllowedFromCause("read ledger files for revert", cause),
      ),
      Promise.all(
        files.map(async ({ path, status }) => {
          const [atCommit, atParent] = await Promise.all([
            status === "removed" ? null : blobAt(path, commitSha),
            status === "added" ? null : blobAt(path, parentSha),
          ]);
          return { atCommit, atParent };
        }),
      ),
    ]);
    // The read answers a path that is now a folder with the folder: not the
    // file the commit removed there existing again (w31-routine/463).
    const current = new Map(
      nowFiles
        .filter((file) => file.type !== "dir")
        .map((file) => [file.path, { sha: file.sha }] as const),
    );
    const blobs = Object.fromEntries(
      files.map(({ path }, index) => [
        path,
        { ...atRevisions[index]!, current: current.get(path) ?? null },
      ]),
    );
    const plan = planRevert(files, blobs);
    if (plan.conflicts.length > 0) {
      throw new ConflictError(
        "Commit",
        `${commitSha.slice(0, 12)} cannot be reverted without losing newer changes: ${plan.conflicts.join("; ")}`,
        { hint: REVERT_NEWER_CHANGES_HINT },
      );
    }
    assertRestorable(commitSha, plan);
    await this.assertRevertCreatesPortable(
      favaApiClient,
      ledgerOwner,
      ledgerName,
      plan.operations,
    );
    const subject = commitSubject(commit.commit?.message);
    const message =
      input.message?.trim() || defaultRevertMessage(commitSha, subject);
    const dryRun = input.dryRun === true;
    // A rename moved the ledger's bank mappings with the account, so its
    // revert moves them back after the files (w31-routine/150). The commit's
    // content says whether it renamed one, whatever its message (w31-routine/458).
    const modified = modifiedTexts(files, atRevisions);
    const overlays = overlaysOf(plan.operations);
    const mappingMoves =
      (await this.accountRename?.revertedBankMappings({
        identity,
        ledgerId,
        files: modified,
        overlays,
      })) ?? [];
    // Pre-existing errors follow a reverted same-content file rename back to
    // its original path and a reverted account rename back to its original
    // name, as renameLedgerFile and renameAccount do (w31-routine/620).
    const renames = revertedFileRenames(files, atRevisions);
    const account = revertedAccountRename(modified);
    await onProjectedFiles(overlays, {
      ...(renames.size > 0 && { renames }),
      ...(account && { account }),
    });
    const summary = {
      sha: commitSha,
      subject,
      message,
      files: revertChanges(plan.operations),
      bankMappings: reportMappingMoves(mappingMoves, false),
      dryRun,
    };
    if (dryRun) return summary;

    // A write that lands after the read refuses the commit (w31-routine/406).
    const changed = await commitRevert(() =>
      unwrapFavaResponse(
        favaApiClient.ledgers.changeLedgerFiles(ledgerOwner, ledgerName, {
          files: plan.operations,
          message,
        }),
        "revert commit",
        (cause) => operationNotAllowedFromCause("revert commit", cause),
      ),
    );
    const moved =
      (await this.accountRename?.moveBankMappings({
        ledgerId,
        moves: mappingMoves,
      })) ?? true;
    return {
      ...summary,
      bankMappings: reportMappingMoves(mappingMoves, moved),
      ...(changed?.commit && { commit: changed.commit }),
    };
  }

  /**
   * Refuses re-creating a path that collides with an existing file or folder
   * by letter case, Unicode form, invisible characters, or file-vs-folder
   * shape (w31-routine/088). Entries the same revert deletes, and folders
   * emptied by those deletes, are no twins, so reverting a case-only rename
   * still works. They still block a path as a file or a folder: the git host
   * checks every path a commit creates against the tree it starts from, where
   * they stand, so undoing a commit that turned a file into a folder, or a
   * folder into a file, is refused (w31-routine/463).
   */
  private async assertRevertCreatesPortable(
    favaApiClient: FavaApiClient,
    ledgerOwner: string,
    ledgerName: string,
    operations: readonly RevertOperation[],
  ): Promise<void> {
    const deleted = new Set(
      operations
        .filter((operation) => operation.operation === "delete")
        .map((operation) => operation.path),
    );
    const creates = operations
      .filter(
        (operation) =>
          operation.operation === "create" && !deleted.has(operation.path),
      )
      .map((operation) => operation.path);
    if (creates.length === 0) return;

    assertNoPrefixAmong(creates);
    assertNoTwinsAmong(creates);

    const hasDeletedUnder = (dirPath: string) => {
      const prefix = `${dirPath}/`;
      for (const path of deleted) {
        if (path.startsWith(prefix)) return true;
      }
      return false;
    };

    // One lookup per folder, however many re-created files share it.
    const listings = new Map<
      string,
      Promise<{ path: string; type: "file" | "dir" }[]>
    >();
    const listFolder = async (
      dir: string | undefined,
    ): Promise<{ path: string; type: "file" | "dir" }[]> => {
      const raw = await unwrapFavaResponse(
        favaApiClient.ledgers.getLedgerDirContent(ledgerOwner, ledgerName, {
          ...(dir === undefined ? {} : { dir_path: dir }),
        }),
        "check new file path",
      );
      const kept: { path: string; type: "file" | "dir" }[] = [];
      for (const entry of raw) {
        if (deleted.has(entry.path)) continue;
        const type =
          entry.type === "dir" ? ("dir" as const) : ("file" as const);
        if (type === "dir" && hasDeletedUnder(entry.path)) {
          try {
            if ((await list(entry.path)).length === 0) continue;
          } catch (error) {
            if (
              error instanceof DomainError &&
              error.category === ErrorCategory.NOT_FOUND
            ) {
              continue;
            }
            throw error;
          }
        }
        kept.push({ path: entry.path, type });
      }
      return kept;
    };
    const list = (dir: string | undefined) => {
      const key = dir ?? "";
      let listing = listings.get(key);
      if (!listing) {
        listing = listFolder(dir);
        listings.set(key, listing);
      }
      return listing;
    };
    for (const path of creates) {
      await assertNoPortableTwin(path, list);
      assertNotBlockedByDeleted(path, deleted, REVERT_SWAP_HINT);
    }
  }

  /**
   * The moved file's own relative includes resolve from its new folder, so a
   * move to another one pointed them at files that are not there (w23-routine/056).
   * Its relative `document` filenames resolve from its folder as well, so they
   * are rewritten under the same rule to keep naming the same file (w31-routine/133).
   * The caller passes only an includer, which a `.txt` the ledger loads is
   * as much as a `.bean` file (w31-routine/023). Returns the file's content with
   * them rewritten, as base64, plus the rewritten lines for the preview — or
   * `undefined` when the move changes none of them and the bytes move as
   * they are.
   */
  private movedIncludesContent(
    file: { content?: string | null; encoding?: string | null },
    oldPath: string,
    newPath: string,
    updateIncludes: boolean,
    repoFiles: ReadonlySet<string>,
  ): { content: string; lines: string[] } | undefined {
    if (posix.dirname(oldPath) === posix.dirname(newPath)) return undefined;
    const decoded = decodeFileContent(file);
    const moved: string[] = [];
    const documents: string[] = [];
    const globs: string[] = [];
    const lines: string[] = [];
    const rewritten = scanIncludeLines(decoded.content).map(
      ({ line, include, document }) => {
        if (document) {
          const target = movedDocumentTarget(
            oldPath,
            newPath,
            document.target,
            (path) => repoFiles.has(path),
          );
          if (target === undefined) return line;
          documents.push(document.target);
          const replacement = formatDocumentLine(document, target);
          lines.push(replacement);
          return replacement;
        }
        if (!include || isUrlTarget(include.target)) return line;
        const before = resolveIncludeTarget(oldPath, include.target);
        if (before === resolveIncludeTarget(newPath, include.target))
          return line;
        if (literalIncludePath(before) === null) {
          globs.push(include.target);
          return line;
        }
        moved.push(include.target);
        const replacement = formatIncludeLine(
          include,
          includeTargetFor(newPath, before, include.target),
        );
        lines.push(replacement);
        return replacement;
      },
    );
    if (globs.length > 0) {
      throw new BadUserInputError(
        `${oldPath} includes the glob "${globs[0]}" relative to its folder; in ${posix.dirname(newPath)} it would match other files, and a glob can't be rewritten`,
        "newPath",
        "Rename it within its folder, or change the include line first.",
      );
    }
    const count = moved.length + documents.length;
    if (count === 0) return undefined;
    if (!updateIncludes) {
      const quoted = (targets: string[]) =>
        targets.map((target) => `"${target}"`).join(", ");
      const names = [
        ...(moved.length > 0 ? [`includes ${quoted(moved)}`] : []),
        ...(documents.length > 0
          ? [
              `names the document${documents.length === 1 ? "" : "s"} ${quoted(documents)}`,
            ]
          : []),
      ].join(" and ");
      throw new BadUserInputError(
        `${oldPath} ${names} relative to its folder; pass updateIncludes: true to rewrite ${
          count === 1 ? "it" : "them"
        } for ${newPath} in the same commit`,
        "updateIncludes",
        documents.length > 0
          ? "Pass `updateIncludes: true` so the rename rewrites the `include` lines and `document` filenames in the same commit."
          : "Pass `updateIncludes: true` so the rename rewrites the `include` lines in the same commit.",
      );
    }
    // A rewrite re-encodes the whole file (w23-routine/030).
    assertWritableText(
      { path: oldPath, lossy: decoded.lossy },
      "updateIncludes",
    );
    return {
      content: Buffer.from(rewritten.join("\n"), "utf-8").toString("base64"),
      lines,
    };
  }

  async starLedger({
    identity,
    ledgerId,
  }: {
    identity: Identity;
    ledgerId: string;
  }): Promise<StarLedgerResult> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
      resource: ledgerResource(ledgerId),
    });
    try {
      const giteaClient = await this.giteaClientFactory.getUserApiClient(
        identity.userId,
      );

      await giteaClient.user.userCurrentPutStar(ledgerOwner, ledgerName, {
        format: "json",
      });

      return {
        success: true,
        isStarred: true,
        message: `Successfully starred ${ledgerOwner}/${ledgerName}`,
      };
    } catch (error) {
      workflowLogger.error("Failed to star ledger", { ledgerId, error });
      return {
        success: false,
        isStarred: false,
        message: `Failed to star ledger`,
      };
    }
  }

  async unstarLedger({
    identity,
    ledgerId,
  }: {
    identity: Identity;
    ledgerId: string;
  }): Promise<StarLedgerResult> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_DELETE,
      resource: ledgerResource(ledgerId),
    });
    try {
      const giteaClient = await this.giteaClientFactory.getUserApiClient(
        identity.userId,
      );

      await giteaClient.user.userCurrentDeleteStar(ledgerOwner, ledgerName, {
        format: "json",
      });

      return {
        success: true,
        isStarred: false,
        message: `Successfully unstarred ${ledgerOwner}/${ledgerName}`,
      };
    } catch (error) {
      workflowLogger.error("Failed to unstar ledger", { ledgerId, error });
      return {
        success: false,
        isStarred: true,
        message: `Failed to unstar ledger`,
      };
    }
  }

  // --- Queries -----------------------------------------------------------

  async listLedgers({
    identity,
    args,
  }: {
    identity: Identity;
    args: ListLedgersParams;
  }): Promise<LedgerData[]> {
    assertPageArgs(args);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
      resource: userResource(identity.userId),
    });
    // A pin remains a disclosure ceiling during discovery, on every adapter.
    // Resolve the target through the protected metadata path so revoked access
    // is checked here too. The one-item catalog has no later pages.
    if (identity.ledgerScope) {
      const ledger = await this.getLedger({
        identity,
        ledgerId: identity.ledgerScope,
      });
      return (args.page ?? 1) > 1 ? [] : [ledger];
    }
    const userId = identity.userId;
    const { favaApiClient } =
      await this.favaClientFactory.getApiContext(userId);
    const capabilities = effectiveCapabilities(identity);
    return readCatalog(async (query) => {
      const data = await unwrapFavaResponse(
        favaApiClient.ledgers.listLedgers(query),
        "list ledgers",
      );
      return data.map((ledger) =>
        mapToLedger(
          ledger as FavaLedgerPublic,
          this.config.gitea,
          capabilities,
        ),
      );
    }, args);
  }

  async listUserOwnedLedgers({
    identity,
    args,
  }: {
    identity: Identity;
    args: ListLedgersParams;
  }): Promise<LedgerData[]> {
    assertPageArgs(args);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
      resource: userResource(identity.userId),
    });
    if (isPastPinnedCatalog(identity, args)) return [];
    const userId = identity.userId;
    const { favaApiClient, favaUser } =
      await this.favaClientFactory.getApiContext(userId);
    // A pinned credential reads the whole owned catalog, so its ledger is
    // found wherever it sorts.
    const ledgers = await this.listUserOwnedLedgersCatalog(
      favaApiClient,
      favaUser.username,
      identity.ledgerScope ? {} : args,
      effectiveCapabilities(identity),
    );
    return identity.ledgerScope ? pinnedCatalog(identity, ledgers) : ledgers;
  }

  private listUserOwnedLedgersCatalog(
    favaApiClient: FavaApiClient,
    username: string,
    args: ListLedgersParams,
    capabilities?: ReadonlySet<OperationClass>,
  ): Promise<LedgerData[]> {
    return readCatalog(async (query) => {
      const data = await unwrapFavaResponse(
        favaApiClient.ledgers.listUserLedgers(username, query),
        "list ledgers",
      );
      return data.map((ledger) =>
        mapToLedger(
          ledger as FavaLedgerPublic,
          this.config.gitea,
          capabilities,
        ),
      );
    }, args);
  }

  async listUserOwnedLedgersWithDirectiveCounts({
    userId,
  }: {
    userId: string;
  }): Promise<LedgerWithDirectiveCountData[]> {
    const identity = systemIdentity(userId);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
      resource: userResource(userId),
    });
    const { favaApiClient, favaUser } =
      await this.favaClientFactory.getApiContext(userId);
    const ledgers = await this.listUserOwnedLedgersCatalog(
      favaApiClient,
      favaUser.username,
      {},
      effectiveCapabilities(identity),
    );

    // Empty ledgers have nothing to parse — skip the Fava call entirely.
    const nonEmptyLedgers = ledgers.filter((ledger) => !ledger.empty);
    const { results, errors } = await processBatch(
      nonEmptyLedgers,
      async (ledger) => {
        // No caller to authorize as: the admin endpoint above names the
        // subject by email. Exempt under a name that greps (w3-routine/m9).
        const counts = await this.ledgerDataService.getEntriesCountPerType({
          ledgerId: ledger.id,
          identity,
        });
        return {
          ledgerId: ledger.id,
          directiveCount: counts.reduce((sum, c) => sum + c.number, 0),
        };
      },
      { batchSize: DIRECTIVE_COUNT_CONCURRENCY },
    );

    for (const { index, error } of errors) {
      workflowLogger.warn("Failed to get directive count for ledger", {
        ledgerId: nonEmptyLedgers[index].id,
        userId,
        error,
      });
    }

    const directiveCountByLedgerId = new Map(
      results.map((r) => [r.ledgerId, r.directiveCount]),
    );

    return ledgers.map((ledger) => ({
      ...ledger,
      directiveCount: ledger.empty
        ? 0
        : (directiveCountByLedgerId.get(ledger.id) ?? null),
    }));
  }

  async searchLedgers({
    identity,
    args,
  }: {
    identity: Identity;
    args: SearchLedgersParams;
  }): Promise<LedgerData[]> {
    assertSearchArgs(args);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
      resource: userResource(identity.userId),
    });
    if (isPastPinnedCatalog(identity, args)) return [];
    const userId = identity.userId;
    const pin = identity.ledgerScope;
    const pinOwnerId = pin ? await this.ledgerOwnerId(userId, pin) : undefined;
    if (pin && pinOwnerId === undefined) return [];
    const query = filterNullish({
      q: args.q,
      topic: args.topic,
      include_desc: args.includeDesc,
      uid: args.uid,
      owner_id: pinOwnerId,
      priority_owner_id: args.priorityOwnerId,
      team_id: args.teamId,
      starred_by: args.starredBy,
      private: args.private,
      is_private: args.isPrivate,
      template: args.template,
      archived: args.archived,
      mode: args.mode,
      exclusive: args.exclusive,
      sort: args.sort,
      order: args.order,
    });
    const { favaApiClient } =
      await this.favaClientFactory.getApiContext(userId);
    const capabilities = effectiveCapabilities(identity);
    const readPage: CatalogPageReader = async ({ page, limit }) => {
      const results = await unwrapFavaResponse(
        favaApiClient.ledgers.searchLedgers({
          ...query,
          ...filterNullish({ page, limit }),
        }),
        "search ledgers",
      );
      return (results.data ?? []).map((ledger) =>
        mapToLedger(
          ledger as FavaLedgerPublic,
          this.config.gitea,
          capabilities,
        ),
      );
    };

    // A pinned credential reads its owner's matches until its ledger turns up
    // or they run out: the caller's filters keep their meaning wherever the
    // pin sorts, and the rest of the public catalog is never read.
    if (pin) {
      const matches = await readGiteaPages(readPage, {
        enough: (read) => read.some((ledger) => isPin(identity, ledger)),
      });
      return pinnedCatalog(identity, matches);
    }

    // Search never returns every match: without a `limit` it reads one page
    // of the default size, which its page signal compares against, instead
    // of the host's own default (20 or 30, by query) reading as the whole
    // result. A `limit` above the host's page size reads through the same
    // window as the other catalog lists (w31-routine/012).
    return readCatalog(readPage, {
      page: args.page ?? undefined,
      limit: args.limit ?? HOST_DEFAULT_LIMIT,
    });
  }

  /**
   * The host's ID for a ledger's owner, or `undefined` when the user cannot
   * read the ledger.
   */
  private async ledgerOwnerId(
    userId: string,
    ledgerId: string,
  ): Promise<number | undefined> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const gitea = await this.giteaClientFactory.getUserApiClient(userId);
    try {
      const { data } = await gitea.repos.repoGet(ledgerOwner, ledgerName, {
        format: "json",
      });
      return data.owner?.id;
    } catch (error) {
      if (error instanceof Response && error.status === 404) return undefined;
      workflowLogger.error("Failed to look up a ledger's owner", {
        ledgerId,
        error: summarizeHttpError(error),
      });
      throw new ServiceUnavailableError("Ledger repository");
    }
  }

  async getLedger({
    ledgerId,
    identity,
  }: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerData> {
    await this.authorizeContent(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
    );
    const userId = identity?.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const data = await unwrapFavaResponse(
      favaApiClient.ledgers.getLedger(ledgerOwner, ledgerName),
      "get ledger",
    );

    const ledger = mapToLedger(
      data as FavaLedgerPublic,
      this.config.gitea,
      identity === undefined ? undefined : effectiveCapabilities(identity),
    );
    // Public reads use an anonymous Gitea client. Strip permissions defensively
    // so a future upstream behavior change cannot expose an elevated view.
    if (!userId) {
      return { ...ledger, permissions: undefined };
    }
    return ledger;
  }

  /**
   * `GET /ledgers/:owner/:repo/files` collapses Gitea's directory array to
   * `null`, making an existing directory look missing. Probe the batched
   * contents endpoint — which preserves `type: "dir"` — before answering
   * NOT_FOUND so callers get BAD_USER_INPUT for directories (w31-routine/087).
   */
  private async isExistingDirectory(
    favaApiClient: FavaApiClient,
    ledgerOwner: string,
    ledgerName: string,
    path: string,
    operation: string,
    makeError?: (cause?: unknown) => Error,
  ): Promise<boolean> {
    const entries = await unwrapFavaResponse(
      favaApiClient.ledgers.getLedgerFilesContent(ledgerOwner, ledgerName, {
        files: [path],
      }),
      operation,
      makeError,
    );
    return (entries ?? []).some(
      (entry) => entry.path === path && entry.type === "dir",
    );
  }

  async getLedgerFile({
    ledgerId,
    identity,
    args,
  }: {
    ledgerId: string;
    identity?: Identity;
    args: GetLedgerFileParams;
  }): Promise<LedgerFileData | null> {
    await this.authorizeContent(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
    );
    const userId = identity?.userId;
    assertSafeRepoPath(args.path);
    try {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      const favaApiClient = await this.favaClientFactory.getPublicApiClient(
        ledgerId,
        userId,
      );
      const data = await unwrapFavaResponse(
        favaApiClient.ledgers.getLedgerFile(ledgerOwner, ledgerName, {
          path: args.path,
        }),
        "get ledger file",
      );

      if (args.missingAsError) {
        if (
          data?.type === "dir" ||
          (!data &&
            (await this.isExistingDirectory(
              favaApiClient,
              ledgerOwner,
              ledgerName,
              args.path,
              "get ledger file",
            )))
        ) {
          throw new BadUserInputError(
            `${data?.path ?? args.path} is a directory, not a file`,
            "path",
            DIRECTORY_NOT_FILE_HINT,
          );
        }
        if (!data) throw new NotFoundError("File", args.path);
      }
      if (!data || data.type === "dir") {
        return null;
      }

      return mapToLedgerFileContent(data);
    } catch (error) {
      // A coded failure (not found, bad input, an upstream rate limit) keeps
      // its code instead of becoming INTERNAL_SERVER_ERROR (w21/201).
      if (error instanceof DomainError) throw error;
      throw new InternalServerError(
        `Failed to get ledger file: ${
          error instanceof Error ? error.message : "Unknown error"
        }`,
      );
    }
  }

  async getLedgerDirContent({
    ledgerId,
    identity,
    args,
  }: {
    ledgerId: string;
    identity?: Identity;
    args: GetLedgerDirContentParams;
  }): Promise<LedgerFileData[]> {
    await this.authorizeContent(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
    );
    const userId = identity?.userId;
    if (args.dirPath !== null && args.dirPath !== undefined) {
      assertSafeRepoPath(args.dirPath, "dirPath");
    }
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    const data = await listDirectory(args.dirPath, () =>
      unwrapFavaResponse(
        favaApiClient.ledgers.getLedgerDirContent(
          ledgerOwner,
          ledgerName,
          filterNullish({ dir_path: args.dirPath }),
        ),
        "get ledger directory content",
      ),
    );

    return data.map(mapToLedgerFileContent);
  }

  async getLedgerAttributes({
    ledgerId,
    identity,
  }: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerAttributesData> {
    await this.authorizeContent(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
    );
    const userId = identity?.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const data = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerAttributes(ledgerOwner, ledgerName),
      "get ledger filter options",
    );

    return {
      accounts: data.accounts,
      tags: data.tags,
      years: data.years,
      links: data.links,
      payees: data.payees,
      currencies: data.currencies,
    };
  }

  async getLedgerOptions({
    ledgerId,
    identity,
  }: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerOptionsData> {
    await this.authorizeContent(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
    );
    const userId = identity?.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const data = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerOptions(ledgerOwner, ledgerName),
      "get ledger options",
    );

    return {
      title: data.title,
      nameAssets: data.name_assets,
      nameEquity: data.name_equity,
      nameExpenses: data.name_expenses,
      nameIncome: data.name_income,
      nameLiabilities: data.name_liabilities,
      accountCurrentConversions: data.account_current_conversions,
      accountCurrentEarnings: data.account_current_earnings,
      renderCommas: data.render_commas,
      operatingCurrency: data.operating_currency,
    };
  }

  async getLedgerFavaOptions({
    ledgerId,
    identity,
  }: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<FavaOptionsData> {
    await this.authorizeContent(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
    );
    const userId = identity?.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const data = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerFavaOptions(ledgerOwner, ledgerName),
      "get ledger fava options",
    );

    return {
      accountJournalIncludeChildren: data.account_journal_include_children,
      autoReload: data.auto_reload,
      collapsePattern: data.collapse_pattern,
      conversionCurrencies: data.conversion_currencies,
      currencyColumn: data.currency_column,
      defaultPage: data.default_page,
      fiscalYearEnd: {
        month: data.fiscal_year_end.month,
        day: data.fiscal_year_end.day,
      },
      indent: data.indent,
      invertIncomeLiabilitiesEquity: data.invert_income_liabilities_equity,
      language: data.language ?? null,
      locale: data.locale ?? null,
      showAccountsWithZeroBalance: data.show_accounts_with_zero_balance,
      showAccountsWithZeroTransactions:
        data.show_accounts_with_zero_transactions,
      showClosedAccounts: data.show_closed_accounts,
      sidebarShowQueries: data.sidebar_show_queries,
      unrealized: data.unrealized,
      upcomingEvents: data.upcoming_events,
      uptodateIndicatorGreyLookbackDays:
        data.uptodate_indicator_grey_lookback_days,
      useExternalEditor: data.use_external_editor,
    };
  }

  async getLedgerBcioOptions({
    ledgerId,
    identity,
  }: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<BcioOptionsData> {
    await this.authorizeContent(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
    );
    const userId = identity?.userId;
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const data = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerBcioOptions(ledgerOwner, ledgerName),
      "get ledger beancountio options",
    );

    return {
      defaultFile: data.default_file,
      transactionFile: data.transaction_file ?? null,
      accountFile: data.account_file ?? null,
      priceFile: data.price_file ?? null,
      balanceFile: data.balance_file ?? null,
      noteFile: data.note_file ?? null,
      padFile: data.pad_file ?? null,
      budgetFile: data.budget_file ?? null,
      receiptBaseFolder: data.receipt_base_folder ?? null,
      receiptStorage: data.receipt_storage ?? null,
      documentFile: data.document_file ?? null,
    };
  }

  async getLedgerMetadata({
    ledgerId,
    identity,
  }: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<LedgerData> {
    const ledger = await this.getLedger({ ledgerId, identity });
    // GraphQL's isStarred is a field only an authenticated caller sees; REST
    // and MCP serialize this object, so they carried no star state at all
    // and could set a star but never read it back (w23-routine/009).
    if (!identity) return ledger;
    try {
      const isStarred = await this.isLedgerStarred({ ledgerId, identity });
      return isStarred === undefined ? ledger : { ...ledger, isStarred };
    } catch (error) {
      // The star check has its own credential rule. A credential the
      // metadata read admits but that rule refuses still gets the metadata,
      // without a star state it may not see.
      if (
        error instanceof DomainError &&
        (error.category === ErrorCategory.FORBIDDEN ||
          error.category === ErrorCategory.NOT_FOUND)
      ) {
        return ledger;
      }
      throw error;
    }
  }

  async isLedgerStarred({
    ledgerId,
    identity,
  }: {
    ledgerId: string;
    identity?: Identity;
  }): Promise<boolean | undefined> {
    // Only check if the user is authenticated.
    if (!identity) {
      return undefined;
    }

    let ledgerOwner: string;
    let ledgerName: string;
    try {
      ({ ledgerOwner, ledgerName } = parseLedgerId(ledgerId));
    } catch {
      return false;
    }

    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_STATUS_READ,
      resource: ledgerResource(ledgerId),
    });

    try {
      const giteaClient = await this.giteaClientFactory.getUserApiClient(
        identity.userId,
      );
      const response = await giteaClient.user.userCurrentCheckStarring(
        ledgerOwner,
        ledgerName,
        { format: "json" },
      );
      // 204 = starred, 404 = not starred
      return response.status === 204;
    } catch {
      // If error (likely 404), ledger is not starred.
      return false;
    }
  }
}
