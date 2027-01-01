import type { LedgerSetup } from "@/features/ledger/setup/build-ledger";
import type { WriteValidation } from "@/features/ledger/utils/bean-check-errors";
import type { MovedBankMapping } from "./account-rename-workflow.types";

/**
 * Domain input/output types for the ledger workflow. These are plain,
 * transport-agnostic types the workflow OWNS — deliberately decoupled from the
 * GraphQL `@ArgsType`/`@ObjectType` classes in `api/` (which carry TypeGraphQL +
 * class-validator decorators). Resolvers map their GraphQL args/DTOs to/from
 * these (structural compatibility makes the mapping implicit), so the workflow
 * stays reusable from MCP/CLI/Cron without dragging in the transport layer.
 */

// --- Inputs (commands / queries) --------------------------------------------

/**
 * The repository host's limit on a ledger description (Gitea 1.24's
 * `MaxSize(2048)` on create and edit), declared on every surface (w23-routine/037).
 */
export const LEDGER_DESCRIPTION_MAX = 2048;

export enum LedgerTemplate {
  STARTER = "STARTER",
  SAMPLE = "SAMPLE",
}

export interface CreateLedgerCommand {
  name: string;
  description?: string | null;
  private?: boolean | null;
  template?: LedgerTemplate | null;
  /** Setup specification (ADR026); mutually exclusive with `template`. */
  setup?: LedgerSetup | null;
  /** Client-generated idempotency identifier for creation retries (ADR026). */
  requestId?: string | null;
  /** A STARTER ledger's operating currency; omitted keeps USD (w3-routine/m62). */
  currency?: string | null;
}

export interface UpdateLedgerCommand {
  name?: string | null;
  description?: string | null;
  private?: boolean | null;
  /** Preview the update without committing it (w23-routine/m13/t002). */
  dryRun?: boolean | null;
}

/** One field's current→new values in an updateLedger preview. */
interface LedgerUpdateFieldPreview<T> {
  from: T;
  to: T;
}

/**
 * What an updateLedger preview renders (w23-routine/m13/t002): only provided fields
 * appear, and `warnings` names what deserves a second look — currently a
 * privacy flip to public. Absent on committed updates.
 */
export interface LedgerUpdatePreview {
  name?: LedgerUpdateFieldPreview<string>;
  description?: { from: string | null; to: string };
  private?: LedgerUpdateFieldPreview<boolean>;
  warnings: string[];
}

export interface CreateLedgerFileCommand {
  path: string;
  /** Base64 content, limited to 1 MiB of decoded bytes. */
  content: string;
  message?: string;
}

export interface UpdateLedgerFileCommand {
  path: string;
  /** Base64 full replacement, limited to 1 MiB of decoded bytes. */
  content: string;
  sha: string;
  message?: string;
}

export interface DeleteLedgerFileCommand {
  path: string;
  sha: string;
  message?: string;
  /** Drop the exact `include` lines that reach the file, in the same commit. */
  removeIncludes?: boolean | null;
}

export interface RevertLedgerCommitCommand {
  /** A commit sha, or a branch name for the commit at its head. */
  sha: string;
  message?: string;
  dryRun?: boolean;
}

export interface RevertLedgerCommitResult {
  /** The full sha of the commit the revert undoes. */
  sha: string;
  /** The first line of that commit's message. */
  subject: string;
  /** The revert's own commit message. */
  message: string;
  /** What the revert does to each file the commit touched. */
  files: { path: string; change: "created" | "updated" | "deleted" }[];
  /**
   * The bank mappings that reverting a rename moves back (w31-routine/150); empty for
   * any other commit. `updated` is false on a preview, and when the update
   * after the revert's commit failed.
   */
  bankMappings: MovedBankMapping[];
  dryRun: boolean;
  /** The sha of the revert commit; absent on a preview. */
  commit?: string;
  /** bean-check around the revert: projected for a preview, read back after a commit. */
  validation: WriteValidation;
}

export interface RenameLedgerFileCommand {
  newPath: string;
  oldPath: string;
  message?: string;
  updateIncludes?: boolean;
  dryRun?: boolean;
}

export interface ListLedgersParams {
  page?: number;
  limit?: number;
}

export interface SearchLedgersParams {
  q?: string;
  topic?: boolean;
  includeDesc?: boolean;
  uid?: number;
  priorityOwnerId?: number;
  teamId?: number;
  starredBy?: number;
  private?: boolean;
  isPrivate?: boolean;
  template?: boolean;
  archived?: boolean;
  mode?: string;
  exclusive?: boolean;
  sort?: string;
  order?: string;
  page?: number;
  limit?: number;
}

export interface GetLedgerFileParams {
  path: string;
  /**
   * Answer a missing file with NOT_FOUND and a directory with BAD_USER_INPUT,
   * as REST and MCP do, instead of `null` (w21/201). Off by default so shipped
   * clients that read `null` as "no such file" keep working.
   */
  missingAsError?: boolean;
}

export interface GetLedgerDirContentParams {
  dirPath?: string | null;
}

// --- Outputs (results) ------------------------------------------------------

interface LedgerPermissionData {
  admin: boolean;
  pull: boolean;
  push: boolean;
}

export interface LedgerData {
  id: string;
  name: string;
  fullName: string;
  /** Null when this deployment serves no Git over SSH. */
  sshUrl: string | null;
  httpUrl: string;
  empty: boolean;
  private: boolean;
  createdAt: string;
  updatedAt: string;
  size: number;
  permissions?: LedgerPermissionData;
  description?: string | null;
  isStarred?: boolean;
  /** True when this is an updateLedger preview; reads and creates omit it. */
  dryRun?: boolean;
  /** The rendered diff; present only on updateLedger previews. */
  preview?: LedgerUpdatePreview;
}

export interface LedgerWithDirectiveCountData extends LedgerData {
  // null means the per-ledger count fetch failed (e.g. Fava parse error) —
  // distinct from 0, which means the ledger is empty or genuinely has none.
  directiveCount: number | null;
}

export interface LedgerFileData {
  name: string;
  path: string;
  type: string;
  sha: string;
  size: number;
  content?: string;
  encoding?: string;
  lastCommitSha?: string;
  lastCommitterDate?: string;
  lastAuthorDate?: string;
  /** The sha of the commit a create or update made (w23-routine/m42); absent on a read. */
  commit?: string;
  /** Written ledger files no loaded file includes (w1/227). */
  notLoaded?: string[];
}

export interface DeleteLedgerCommand {
  /** Preview the deletion without destroying anything (w23-routine/m13/t003). */
  dryRun?: boolean | null;
}

/**
 * What a deleteLedger preview renders (w23-routine/m13/t003): the ledger that would
 * be destroyed plus the warnings that make the irreversibility unmissable.
 * Absent on committed deletes. Counts are deliberately absent — identity +
 * irreversibility is the decision-relevant content, and every count would be
 * another cross-service read with its own failure modes (t001 allowed
 * "counts or equivalent").
 */
export interface LedgerDeletePreview {
  ledgerId: string;
  name: string;
  description: string | null;
  private: boolean;
  empty: boolean;
  size: number;
  /**
   * The caller's own banks here that other ledgers of theirs have as well, where
   * they may stop too (w31-routine/775); nothing of another member's. Absent when
   * that is not known.
   */
  banksElsewhere?: { institutionName: string; alsoConnectedTo: string[] }[];
  warnings: string[];
}

export interface DeleteLedgerResult {
  ledgerId: string;
  /** True when this is a deleteLedger preview; commits echo false. */
  dryRun?: boolean;
  /** The destroy summary; present only on deleteLedger previews. */
  preview?: LedgerDeletePreview;
}

export interface DeleteLedgerFileResult {
  path: string;
  /** The sha of the commit the delete made (w23-routine/m42). */
  commit?: string;
}

export interface RenameLedgerFileResult {
  newPath: string;
  oldPath: string;
  updatedIncludes: string[];
  message: string;
  dryRun: boolean;
  /** The rewritten include lines per file; populated on dry runs only. */
  preview: { path: string; text: string }[];
  /** The sha of the commit the rename made; absent on a preview. */
  commit?: string;
  /** bean-check around the rename: projected for a preview, read back after a commit. */
  validation: WriteValidation;
}

export interface StarLedgerResult {
  success: boolean;
  isStarred: boolean;
  message?: string;
}

export interface LedgerAttributesData {
  accounts: string[];
  tags: string[];
  years: string[];
  links: string[];
  payees: string[];
  currencies: string[];
}

export interface LedgerOptionsData {
  title: string;
  nameAssets: string;
  nameEquity: string;
  nameExpenses: string;
  nameIncome: string;
  nameLiabilities: string;
  accountCurrentConversions: string;
  accountCurrentEarnings: string;
  renderCommas: boolean;
  operatingCurrency: string[];
}

export interface FavaOptionsData {
  accountJournalIncludeChildren: boolean;
  autoReload: boolean;
  collapsePattern: string[];
  conversionCurrencies: string[];
  currencyColumn: number;
  defaultPage: string;
  fiscalYearEnd: { month: number; day: number };
  indent: number;
  invertIncomeLiabilitiesEquity: boolean;
  language: string | null;
  locale: string | null;
  showAccountsWithZeroBalance: boolean;
  showAccountsWithZeroTransactions: boolean;
  showClosedAccounts: boolean;
  sidebarShowQueries: number;
  unrealized: string;
  upcomingEvents: number;
  uptodateIndicatorGreyLookbackDays: number;
  useExternalEditor: boolean;
}

export interface BcioOptionsData {
  defaultFile: string;
  transactionFile: string | null;
  accountFile: string | null;
  priceFile: string | null;
  balanceFile: string | null;
  noteFile: string | null;
  padFile: string | null;
  budgetFile: string | null;
  receiptBaseFolder: string | null;
  receiptStorage: string | null;
  documentFile: string | null;
}

export interface LegacyJournalQuery {
  first?: number;
  after?: string;
  last?: number;
  before?: string;
  detailed?: boolean;
  searchQuery?: string;
  accountFilter?: string;
  amountMin?: number;
  amountMax?: number;
  entryTypes?: string[];
  sortBy?: string;
  sortOrder?: string;
  groupBy?: string;
}

export interface LegacyJournalResult {
  data: Array<Record<string, unknown> & { date: string }>;
  success: boolean;
  pageInfo: {
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    startCursor: string;
    endCursor: string;
    totalCount: number;
  };
}
