import { parseLedgerId } from "@/shared/str";
import { BadUserInputError } from "@/shared/errors";
import { assertSafeRepoPath } from "@/shared/safe-repo-path";
import type {
  AttributesPublic,
  CommodityPairWithPricesPublic,
  EventPublic,
  DocumentPublic,
  TransactionPublic,
  BeancountErrorPublic,
  AccountLastEntryPublic,
  EntriesCountPerTypePublic,
  PostingsPerAccountPublic,
  AccountReportPublic,
  DateAndBalanceWithAccountBalancePublic,
  FavaOptionsPublic,
  ManagedPriceSourcePublic,
} from "@/foundation/ledger-api-types";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import {
  assertNotManagedPricePath,
  managedPriceDirectiveMatcher,
  type ManagedPriceSource,
} from "@/foundation/managed-prices";
import {
  accountBalanceSeries,
  accountOwnUnitBalances,
  accountsForPayee,
  buildEntryIdMap,
  buildPriceMap,
  clampDirectives,
  collectAttributes,
  collectSourceFiles,
  DEFAULT_ENTRY_POINT,
  collectDocuments,
  collectEvents,
  collectLedgerAccounts,
  commodityPairsWithPrices,
  deriveReportAccounts,
  entriesCountPerType,
  fetchProjectedIncludes,
  filterDirectivesAsync,
  filterUsesSourceLocations,
  intervalTotals,
  isUnbookedDirective,
  linechartSeries,
  ledgerFiscalYearEnd,
  parseDateRange,
  parseFavaOptions,
  parseLedgerFiles,
  collectLedgerCommodities,
  resolveConversion,
  resolveEntryIdsAtSources,
  shownPrice,
  stockKeptEntries,
  TimeFilterParseError,
  AdvancedFilterParseError,
  type FiscalYearEndOption,
  type IntervalKey,
  type IntervalWindow,
  type LedgerAttributes,
  type LedgerSnapshot,
  type ReplacedSourceRange,
  type ReportAccounts,
} from "@/foundation/rustledger";
import {
  loadCachedFileMapForRepo,
  overlayProjectedManagedPrices,
  type GiteaCommitClient,
} from "@/foundation/clients/load-cached-ledger-file-map";
import type { CacheHelper } from "@/shared/cache";
import type { DirectiveJson } from "@rustledger/wasm";
import { accountEntryCounts } from "@/features/ledger/utils/account-entries";
import { decodeProjectedText } from "@/features/gitea/utils/gitea-file-content";
import {
  toAttributesPublic,
  toBeancountErrorsPublic,
  toDocumentsPublic,
  toEntriesCountPerTypePublic,
  toEventsPublic,
  toManagedPricesPublic,
  toPostingsPerAccountPublic,
} from "./ledger-data-mappers";

type BaseParams = { ledgerId: string; userId: string | undefined };

/** One projected file: base64 UTF-8 text, or `null` to project a deletion. */
export type ProjectedFileOverlay = {
  path: string;
  content: string | null;
};

/** Bounds for a check: parsing is CPU-heavy, dry runs are many. */
const MAX_PROJECTED_FILES = 50;
export const MAX_PROJECTED_BYTES = 5_000_000;
type FilterParams = { account?: string; filter?: string; time?: string };
type ConversionParams = FilterParams & {
  conversion?: string;
  interval?: string;
};
type AccountReportParams = ConversionParams & { accountName: string };

interface ILedgerDataService {
  getAttributes(params: BaseParams): Promise<AttributesPublic>;

  getCommodities(
    params: BaseParams & Pick<FilterParams, "time">,
  ): Promise<CommodityPairWithPricesPublic[]>;

  getEvents(params: BaseParams & FilterParams): Promise<EventPublic[]>;

  getDocuments(params: BaseParams & FilterParams): Promise<DocumentPublic[]>;

  getPayeeTransactions(
    params: BaseParams & { payee: string },
  ): Promise<TransactionPublic | null>;

  getNarrationTransactions(
    params: BaseParams & { narration: string },
  ): Promise<TransactionPublic | null>;

  getPayeeAccounts(params: BaseParams & { payee: string }): Promise<string[]>;

  getErrors(params: BaseParams): Promise<BeancountErrorPublic[]>;

  /**
   * The committed ledger's Fava options, as `GET .../fava-options` reports
   * them: what a write reads its `currency-column` from, as Fava's
   * `insert_entry` does (w3-routine/691).
   */
  getFavaOptions(params: BaseParams): Promise<FavaOptionsPublic>;

  /** Status of every managed price include the ledger names (ADR 015 §8). */
  getManagedPrices(params: BaseParams): Promise<ManagedPriceSourcePublic[]>;

  /**
   * Make every managed price feed the ledger names due now (ADR 015 §5) and
   * return the status after re-resolving them. Never touches the repository.
   */
  refreshManagedPrices(params: BaseParams): Promise<ManagedPriceSourcePublic[]>;

  /**
   * bean-check over projected file contents: the current repo file map with
   * `overlays` applied (`content: null` deletes), parsed without committing.
   * Powers dry-run previews (w2/m26).
   */
  checkProjectedErrors(
    params: BaseParams & {
      overlays: ProjectedFileOverlay[];
      /**
       * The file-count and byte caps guard the public `/check` input. A write
       * checking its own projection passes false: a large ledger's ordinary
       * append must not be refused by a preview limit.
       */
      enforceInputLimits?: boolean;
      /**
       * Files the write creates that are not ledger text, such as a receipt
       * the same commit stores: they exist in the tree the commit leaves, so
       * a `document` naming one is not reported missing (w31-routine/430).
       */
      addedFiles?: readonly string[];
    },
  ): Promise<BeancountErrorPublic[]>;

  /**
   * Public entry ID of the directive starting in each source range of the
   * projected ledger (`null` where none parsed): the hashes the entries a
   * write committed carry, for a caller to act on them (w23-routine/060).
   */
  projectedEntryIds(
    params: BaseParams & {
      overlays: ProjectedFileOverlay[];
      ranges: ReplacedSourceRange[];
      /** As for `checkProjectedErrors`. */
      enforceInputLimits?: boolean;
    },
  ): Promise<(string | null)[]>;

  /**
   * The files the projected ledger loads — its include closure, globs and
   * all — so a write can tell whether a file it creates would be read
   * (w23-routine/062). Empty when the projection has no entry point.
   */
  projectedSourceFiles(
    params: BaseParams & {
      overlays: ProjectedFileOverlay[];
      /** As for `checkProjectedErrors`. */
      enforceInputLimits?: boolean;
    },
  ): Promise<string[]>;

  /**
   * bean-check over a complete set of files that is not a repository yet —
   * the ledger a guided setup would create (ADR026, w23-routine/048). Base64 text,
   * entry point `main.bean`, the same input caps as `/check`.
   */
  checkLedgerFiles(params: {
    files: { path: string; content: string }[];
  }): Promise<BeancountErrorPublic[]>;

  getCurrencies(params: BaseParams): Promise<string[]>;

  getSourceFiles(params: BaseParams): Promise<string[]>;

  getTags(params: BaseParams): Promise<string[]>;

  getYears(params: BaseParams): Promise<string[]>;

  getLinks(params: BaseParams): Promise<string[]>;

  getNarrations(params: BaseParams): Promise<string[]>;

  getPayees(params: BaseParams): Promise<string[]>;

  getAccountLastEntries(
    params: BaseParams & FilterParams,
  ): Promise<AccountLastEntryPublic[]>;

  getEntriesCountPerType(
    params: BaseParams & FilterParams,
  ): Promise<EntriesCountPerTypePublic[]>;

  getPostingsPerAccount(
    params: BaseParams & FilterParams,
  ): Promise<PostingsPerAccountPublic[]>;

  getAccountReport(
    params: BaseParams & AccountReportParams,
  ): Promise<AccountReportPublic>;

  getIntervalTotals(
    params: BaseParams & AccountReportParams,
  ): Promise<DateAndBalanceWithAccountBalancePublic[]>;
}

export class LedgerDataService implements ILedgerDataService {
  constructor(
    private readonly giteaClientFactory: IGiteaClientFactory,
    private readonly cacheHelper: CacheHelper,
  ) {}

  /**
   * Parse the ledger via the in-process rustledger engine (replacing the Python
   * fava_api for the directive-walk / validation reads below). Loads every
   * `.bean` file from Gitea into a FileMap and parses it.
   */
  private async loadSnapshot(
    ledgerId: string,
    userId: string | undefined,
    filter?: string,
  ): Promise<
    LedgerSnapshot & {
      reportAccounts: ReportAccounts;
      fiscalYearEnd: FiscalYearEndOption;
      managedPrices: ManagedPriceSource[];
    }
  > {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { files, entryPoint, repoPaths, managedPrices } =
      await loadCachedFileMapForRepo(
        client as GiteaCommitClient,
        this.cacheHelper,
        ledgerOwner,
        ledgerName,
      );
    const snapshot = await parseLedgerFiles(files, entryPoint, {
      repoPaths,
      ...(filterUsesSourceLocations(filter) && { includeSourceDetails: true }),
    });
    // The WASM does not surface `name_*` overrides; recover the real root names
    // so account-selection honors `option "name_assets" "Actif"` etc.
    const reportAccounts = deriveReportAccounts({
      source: files[entryPoint],
      operatingCurrencies: snapshot.options.operating_currencies ?? [],
    });
    // Fava `fiscal-year-end` (default `12-31`) as `MM-DD`, so `fyXXXX`/fiscal-
    // quarter `time` filters resolve to the ledger's real accounting periods,
    // or the declaration they are refused for (w31-routine/326).
    const fiscalYearEnd = ledgerFiscalYearEnd(
      snapshot.directives,
      files,
      entryPoint,
    );
    return { ...snapshot, reportAccounts, fiscalYearEnd, managedPrices };
  }

  private async loadAttributes(
    ledgerId: string,
    userId: string | undefined,
  ): Promise<LedgerAttributes> {
    const snapshot = await this.loadSnapshot(ledgerId, userId);
    return collectAttributes(snapshot.directives, snapshot.fiscalYearEnd);
  }

  /**
   * Fava's `TimeFilter.date_range`: no window for an empty `time` (Fava's
   * `if time:`), and a 400 for one it cannot read.
   */
  private timeWindow(
    time: string | undefined,
    fiscalYearEnd?: FiscalYearEndOption,
  ): IntervalWindow | undefined {
    if (!time) return undefined;
    try {
      return parseDateRange(time, fiscalYearEnd);
    } catch (error) {
      if (error instanceof TimeFilterParseError) {
        throw new BadUserInputError(error.message);
      }
      throw error;
    }
  }

  /** Apply Fava `get_filtered`, mapping a bad `time` string to a 400. */
  private async applyFilters(
    directives: DirectiveJson[],
    opts: {
      account?: string;
      filter?: string;
      time?: string;
      fiscalYearEnd?: FiscalYearEndOption;
    },
  ): Promise<DirectiveJson[]> {
    try {
      return await filterDirectivesAsync(directives, opts);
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
   * Apply Fava's full `get_filtered(account, filter, time)` for a balance-
   * summing report: account/advanced filters via {@link filterDirectives}, then
   * — when `time` is set — the `TimeFilter` summarization via
   * {@link clampDirectives} (beancount `summarize.clamp_opt`). Returns the
   * clamped stream plus the `[begin, end)` window (so the chart series use
   * `complete=false` interval boundaries). Mirrors
   * `LedgerFinanceService.loadReportDirectives`, including its reading of a
   * transaction the ledger did not book as stock keeps it (w31-routine/312).
   */
  private async clampReportDirectives(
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
      const filtered = await filterDirectivesAsync(
        stockKeptEntries(directives),
        { account: opts.account, filter: opts.filter },
      );
      // Empty string (dashboard's "no time filter") is treated as no filter.
      const range = this.timeWindow(opts.time, opts.fiscalYearEnd);
      if (!range) return { directives: filtered };
      const clamped = clampDirectives(
        filtered,
        range.begin,
        range.end,
        opts.clamp,
      );
      return {
        directives: clamped,
        window: { begin: range.begin, end: range.end },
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

  async getAttributes(params: BaseParams): Promise<AttributesPublic> {
    const { ledgerId, userId } = params;
    return toAttributesPublic(await this.loadAttributes(ledgerId, userId));
  }

  async getCommodities(
    params: BaseParams & Pick<FilterParams, "time">,
  ): Promise<CommodityPairWithPricesPublic[]> {
    const { ledgerId, userId, time } = params;
    const snapshot = await this.loadSnapshot(ledgerId, userId);
    const operatingCurrencies =
      snapshot.options.operating_currencies.length > 0
        ? snapshot.options.operating_currencies
        : ["USD"];
    // Fava's filtered `prices()`: the pairs and their settled points come from
    // the whole ledger, and only the points are cut to the `time` window.
    return commodityPairsWithPrices(
      snapshot.directives,
      operatingCurrencies,
      this.timeWindow(time, snapshot.fiscalYearEnd),
    );
  }

  async getEvents(params: BaseParams & FilterParams): Promise<EventPublic[]> {
    const { ledgerId, userId, account, filter, time } = params;
    // Pure listing of Event directives — filtering (incl. time-truncate) selects
    // real entries, so the engine matches fava for every filter.
    const snapshot = await this.loadSnapshot(ledgerId, userId, filter);
    const filtered = await this.applyFilters(snapshot.directives, {
      account,
      filter,
      time,
      fiscalYearEnd: snapshot.fiscalYearEnd,
    });
    return toEventsPublic(collectEvents(filtered));
  }

  async getDocuments(
    params: BaseParams & FilterParams,
  ): Promise<DocumentPublic[]> {
    const { ledgerId, userId, account, filter, time } = params;
    const snapshot = await this.loadSnapshot(ledgerId, userId, filter);
    const filtered = await this.applyFilters(snapshot.directives, {
      account,
      filter,
      time,
      fiscalYearEnd: snapshot.fiscalYearEnd,
    });
    return toDocumentsPublic(collectDocuments(filtered));
  }

  async getPayeeTransactions(
    params: BaseParams & { payee: string },
  ): Promise<TransactionPublic | null> {
    const { directives } = await this.loadSnapshot(
      params.ledgerId,
      params.userId,
    );
    return this.lastTransaction(directives, (t) => t.payee === params.payee);
  }

  async getNarrationTransactions(
    params: BaseParams & { narration: string },
  ): Promise<TransactionPublic | null> {
    const { directives } = await this.loadSnapshot(
      params.ledgerId,
      params.userId,
    );
    return this.lastTransaction(
      directives,
      (t) => (t.narration ?? "") === params.narration,
    );
  }

  /**
   * Fava `payee_transaction`/`narration_transaction`: the LAST matching txn,
   * as a template for the next entry. A transaction the ledger did not book is
   * passed over (w31-routine/215): stock leaves one it cannot categorize out of its
   * entries, and keeps one whose booking fails with no postings, which
   * templates nothing, so the last booked one is returned instead.
   */
  private lastTransaction(
    directives: DirectiveJson[],
    match: (txn: Extract<DirectiveJson, { type: "transaction" }>) => boolean,
  ): TransactionPublic | null {
    for (let i = directives.length - 1; i >= 0; i -= 1) {
      const directive = directives[i];
      if (
        directive.type === "transaction" &&
        !isUnbookedDirective(directive) &&
        match(directive)
      ) {
        return {
          date: directive.date,
          payee: directive.payee ?? null,
          narration: directive.narration ?? "",
          tags: [...directive.tags],
          links: [...directive.links],
          postings: directive.postings.map((posting) => ({
            account: posting.account,
            amount: posting.units?.number ?? "",
            commodity: posting.units?.currency ?? "",
            // A `@@` total's per-unit price as stock divides it (w31-routine/265).
            price: shownPrice(posting)?.number ?? null,
          })),
        };
      }
    }
    return null;
  }

  async getPayeeAccounts(
    params: BaseParams & { payee: string },
  ): Promise<string[]> {
    const { ledgerId, userId, payee } = params;
    const snapshot = await this.loadSnapshot(ledgerId, userId);
    return accountsForPayee(snapshot.directives, payee);
  }

  async getErrors(params: BaseParams): Promise<BeancountErrorPublic[]> {
    const { ledgerId, userId } = params;
    const snapshot = await this.loadSnapshot(ledgerId, userId);
    return toBeancountErrorsPublic(snapshot.errors);
  }

  async getFavaOptions(params: BaseParams): Promise<FavaOptionsPublic> {
    const { ledgerId, userId } = params;
    const snapshot = await this.loadSnapshot(ledgerId, userId);
    return parseFavaOptions(snapshot.directives);
  }

  /**
   * The managed price overlay without a parse: status needs only the feed
   * cache, so reading it never costs an engine run.
   */
  private async loadManagedPrices(
    ledgerId: string,
    userId: string | undefined,
    refresh = false,
  ): Promise<ManagedPriceSourcePublic[]> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { managedPrices } = await loadCachedFileMapForRepo(
      client as GiteaCommitClient,
      this.cacheHelper,
      ledgerOwner,
      ledgerName,
      { refreshManagedPrices: refresh },
    );
    return toManagedPricesPublic(managedPrices);
  }

  async getManagedPrices(
    params: BaseParams,
  ): Promise<ManagedPriceSourcePublic[]> {
    return this.loadManagedPrices(params.ledgerId, params.userId);
  }

  async refreshManagedPrices(
    params: BaseParams,
  ): Promise<ManagedPriceSourcePublic[]> {
    return this.loadManagedPrices(params.ledgerId, params.userId, true);
  }

  async checkProjectedErrors(
    params: BaseParams & {
      overlays: ProjectedFileOverlay[];
      enforceInputLimits?: boolean;
      addedFiles?: readonly string[];
    },
  ): Promise<BeancountErrorPublic[]> {
    const { projected, entryPoint, repoPaths } =
      await this.projectFileMap(params);
    // The engine throws on a missing entry point, which reached callers as an
    // outage; a projection that removes it is a ledger that will not load,
    // and that is an error to preview like any other (w23-routine/031).
    if (!Object.hasOwn(projected, entryPoint)) {
      return [
        {
          message: `Entry point ${entryPoint} does not exist; the ledger would not load`,
          source: null,
          code: null,
          hint: `Keep ${entryPoint}: replace its content instead of deleting or renaming it.`,
          severity: "error",
        },
      ];
    }
    const snapshot = await parseLedgerFiles(projected, entryPoint, {
      repoPaths,
    });
    return toBeancountErrorsPublic(snapshot.errors);
  }

  async projectedEntryIds(
    params: BaseParams & {
      overlays: ProjectedFileOverlay[];
      ranges: ReplacedSourceRange[];
      enforceInputLimits?: boolean;
    },
  ): Promise<(string | null)[]> {
    const { projected, entryPoint, repoPaths } =
      await this.projectFileMap(params);
    const { ranges } = params;
    if (!Object.hasOwn(projected, entryPoint)) return ranges.map(() => null);
    // One full, correctly booked parse, as after a slice save: a directive
    // hashed in isolation would mis-hash lot reductions and lose pushtags.
    const snapshot = await parseLedgerFiles(projected, entryPoint, {
      repoPaths,
      includeSourceDetails: true,
    });
    return resolveEntryIdsAtSources(snapshot, ranges).map((id) => id ?? null);
  }

  async projectedSourceFiles(
    params: BaseParams & {
      overlays: ProjectedFileOverlay[];
      enforceInputLimits?: boolean;
    },
  ): Promise<string[]> {
    const { projected, entryPoint } = await this.projectFileMap(params);
    return Object.hasOwn(projected, entryPoint)
      ? collectSourceFiles(projected, entryPoint)
      : [];
  }

  /**
   * The repository's file map with `overlays` applied (`null` deletes), and
   * the paths of the tree the commit would leave (`repoPaths`), `addedFiles`
   * included.
   */
  private async projectFileMap(
    params: BaseParams & {
      overlays: ProjectedFileOverlay[];
      enforceInputLimits?: boolean;
      addedFiles?: readonly string[];
    },
  ): Promise<{
    projected: Record<string, string>;
    entryPoint: string;
    repoPaths: string[];
  }> {
    const { ledgerId, userId, overlays, enforceInputLimits = true } = params;
    // No file-count cap here: the commit accepts any number of files, so a
    // preview that refused more would contradict it (w23-routine/206). What bounds the
    // parse is the byte cap below.
    if (!Array.isArray(overlays)) {
      throw new BadUserInputError("files must be a list of paths and contents");
    }
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { files, entryPoint, repoPaths, managedPricePaths, ref } =
      await loadCachedFileMapForRepo(
        client as GiteaCommitClient,
        this.cacheHelper,
        ledgerOwner,
        ledgerName,
      );
    // The committed files alone: the managed feeds are resolved again below,
    // over the includes the projection holds.
    const projected: Record<string, string> = { ...files };
    for (const path of managedPricePaths) delete projected[path];
    const written = new Set<string>();
    const deleted = new Set<string>();
    let totalBytes = 0;
    overlays.forEach((overlay, index) => {
      if (
        overlay === null ||
        typeof overlay !== "object" ||
        typeof overlay.path !== "string"
      ) {
        throw new BadUserInputError(`files[${index}] must name a path`);
      }
      assertSafeRepoPath(overlay.path, `files[${index}].path`);
      assertNotManagedPricePath(overlay.path, managedPricePaths);
      if (overlay.content === null || overlay.content === undefined) {
        delete projected[overlay.path];
        written.delete(overlay.path);
        deleted.add(overlay.path);
        return;
      }
      if (typeof overlay.content !== "string") {
        throw new BadUserInputError(
          `files[${index}].content must be base64 text or null`,
        );
      }
      const text = decodeProjectedText(overlay.content);
      totalBytes += text.length;
      if (enforceInputLimits && totalBytes > MAX_PROJECTED_BYTES) {
        throw new BadUserInputError(
          `projected contents exceed ${MAX_PROJECTED_BYTES} bytes`,
        );
      }
      projected[overlay.path] = text;
      deleted.delete(overlay.path);
      written.add(overlay.path);
    });
    // The tree the commit leaves, not the one the load read: `document`
    // paths, documents roots and discovery are checked against it, so a write
    // that deletes or moves a document file previews the errors its commit
    // reports, and one that adds the file does not report it missing (w31-routine/027).
    const committed = new Set(repoPaths);
    const projectedPaths = [
      ...repoPaths.filter((path) => !deleted.has(path)),
      ...new Set(
        [...written, ...(params.addedFiles ?? [])].filter(
          (path) => !committed.has(path),
        ),
      ),
    ];
    if (!Object.hasOwn(projected, entryPoint)) {
      return { projected, entryPoint, repoPaths: projectedPaths };
    }
    // A write that adds an include of a committed file the load never reached
    // (`include "accounts.txt"`, a glob over `.ldg` files) gets that file from
    // the same commit, as the commit's own load would (w31-routine/022).
    const included = await fetchProjectedIncludes(
      client as GiteaCommitClient,
      ledgerOwner,
      ledgerName,
      { files: projected, repoPaths, ref, written, deleted },
    );
    // A write that adds or moves a managed include gets its feed, from the
    // cache or one fetch, as the commit's own load would (w1/221).
    const overlaid = await overlayProjectedManagedPrices(
      included,
      entryPoint,
      this.cacheHelper,
    );
    return { projected: overlaid, entryPoint, repoPaths: projectedPaths };
  }

  async checkLedgerFiles(params: {
    files: { path: string; content: string }[];
  }): Promise<BeancountErrorPublic[]> {
    const { files } = params;
    if (!Array.isArray(files) || files.length > MAX_PROJECTED_FILES) {
      throw new BadUserInputError(
        `at most ${MAX_PROJECTED_FILES} files may be checked at once`,
      );
    }
    const fileMap: Record<string, string> = {};
    let totalBytes = 0;
    files.forEach((file, index) => {
      if (
        file === null ||
        typeof file !== "object" ||
        typeof file.content !== "string"
      ) {
        throw new BadUserInputError(`files[${index}] must carry text content`);
      }
      assertSafeRepoPath(file.path, `files[${index}].path`);
      const text = decodeProjectedText(file.content);
      totalBytes += text.length;
      if (totalBytes > MAX_PROJECTED_BYTES) {
        throw new BadUserInputError(
          `files exceed ${MAX_PROJECTED_BYTES} bytes`,
        );
      }
      fileMap[file.path] = text;
    });
    if (!Object.hasOwn(fileMap, DEFAULT_ENTRY_POINT)) {
      throw new BadUserInputError(
        `files must include the entry point ${DEFAULT_ENTRY_POINT}`,
      );
    }
    const snapshot = await parseLedgerFiles(fileMap, DEFAULT_ENTRY_POINT, {
      repoPaths: Object.keys(fileMap),
    });
    return toBeancountErrorsPublic(snapshot.errors);
  }

  async getCurrencies(params: BaseParams): Promise<string[]> {
    const { ledgerId, userId } = params;
    return (await this.loadAttributes(ledgerId, userId)).currencies;
  }

  /**
   * The ledger's Beancount source files (`main.bean` plus everything it
   * transitively `include`s) — i.e. the set of valid targets for a new entry.
   */
  async getSourceFiles(params: BaseParams): Promise<string[]> {
    const { ledgerId, userId } = params;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const client = await this.giteaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );
    const { sourceFiles } = await loadCachedFileMapForRepo(
      client as GiteaCommitClient,
      this.cacheHelper,
      ledgerOwner,
      ledgerName,
      { committedOnly: true },
    );
    return sourceFiles;
  }

  async getTags(params: BaseParams): Promise<string[]> {
    const { ledgerId, userId } = params;
    return (await this.loadAttributes(ledgerId, userId)).tags;
  }

  async getYears(params: BaseParams): Promise<string[]> {
    const { ledgerId, userId } = params;
    return (await this.loadAttributes(ledgerId, userId)).years;
  }

  async getLinks(params: BaseParams): Promise<string[]> {
    const { ledgerId, userId } = params;
    return (await this.loadAttributes(ledgerId, userId)).links;
  }

  async getNarrations(params: BaseParams): Promise<string[]> {
    const { ledgerId, userId } = params;
    return (await this.loadAttributes(ledgerId, userId)).narrations;
  }

  async getPayees(params: BaseParams): Promise<string[]> {
    const { ledgerId, userId } = params;
    return (await this.loadAttributes(ledgerId, userId)).payees;
  }

  async getAccountLastEntries(
    params: BaseParams & FilterParams,
  ): Promise<AccountLastEntryPublic[]> {
    const { ledgerId, userId, account, filter, time } = params;

    // Fava's handler mixes the FULL and FILTERED ledgers (`reports.py`):
    //   - the account list is `ledger.attributes.accounts` (FULL) restricted to
    //     Assets/Liabilities,
    //   - `last_entry.date` is `ledger.accounts[acc].last_entry` (FULL — the
    //     `time` filter does NOT move the reported date),
    //   - the balance is `conversion.units(Tree(filtered.entries).get(acc))`
    //     (the FILTERED/CLAMPED balance, in UNITS).
    // Fava links the date to that entry's context; `entry_hash` is the same
    // entry's ID here, as the journal and the entry page key it.
    const {
      directives: fullDirectives,
      reportAccounts,
      fiscalYearEnd,
    } = await this.loadSnapshot(ledgerId, userId, filter);
    const attributes = collectAttributes(fullDirectives);
    const ledgerAccounts = collectLedgerAccounts(
      fullDirectives,
      buildEntryIdMap(fullDirectives),
    );

    const { directives: reportDirectives } = await this.clampReportDirectives(
      fullDirectives,
      {
        account,
        filter,
        time,
        fiscalYearEnd,
        clamp: reportAccounts.clamp,
      },
    );
    const ownBalances = accountOwnUnitBalances(reportDirectives);

    // Assets & Liabilities accounts that have a last entry (fava filters to
    // these two roots and skips accounts with no referencing directive). The
    // roots honor the ledger's `name_assets`/`name_liabilities` overrides.
    const balanceRoots = [
      reportAccounts.roots.assets,
      reportAccounts.roots.liabilities,
    ];
    return attributes.accounts
      .filter((acc) =>
        balanceRoots.some((root) => acc === root || acc.startsWith(`${root}:`)),
      )
      .flatMap((acc) => {
        const last = ledgerAccounts[acc]?.last_entry;
        if (!last) return [];
        return [
          {
            account: acc,
            date: last.date,
            balance: ownBalances.get(acc) ?? {},
            entry_hash: last.entry_hash,
          },
        ];
      });
  }

  async getEntriesCountPerType(
    params: BaseParams & FilterParams,
  ): Promise<EntriesCountPerTypePublic[]> {
    const { ledgerId, userId, account, filter, time } = params;
    // Fava counts over `get_filtered(account, filter, time)`. A `time` filter
    // counts the CLAMPED stream (the summarize/transfer synthetic transactions
    // replace the pre-period entries), so the clamp is required — this is not a
    // plain truncate. A sale that failed booking is still counted, as stock
    // keeps it; a transaction stock refuses before booking is not (w31-routine/312).
    const snapshot = await this.loadSnapshot(ledgerId, userId, filter);
    const { directives } = await this.clampReportDirectives(
      snapshot.directives,
      {
        account,
        filter,
        time,
        fiscalYearEnd: snapshot.fiscalYearEnd,
        clamp: snapshot.reportAccounts.clamp,
      },
    );
    // Managed price feeds are not the customer's entries (ADR 015 section 9):
    // the dashboard sums this report as the tier-usage counter, and a feed
    // must never look like it consumed the ledger's directive allowance.
    const isManagedPrice = managedPriceDirectiveMatcher(snapshot.managedPrices);
    return toEntriesCountPerTypePublic(
      entriesCountPerType(
        isManagedPrice
          ? directives.filter((directive) => !isManagedPrice(directive))
          : directives,
      ),
    );
  }

  async getPostingsPerAccount(
    params: BaseParams & FilterParams,
  ): Promise<PostingsPerAccountPublic[]> {
    const { ledgerId, userId, account, filter, time } = params;
    // Same filtered/clamped report stream as getEntriesCountPerType. Account
    // filters select matching entries; accountEntryCounts then tallies every
    // posting on those entries (including counterpart accounts).
    const snapshot = await this.loadSnapshot(ledgerId, userId, filter);
    const { directives } = await this.clampReportDirectives(
      snapshot.directives,
      {
        account,
        filter,
        time,
        fiscalYearEnd: snapshot.fiscalYearEnd,
        clamp: snapshot.reportAccounts.clamp,
      },
    );
    return toPostingsPerAccountPublic(accountEntryCounts(directives));
  }

  async getAccountReport(
    params: BaseParams & AccountReportParams,
  ): Promise<AccountReportPublic> {
    const {
      ledgerId,
      userId,
      accountName,
      account,
      filter,
      time,
      conversion,
      interval,
    } = params;

    const {
      directives: fullDirectives,
      options,
      reportAccounts,
      fiscalYearEnd,
    } = await this.loadSnapshot(ledgerId, userId, filter);
    // Fava values against the FULL ledger's price map (see finance service).
    const priceMap = buildPriceMap(fullDirectives);
    const { directives, window } = await this.clampReportDirectives(
      fullDirectives,
      {
        account,
        filter,
        time,
        fiscalYearEnd,
        clamp: reportAccounts.clamp,
      },
    );
    // Fava's default report conversion is the ledger's OPERATING currency, not
    // hardcoded USD, and the dashboard's "" ("no conversion" sentinel) must
    // resolve the same way — parity with LedgerFinanceService, so the account
    // page agrees with the overview/income-statement/balance-sheet reports.
    const { target } = resolveConversion(
      conversion,
      directives,
      options.operating_currencies ?? [],
      collectLedgerCommodities(fullDirectives),
    );
    const key = (interval ?? "month") as IntervalKey;
    const strip = (rows: { date: string; balance: Record<string, string> }[]) =>
      rows.map((row) => ({ date: row.date, balance: row.balance }));
    return {
      linechart_data: linechartSeries(
        directives,
        [accountName],
        target,
        priceMap,
      ),
      // An income or expenses account's totals value each posting on its
      // own date, as the income statement's rows do (w1/m49).
      interval_totals_data: strip(
        intervalTotals(
          directives,
          key,
          [accountName],
          target,
          priceMap,
          window,
          {
            flowRoots: [
              reportAccounts.roots.income,
              reportAccounts.roots.expenses,
            ],
            fiscalYearEnd,
          },
        ),
      ),
      account_balance_data: accountBalanceSeries(
        directives,
        key,
        [accountName],
        target,
        priceMap,
        window,
        { fiscalYearEnd },
      ),
    };
  }

  async getIntervalTotals(
    params: BaseParams & AccountReportParams,
  ): Promise<DateAndBalanceWithAccountBalancePublic[]> {
    const {
      ledgerId,
      userId,
      accountName,
      account,
      filter,
      time,
      conversion,
      interval,
    } = params;

    const {
      directives: fullDirectives,
      options,
      reportAccounts,
      fiscalYearEnd,
    } = await this.loadSnapshot(ledgerId, userId, filter);
    const priceMap = buildPriceMap(fullDirectives);
    const { directives, window } = await this.clampReportDirectives(
      fullDirectives,
      {
        account,
        filter,
        time,
        fiscalYearEnd,
        clamp: reportAccounts.clamp,
      },
    );
    // Same operating-currency default as getAccountReport (see above).
    const { target } = resolveConversion(
      conversion,
      directives,
      options.operating_currencies ?? [],
      collectLedgerCommodities(fullDirectives),
    );
    const key = (interval ?? "month") as IntervalKey;
    // Income and expenses value each posting on its own date (w1/m49).
    return intervalTotals(
      directives,
      key,
      [accountName],
      target,
      priceMap,
      window,
      {
        flowRoots: [reportAccounts.roots.income, reportAccounts.roots.expenses],
        fiscalYearEnd,
      },
    );
  }
}
