import { NewLedgerErrorsError } from "@/shared/errors";
import { parseLedgerId } from "@/shared/str";
import type { Identity } from "@/server/api/identity";
import type { ILedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import type { ILedgerRepoService } from "@/features/ledger/service/ledger-repo-service";
import {
  closedBudgetAccount,
  fileBudgetAccounts,
  liveOpens,
  oncePerAccount,
  rootOf,
  unmatchedBudgetCurrency,
  unopenedBudgetAccount,
  type BudgetClose,
  type BudgetOpen,
} from "./budget-account-check";
import { renameAccountName } from "./account-rename";
import {
  atCurrentLines,
  atLinesBeforeEdits,
  checkFailureMessage,
  hasParseError,
  toBeanCheckErrors,
  toWriteValidation,
  type AccountRenaming,
  type BeanCheckError,
  type DroppedLines,
  type FileRenames,
  type LineEdits,
  type WriteValidation,
} from "./bean-check-errors";

/**
 * The file-write twin of the entry gate (w23-routine/m15): a file commit that would
 * add bean-check errors the ledger did not have is refused with
 * VALIDATION_FAILED naming each, unless the caller says `allow_invalid`
 * (`allowInvalid` on REST). Errors the ledger already had never block, so a
 * write that fixes or merely keeps them passes. The verdict is always
 * computed — the override suppresses only the refusal — and is returned so
 * the commit can report it.
 */
function assertFileWriteValid(
  { newErrors }: WriteValidation,
  allowInvalid: boolean,
): void {
  if (allowInvalid || newErrors.length === 0) return;
  const detail = newErrors
    .map((error) =>
      error.source ? `${error.message} (${error.source})` : error.message,
    )
    .join("; ");
  throw new NewLedgerErrorsError("files", newErrors.length, detail, {
    hasParseError: hasParseError(newErrors),
  });
}

/** A file as a write would leave it; `null` content projects a deletion. */
export type FileOverlay = { path: string; content: string | null };

/**
 * The files a set of ledger-service operations would leave: base64 contents
 * decoded to text, a delete as `null`.
 */
export function overlaysOf(
  operations: readonly {
    operation: string;
    path: string;
    content?: string | null;
  }[],
): FileOverlay[] {
  return operations.map((operation) => ({
    path: operation.path,
    content:
      operation.operation === "delete"
        ? null
        : Buffer.from(operation.content ?? "", "base64").toString("utf-8"),
  }));
}

/** What the gate needs of the ledger services, REST and MCP alike. */
export interface FileWriteGateServices {
  ledgerRepo: Pick<ILedgerRepoService, "checkProjectedFiles"> &
    Partial<
      Pick<ILedgerRepoService, "getFilesContent" | "projectedSourceFiles">
    >;
  ledgerData?: {
    getErrors?: (params: {
      ledgerId: string;
      identity: Identity;
    }) => Promise<Parameters<typeof toBeanCheckErrors>[0]>;
    getSourceFiles?: (params: {
      ledgerId: string;
      identity: Identity;
    }) => Promise<string[]>;
  };
  /**
   * The ledger's accounts, for {@link unopenedBudgets}, the opens under a
   * budget's account, for its currency, and the closes under its root, for
   * its date. A composition without the accounts, or without
   * `getFilesContent`, does not check budgets; one without the opens does not
   * check their currencies, and one without the closes their dates.
   */
  ledgerAccount?: Pick<ILedgerAccountService, "getAccounts"> &
    Partial<Pick<ILedgerAccountService, "getOpensUnder" | "getClosesUnder">>;
}

/** A file's budgets and opens, as {@link fileBudgetAccounts} reads them. */
type ReadFile = { path: string } & ReturnType<typeof fileBudgetAccounts>;

/** The accounts a file's `open` directives open. */
const openedIn = ({ opens }: Pick<ReadFile, "opens">) =>
  opens.map(({ account }) => account);

/** A budget's account, currency and date: the budget itself, wherever it is. */
const datedKey = ({ account, currency, date }: ReadFile["budgets"][number]) =>
  `${account} ${currency ?? ""} ${date}`;

/** The files loaded before and after a write, when already known. */
type LoadedFiles = {
  before?: readonly string[];
  after?: readonly string[];
};

/**
 * Share one `projectedSourceFiles` read for `overlays` between
 * {@link gateFileWrite} and {@link unloadedLedgerFiles} so a file write does
 * not ask the ledger service for the same projection twice (w31-routine/549).
 */
export function withCachedProjection(
  services: FileWriteGateServices,
  overlays: readonly FileOverlay[],
): FileWriteGateServices {
  const read = services.ledgerRepo.projectedSourceFiles;
  if (!read) return services;
  let cached: Promise<string[]> | undefined;
  const ledgerRepo: FileWriteGateServices["ledgerRepo"] = {
    checkProjectedFiles: (params) =>
      services.ledgerRepo.checkProjectedFiles(params),
    ...(services.ledgerRepo.getFilesContent && {
      getFilesContent: (params) => services.ledgerRepo.getFilesContent!(params),
    }),
    projectedSourceFiles: (params) => {
      if (params.overlays !== overlays) {
        return read.call(services.ledgerRepo, params);
      }
      return (cached ??= read.call(services.ledgerRepo, params));
    },
  };
  return { ...services, ledgerRepo };
}

/**
 * The files the ledger loads before and after `overlays`, when the composition
 * can project them. An `undefined` `after` means the composition cannot list
 * projected source files (e.g. a minimal test stub), so callers preserve the
 * fallback of checking every overlay as loaded.
 */
async function readLoadedFiles(
  services: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
  known?: LoadedFiles,
): Promise<LoadedFiles> {
  const { ledgerRepo, ledgerData } = services;
  if (known?.after === undefined && !ledgerRepo.projectedSourceFiles) {
    return {};
  }
  const readAfter = async (): Promise<readonly string[] | undefined> => {
    if (known?.after !== undefined) return known.after;
    const paths = await ledgerRepo.projectedSourceFiles!({
      ledgerId,
      identity,
      overlays,
    });
    return Array.isArray(paths) ? paths : undefined;
  };
  const readBefore = async (): Promise<readonly string[] | undefined> => {
    if (known?.before !== undefined) return known.before;
    if (ledgerData?.getSourceFiles) {
      const paths = await ledgerData.getSourceFiles({ ledgerId, identity });
      if (Array.isArray(paths)) return paths;
    }
    if (!ledgerRepo.projectedSourceFiles) return undefined;
    const paths = await ledgerRepo.projectedSourceFiles({
      ledgerId,
      identity,
      overlays: [],
    });
    return Array.isArray(paths) ? paths : undefined;
  };
  const [after, before] = await Promise.all([readAfter(), readBefore()]);
  return after === undefined ? {} : { after, before };
}

/**
 * The budgets a file write leaves on an account the ledger does not open, as
 * new errors at their line (w31-routine/168, w31-routine/169). bean-check never reads a
 * `custom "budget"` account, so a budget on a misspelt one committed with "No
 * new bean-check errors" and matched no report; the entry writes already
 * refused it (w23-routine/071, w31-routine/094, w31-routine/096). Two budgets count:
 *
 * - one the write adds: on an account the written files did not budget
 *   before, so a write that keeps or moves a budget the ledger already had
 *   passes, as an error it already had does;
 * - one anywhere in the ledger whose account the write unopens: a write or
 *   delete that drops the only `open` of its account, or of every account
 *   under it, orphans a budget that matched before.
 *
 * An account counts as opened when the ledger has it, has one under it, or an
 * `open` in the written files opens it, unless the write drops the `open` its
 * files held and no other file the ledger loads opens it. The rest of the
 * ledger is read only when the write drops an `open`.
 *
 * A budget the write adds, or moves to a date the written files did not budget
 * its account and currency on before, is also checked for closed accounts and
 * currency mismatches:
 * - when every account opened at or under its account is closed on or before
 *   that date ({@link closedBudgetAccount}, w1/468), judging the written files'
 *   own closes in place of those they rewrite;
 * - when every `open` at or under it still live on that date, as the write
 *   leaves the ledger, names currencies and none is the budget's
 *   ({@link unmatchedBudgetCurrency}, w1/444, w31-routine/603). An account
 *   closed by then counts toward no currency either, even when an earlier
 *   budget already used the same `(account, currency)`.
 *
 * It reads the ledger as it stands, so a write that commits first and reads
 * its verdict back (the revert) runs it before the commit (w31-routine/171).
 *
 * Given the account the write renames (`renaming`), a budget the written files
 * held on it or under it is the same budget under its new name, kept rather
 * than added, and is judged by its old name against the ledger as it stands.
 * So the account rename reports only the budgets it strands: moving the last
 * account under a budgeted parent out from under it (w31-routine/437). A
 * budget whose account is quoted stays on the old name, since the rename
 * rewrites no string, so renaming its account strands it too (w31-routine/450).
 */
export async function unopenedBudgets(
  services: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
  renaming?: AccountRenaming,
  loaded?: LoadedFiles,
): Promise<BeanCheckError[]> {
  const { ledgerRepo, ledgerAccount } = services;
  if (!ledgerAccount || !ledgerRepo.getFilesContent || overlays.length === 0)
    return [];
  // Restrict budgets, opens and closes to files the ledger actually loads
  // before/after the write (w31-routine/549): unloaded files (e.g. README.md or
  // unincluded .bean files) never count in Beancount and must neither refuse a
  // write nor mask/block budgets in loaded files.
  const { before: loadedBefore, after: loadedAfter } = await readLoadedFiles(
    services,
    identity,
    ledgerId,
    overlays,
    loaded,
  );
  const overlayMap = new Map(
    overlays.map(({ path, content }) => [path, content]),
  );
  const afterSet = loadedAfter !== undefined ? new Set(loadedAfter) : undefined;
  const beforeSet =
    loadedBefore !== undefined ? new Set(loadedBefore) : undefined;
  const writtenOverlays: ReadFile[] = [...overlayMap.entries()].flatMap(
    ([path, content]) =>
      content === null || (afterSet !== undefined && !afterSet.has(path))
        ? []
        : [{ path, ...fileBudgetAccounts(content) }],
  );
  // Existing repo files not in `overlays` that newly enter the loaded closure
  // (e.g. `main.bean` added an `include` of an already-committed file).
  const newlyIncludedPaths =
    afterSet !== undefined && beforeSet !== undefined
      ? [...afterSet].filter(
          (path) => !beforeSet.has(path) && !overlayMap.has(path),
        )
      : [];
  // Loaded files as they stood before the write that are modified, deleted, or
  // newly excluded by it (or all overlays when loaded files are unavailable).
  const currentPaths =
    afterSet === undefined
      ? [...overlayMap.keys()]
      : beforeSet !== undefined
        ? [...beforeSet].filter(
            (path) => overlayMap.has(path) || !afterSet.has(path),
          )
        : [...overlayMap.entries()]
            .filter(([path, content]) => content === null || afterSet.has(path))
            .map(([path]) => path);
  const toRead = [...currentPaths, ...newlyIncludedPaths];
  const fetched =
    toRead.length === 0
      ? []
      : await ledgerRepo.getFilesContent({
          ledgerId,
          identity,
          paths: toRead,
        });
  const currentPathSet = new Set(currentPaths);
  const newlyIncludedSet = new Set(newlyIncludedPaths);
  const current = fetched
    .filter(({ path }) => currentPathSet.has(path))
    .map(({ content }) => fileBudgetAccounts(content));
  const written: ReadFile[] = [
    ...writtenOverlays,
    ...fetched
      .filter(({ path }) => newlyIncludedSet.has(path))
      .map(({ path, content }) => ({ path, ...fileBudgetAccounts(content) })),
  ];
  if (written.length === 0 && current.length === 0) return [];
  // Each budget the files held, under the name the write leaves it on. The
  // rename rewrites account tokens, never a string (w31-routine/450).
  const held = current.flatMap(({ budgets }) =>
    budgets.map((budget) => ({
      ...budget,
      account:
        (renaming && !budget.quoted
          ? renameAccountName(budget.account, renaming.from, renaming.to)
          : undefined) ?? budget.account,
      was: budget.account,
    })),
  );
  // A kept budget's account by the name the ledger has it under.
  const formerly = new Map(held.map(({ account, was }) => [account, was]));
  const budgeted = new Set(held.map(({ account }) => account));
  const budgetedOn = new Set(held.map(datedKey));
  const reopened = new Set(written.flatMap(openedIn));
  const dropped = new Set(
    current.flatMap(openedIn).filter((account) => !reopened.has(account)),
  );
  const writtenPathSet = new Set([
    ...writtenOverlays.map(({ path }) => path),
    ...newlyIncludedPaths,
  ]);
  const restPaths =
    loadedAfter === undefined
      ? undefined
      : loadedAfter.filter((path) => !writtenPathSet.has(path));
  const rest: ReadFile[] | undefined =
    dropped.size === 0
      ? []
      : restPaths === undefined
        ? undefined
        : restPaths.length === 0
          ? []
          : (
              await ledgerRepo.getFilesContent({
                ledgerId,
                identity,
                paths: restPaths,
              })
            ).map(({ path, content }) => ({
              path,
              ...fileBudgetAccounts(content),
            }));
  // An account another loaded file still opens stays opened; without the
  // loaded files, no dropped `open` is known to be the last.
  const gone = new Set(
    rest === undefined
      ? []
      : [...dropped].filter(
          (account) => !rest.some((file) => openedIn(file).includes(account)),
        ),
  );
  const budgets = [
    ...written.flatMap(({ path, budgets: held }) =>
      held.map((budget) => ({
        path,
        ...budget,
        added: !budgeted.has(budget.account),
        newDate: !budgetedOn.has(datedKey(budget)),
      })),
    ),
    ...(gone.size === 0 ? [] : (rest ?? [])).flatMap(
      ({ path, budgets: held }) =>
        held.map((budget) => ({
          path,
          ...budget,
          added: false,
          newDate: false,
        })),
    ),
  ];
  // An added budget's account, currency and date are new to the files too.
  // Without a budget there is nothing to judge, so the accounts go unread.
  if (
    budgets.length === 0 ||
    (gone.size === 0 && !budgets.some(({ newDate }) => newDate))
  )
    return [];
  const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
  const before = await ledgerAccount.getAccounts(
    ledgerOwner,
    ledgerName,
    undefined,
    identity,
  );
  const opened = [
    ...before.filter((account) => !gone.has(account)),
    ...reopened,
  ];
  const unopened = budgets.flatMap(({ path, line, account, added }) => {
    const message = unopenedBudgetAccount(account, opened);
    // A budget that matched nothing before is an error the ledger had.
    return message === undefined ||
      (!added &&
        unopenedBudgetAccount(formerly.get(account) ?? account, before) !==
          undefined)
      ? []
      : [{ message, source: `${path}:${line}` }];
  });
  const judged = budgets.filter(
    ({ account, newDate }) =>
      newDate && unopenedBudgetAccount(account, opened) === undefined,
  );
  const { getOpensUnder, getClosesUnder } = ledgerAccount;
  if (judged.length === 0 || (!getOpensUnder && !getClosesUnder))
    return unopened;
  // The ledger's opens and closes in unchanged surviving loaded files, and the
  // written/newly-included loaded files' own.
  const elsewhere = ({ path }: { path?: string }) =>
    path === undefined || !currentPathSet.has(path);
  const writtenOpens: BudgetOpen[] = written.flatMap(({ path, opens }) =>
    opens.map(({ line, account, date, currencies }) => ({
      account,
      date,
      currencies,
      path,
      where: `${path}:${line}`,
    })),
  );
  const writtenCloses: BudgetClose[] = written.flatMap(({ path, closes }) =>
    closes.map(({ line, account, date }) => ({
      account,
      date,
      path,
      where: `${path}:${line}`,
    })),
  );
  const opensUnder =
    getOpensUnder &&
    oncePerAccount((account) =>
      getOpensUnder.call(
        ledgerAccount,
        ledgerOwner,
        ledgerName,
        account,
        identity,
      ),
    );
  const closesUnder = getClosesUnder
    ? oncePerAccount((root) =>
        getClosesUnder.call(
          ledgerAccount,
          ledgerOwner,
          ledgerName,
          root,
          identity,
        ),
      )
    : async () => [];
  const judgements = await Promise.all(
    judged.map(async ({ path, line, account, currency, date }) => {
      const closes = [
        ...(await closesUnder(rootOf(account))).filter(elsewhere),
        ...writtenCloses,
      ];
      const refused =
        (await closedBudgetAccount(account, date, opened, closes, async () => [
          ...((await opensUnder?.(rootOf(account))) ?? []).filter(elsewhere),
          ...writtenOpens,
        ])) ??
        (currency !== undefined && opensUnder
          ? unmatchedBudgetCurrency(
              account,
              currency,
              liveOpens(
                [
                  ...(await opensUnder(account)).filter(elsewhere),
                  ...writtenOpens,
                ],
                date,
                closes,
              ),
            )
          : undefined);
      return refused === undefined
        ? []
        : [
            {
              message: `${refused.reason} ${refused.remedy}.`,
              source: `${path}:${line}`,
            },
          ];
    }),
  );
  return [...unopened, ...judgements.flat()];
}

/**
 * Run the gate over a file write: bean-check over the projected contents
 * (`null` projects a deletion) against the ledger's current errors. A baseline
 * that cannot be read cannot tell an error the write adds from one the ledger
 * already had, so the verdict says it was not checked and why, as the
 * post-write verdict does (w23-routine/031), and nothing is refused on it (w23-routine/233).
 * A budget the write adds for an account the ledger does not open counts as a
 * new error too ({@link unopenedBudgets}).
 *
 * Given the account the write renames (`account`), an error the ledger had
 * that names it matches its copy under the new name, in the preview and the
 * commit alike (w31-routine/114), as a budget on it matches its copy.
 *
 * The budget check reads `budgetOverlays` when given, in place of `overlays`:
 * the account rename's text files, without the documents it moves unread
 * (w31-routine/437).
 *
 * Given the lines the write drops (`droppedLines`) or replaces (`edits`, for
 * the files it edits rather than writes whole), a refusal or a `dryRun` names
 * each new error at its line in the file as it stands, since neither commits
 * (w31-routine/102, w31-routine/118). A commit's verdict keeps the line after the write, where
 * the error then lives, as its post-write read reports it.
 */
export async function gateFileWrite(
  services: FileWriteGateServices,
  identity: Identity,
  ledgerId: string,
  overlays: FileOverlay[],
  allowInvalid: boolean,
  {
    renames,
    account,
    droppedLines,
    edits,
    dryRun = false,
    budgetOverlays = overlays,
    loadedFiles,
  }: {
    renames?: FileRenames;
    account?: AccountRenaming;
    droppedLines?: DroppedLines;
    edits?: LineEdits;
    dryRun?: boolean;
    budgetOverlays?: FileOverlay[];
    loadedFiles?: LoadedFiles;
  } = {},
): Promise<WriteValidation> {
  const getErrors = services.ledgerData?.getErrors;
  const readBaseline = async (): Promise<
    { errors: BeanCheckError[] } | { failure: string }
  > => {
    // A composition without the check service has nothing to report.
    if (!getErrors) return { errors: [] };
    try {
      return {
        errors: toBeanCheckErrors(
          (await getErrors.call(services.ledgerData, {
            ledgerId,
            identity,
          })) ?? [],
        ),
      };
    } catch (error) {
      return { failure: checkFailureMessage(error) };
    }
  };
  // Independent reads: the baseline does not wait for the projection.
  const [before, projectedErrors, budgetErrors] = await Promise.all([
    readBaseline(),
    services.ledgerRepo.checkProjectedFiles({ ledgerId, identity, overlays }),
    unopenedBudgets(
      services,
      identity,
      ledgerId,
      budgetOverlays,
      account,
      loadedFiles,
    ),
  ]);
  if ("failure" in before) {
    return {
      ...toWriteValidation([], []),
      valid: false,
      checked: false,
      checkError: before.failure,
    };
  }
  const checked = toWriteValidation(
    before.errors,
    toBeanCheckErrors(projectedErrors),
    renames,
    account,
  );
  // A budget on an unopened account is a new error like bean-check's own,
  // as the entry writes' previews report it (w23-routine/221, w31-routine/168).
  const projection: WriteValidation =
    budgetErrors.length === 0
      ? checked
      : {
          errorsBefore: checked.errorsBefore,
          errorsAfter: checked.errorsAfter + budgetErrors.length,
          newErrors: [...checked.newErrors, ...budgetErrors],
          valid: false,
        };
  let newErrors = projection.newErrors;
  if (droppedLines) newErrors = atCurrentLines(newErrors, droppedLines);
  if (edits) newErrors = atLinesBeforeEdits(newErrors, edits);
  const current = { ...projection, newErrors };
  assertFileWriteValid(current, allowInvalid);
  return dryRun ? current : projection;
}

/**
 * A ledger file by its name, in any letter case: an include loads `new.BEAN`
 * as it loads `new.bean`, so an orphan of either name leaves its entries out.
 */
const LEDGER_FILE = /\.(bean|beancount)$/iu;

/**
 * The ledger files a write creates or rewrites that no loaded file includes
 * (w1/227). Their entries count nowhere and bean-check never reads them, so
 * the write's verdict says nothing about them. Neither refused nor
 * auto-included: the owner keeps API file creation as it is and leaves the
 * entry point to the caller (w21/588). Empty when the ledger service cannot
 * answer, as the append's own check is (w23-routine/062).
 */
export async function unloadedLedgerFiles(
  services: {
    ledgerRepo: Partial<Pick<ILedgerRepoService, "projectedSourceFiles">>;
  },
  identity: Identity,
  ledgerId: string,
  overlays: { path: string; content: string | null }[],
): Promise<string[]> {
  const written = overlays
    .filter((overlay) => overlay.content !== null)
    .map((overlay) => overlay.path)
    .filter((path) => LEDGER_FILE.test(path));
  const { projectedSourceFiles } = services.ledgerRepo;
  if (written.length === 0 || !projectedSourceFiles) return [];
  try {
    const loaded = new Set(
      await projectedSourceFiles.call(services.ledgerRepo, {
        ledgerId,
        identity,
        overlays,
      }),
    );
    return written.filter((path) => !loaded.has(path));
  } catch {
    return [];
  }
}

/**
 * The sentences a write's summary adds for {@link unloadedLedgerFiles}: what
 * an orphan means, and the one-commit way to split a ledger (w1/m45).
 */
export function unloadedNotice(paths: readonly string[]): string {
  const one = paths.length === 1;
  return `${paths.join(", ")} ${one ? "is" : "are"} not included by any loaded file: ${one ? "its" : "their"} entries don't count and were not checked. Include ${one ? "it" : "them"} from a loaded file; to move existing entries into a new file, moveEntrySources with includeFrom does both in one commit.`;
}
