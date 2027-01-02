import { logger } from "@/shared/logger";
import { BadUserInputError, NotFoundError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
  type IAuthorizationService,
} from "@/server/api/authorization";
import type {
  ILedgerGeneratedFileWriter,
  ILedgerRepoService,
  LedgerFileEntry,
} from "@/features/ledger/service/ledger-repo-service";
import type { ILedgerDataService } from "@/features/ledger/service/ledger-data-service";
import type { ILedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import {
  type FileOverlay,
  gateFileWrite,
} from "@/features/ledger/utils/file-write-gate";
import { rootOf } from "@/features/ledger/utils/budget-account-check";
import { commitRename } from "@/features/ledger/utils/rename-write-race";
import { inLedgerWriteTurn } from "@/features/ledger/utils/ledger-write-turn";
import {
  accountRenameHint,
  explainUnconfirmed,
} from "@/features/ledger/utils/unconfirmed-write";
import { LEDGER_ENTRY_POINT } from "@/features/ledger/utils/ledger-entry-point";
import {
  accountFolder,
  documentRoots,
  holdsAccount,
  leadsToAccount,
} from "@/features/ledger/utils/document-folders";
import {
  ACCOUNT_NAME_RULE,
  isLedgerAccountName,
  isValidLeaf,
  LEDGER_ACCOUNT_NAME_RULE,
  loadsAsAccount,
  writtenAsAccount,
} from "@/features/ledger/utils/account-matcher";
import {
  type AccountRenameChange,
  accountNamesAt,
  accountNamesIn,
  accountNamesUnder,
  accountTokenOffsets,
  accountsRenamedByCommit,
  changedLines,
  equityRoot,
  renameAccountAt,
  renameAccountName,
  renameAccountOptions,
} from "@/features/ledger/utils/account-rename";
import { refileDocuments } from "@/features/ledger/utils/include-target";
import type {
  BankMappingMove,
  CommitTextChange,
  IAccountRenameWorkflow,
  ILedgerBankMappings,
  MovedBankMapping,
  RenameAccountInput,
  RenameAccountResult,
} from "./account-rename-workflow.types";

/** What to do next when no loaded file names the account to rename. */
const ACCOUNT_NOT_FOUND_HINT =
  "No file the ledger loads names this account or one under it. Read the ledger's account list and pass one of its names as from; account names are case-sensitive.";

/** The fix-it every refusal of a non-UTF-8 file gives (`assertWritableText`). */
const NOT_UTF8_HINT =
  "Re-encode the file as UTF-8 and write it whole — replace its full content, or push it with git.";

type RepoDeps = Pick<
  ILedgerRepoService,
  | "getFilesContent"
  | "checkProjectedFiles"
  | "projectedSourceFiles"
  | "listDirContent"
> &
  ILedgerGeneratedFileWriter;

/**
 * What the budget check reads of the ledger (w31-routine/437): the accounts it
 * opens. A rename keeps every budget it rewrites, under the new name, so it
 * never adds one whose currency or date the opens and closes would judge.
 */
type AccountDeps = Pick<ILedgerAccountService, "getAccounts">;

/** A file a rename moves out of an account's documents folder, at the sha it was listed with. */
type DocumentMove = { from: string; to: string; sha: string };

/**
 * Rename one account, and every account under it, across a hosted ledger's
 * loaded files in one commit (w1/m43; contract in `.pm/w1/m43/done/t001.md`).
 * Read, rename, gate the projection on new bean-check errors, then commit with
 * each file's sha, so a file changed since the read refuses the whole rename.
 * An option that names the account by its equity leaf follows it (w31-routine/214).
 * The account's documents folders move in the same commit (w31-routine/149), with
 * every `document` line that names a moved file, and the gate checks the tree
 * the moves leave (w31-routine/181); bank mappings move after it, and back after a
 * revert of it (w31-routine/150). The gate is the file writes' own, budgets
 * included, so moving the last account under a budgeted parent out from under
 * it is a new error (w31-routine/437). Sent again after its answer was lost, a
 * rename that was made moves the mappings alone (w31-routine/793).
 */
export class AccountRenameWorkflow implements IAccountRenameWorkflow {
  private readonly logger = logger.child({ module: "account-rename" });

  constructor(
    private readonly ledgerRepo: RepoDeps,
    private readonly ledgerData: Pick<ILedgerDataService, "getErrors">,
    private readonly ledgerAccount: AccountDeps,
    private readonly authorization: Pick<
      IAuthorizationService,
      "authorizeOrThrow"
    >,
    private readonly bankMappings: ILedgerBankMappings,
  ) {}

  async renameAccount(params: {
    identity: Identity;
    ledgerId: string;
    input: RenameAccountInput;
  }): Promise<RenameAccountResult> {
    const { identity, ledgerId, input } = params;
    // Write authority first: a read-only credential is FORBIDDEN, whatever
    // else is wrong with the request.
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource(ledgerId),
    });
    assertRenamable(input.from, input.to);
    const rename = () => this.renameAuthorized(params);
    return input.dryRun
      ? rename()
      : explainUnconfirmed(accountRenameHint(input.from, input.to), () =>
          inLedgerWriteTurn(ledgerId, rename),
        );
  }

  private async renameAuthorized({
    identity,
    ledgerId,
    input,
  }: {
    identity: Identity;
    ledgerId: string;
    input: RenameAccountInput;
  }): Promise<RenameAccountResult> {
    const { from, to, dryRun = false, allowInvalid = false } = input;
    // The files the ledger actually loads: an account in a file nothing
    // includes counts nowhere, so it is not part of the ledger to rename.
    const paths = await this.ledgerRepo.projectedSourceFiles({
      ledgerId,
      identity,
      overlays: [],
    });
    const files = (
      await this.ledgerRepo.getFilesContent({ ledgerId, identity, paths })
    ).map((file) => ({
      ...file,
      offsets: accountTokenOffsets(file.content, from),
    }));
    const names = new Set(
      files.flatMap((file) => accountNamesAt(file.content, file.offsets, from)),
    );
    if (names.size === 0) {
      return this.finishRename({ identity, ledgerId, input, files });
    }
    const accounts = [...names].map((name) => ({
      from: name,
      to: renameAccountName(name, from, to)!,
    }));
    const existing = accountNamesUnder(
      files.map((file) => file.content),
      to,
    );
    const merged = accounts.find(
      (account) => existing.has(account.to) && !names.has(account.to),
    );
    if (merged) {
      throw new BadUserInputError(
        `${merged.to} is already in the ledger; renaming ${merged.from} onto it would merge the two accounts. Rename to an account the ledger does not use.`,
      );
    }
    const entryPoint = files.find(
      (file) => file.path === LEDGER_ENTRY_POINT,
    )?.content;
    const documents = await this.documentMoves({
      ledgerId,
      identity,
      entryPoint,
      loaded: new Set(paths),
      from,
      to,
    });
    // A `document` line naming a moved file follows it (w31-routine/181), whatever
    // account the line is for.
    const refiled = new Map(documents.map((move) => [move.from, move.to]));
    // The equity root the entry point declares, under which an option names
    // an account by its leaf (w31-routine/214).
    const equity = equityRoot(entryPoint);
    const changed = files.flatMap((file) => {
      const renamed = renameAccountAt(
        file.content,
        file.offsets,
        from,
        to,
      ).text;
      const optioned = renameAccountOptions(renamed, equity, from, to);
      if (optioned !== renamed) {
        assertOptionLeaf(file.path, changedLines(renamed, optioned)[0]!, to);
      }
      const text = refileDocuments(file.path, optioned, refiled);
      if (text === file.content) return [];
      if (file.lossy) {
        // Rewriting would replace its undecodable bytes with U+FFFD.
        throw new BadUserInputError(
          `${file.path} is not valid UTF-8, so the rename cannot rewrite it without changing its other bytes`,
          "path",
          NOT_UTF8_HINT,
        );
      }
      return [
        {
          ...file,
          renamed: { text, changes: changedLines(file.content, text) },
        },
      ];
    });
    const rewritten = changed.map((file) => ({
      path: file.path,
      content: file.renamed.text,
    }));
    // Independent reads: the mappings need only the ledger, not the verdict.
    // A preview reports new errors; only a commit is refused for them (w23-routine/219).
    // An error the ledger had that names the account is the same error under
    // its new name, not a new one (w31-routine/114), and so is a budget on it.
    const [validation, mappings] = await Promise.all([
      gateFileWrite(
        {
          ledgerRepo: this.ledgerRepo,
          ledgerData: this.ledgerData,
          ledgerAccount: this.ledgerAccount,
        },
        identity,
        ledgerId,
        [
          ...rewritten,
          // The tree the commit leaves (w31-routine/181): each moved file gone from
          // its folder and present in the new one. Only its path is checked,
          // so its bytes are not read.
          ...documents.flatMap((move) => [
            { path: move.from, content: null },
            { path: move.to, content: "" },
          ]),
        ],
        dryRun || allowInvalid,
        // The budget check reads the files it judges, so it gets the text
        // files alone, never a moved statement (w31-routine/437). Account
        // renames never alter `include` directives, so the loaded closure stays
        // `paths`.
        {
          account: { from, to },
          budgetOverlays: rewritten,
          loadedFiles: { before: paths, after: paths },
        },
      ),
      this.mappingMoves(ledgerId, identity, (account) =>
        renameAccountName(account, from, to),
      ),
    ]);
    const lines = changed.reduce(
      (count, file) => count + file.renamed.changes.length,
      0,
    );
    const moved =
      documents.length === 0
        ? ""
        : `, ${documents.length} document${documents.length === 1 ? "" : "s"} moved`;
    const summary = `${from} to ${to}: ${lines} line${lines === 1 ? "" : "s"} in ${changed.length} file${changed.length === 1 ? "" : "s"}${moved}`;
    let commit: string | undefined;
    let mappingsUpdated = false;
    if (!dryRun) {
      ({ commit } = await commitRename(() =>
        this.ledgerRepo.changeGeneratedFiles({
          ledgerId,
          identity,
          operations: [
            ...changed.map((file) => ({
              operation: "update" as const,
              path: file.path,
              content: file.renamed.text,
              sha: file.sha,
            })),
            ...documents.map((move) => ({
              operation: "move" as const,
              path: move.to,
              from_path: move.from,
              sha: move.sha,
            })),
          ],
          message: `Rename ${from} to ${to}`,
        }),
      ));
      this.logger.info("Renamed account", {
        ledgerId,
        files: changed.length,
        lines,
        documents: documents.length,
      });
      mappingsUpdated = await this.moveBankMappings({
        ledgerId,
        moves: mappings,
      });
    }
    const leftBehind =
      !dryRun && !mappingsUpdated
        ? `; ${mappings.length} bank mapping${mappings.length === 1 ? " still names" : "s still name"} ${from}: map ${mappings.length === 1 ? "it" : "them"} to ${to} again`
        : "";
    return {
      message: `${dryRun ? "Would rename" : "Renamed"} ${summary}${leftBehind}`,
      from,
      to,
      accounts,
      files: changed.map((file) => ({
        path: file.path,
        changes: file.renamed.changes,
      })),
      documents: documents.map((move) => ({ from: move.from, to: move.to })),
      bankMappings: reportMappingMoves(mappings, mappingsUpdated),
      validation,
      dryRun,
      ...(commit !== undefined && { commit }),
    };
  }

  /**
   * What a rename whose answer was lost left to do (w31-routine/793): its
   * commit gave every file the new name, and the bank mappings, which move
   * after the answer, still have the old one. Each goes to an account the files
   * name; without one there is nothing to rename.
   */
  private async finishRename({
    identity,
    ledgerId,
    input: { from, to, dryRun = false },
    files,
  }: {
    identity: Identity;
    ledgerId: string;
    input: RenameAccountInput;
    files: readonly { content: string }[];
  }): Promise<RenameAccountResult> {
    const renamed = accountNamesUnder(
      files.map((file) => file.content),
      to,
    );
    const moves =
      renamed.size === 0
        ? []
        : (
            await this.mappingMoves(ledgerId, identity, (account) =>
              renameAccountName(account, from, to),
            )
          ).filter((move) => renamed.has(move.to));
    if (moves.length === 0) {
      throw new NotFoundError("Account", from, ACCOUNT_NOT_FOUND_HINT);
    }
    // No file changes, so this only counts the errors the ledger has.
    const validation = await gateFileWrite(
      { ledgerRepo: this.ledgerRepo, ledgerData: this.ledgerData },
      identity,
      ledgerId,
      [],
      true,
    );
    if (!dryRun) await this.remap(moves);
    return {
      message: `${dryRun ? "Would move" : "Moved"} ${moves.length} bank mapping${moves.length === 1 ? "" : "s"} from ${from} to ${to}; no file names ${from} any more`,
      from,
      to,
      accounts: [],
      files: [],
      documents: [],
      bankMappings: reportMappingMoves(moves, !dryRun),
      validation,
      dryRun,
    };
  }

  async revertedBankMappings({
    identity,
    ledgerId,
    files,
    overlays,
  }: {
    identity: Identity;
    ledgerId: string;
    files: CommitTextChange[];
    overlays: FileOverlay[];
  }): Promise<BankMappingMove[]> {
    const renamed = accountsRenamedByCommit(files);
    if (renamed.size === 0) return [];
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      resource: ledgerResource(ledgerId),
    });
    const moves = (
      await this.mappingMoves(ledgerId, identity, (account) =>
        renamed.get(account),
      )
    ).filter(
      ({ from, to }) => rootOf(from) === rootOf(to) && isLedgerAccountName(to),
    );
    if (moves.length === 0) return [];
    // One edited posting reads as a rename of its account, and a file nothing
    // includes renames none: only the loaded files say the account moved. They
    // name `Assets:cash` too, which the ledger reports as an error and no
    // mapping may hold, so its spelling is asked above.
    const names = await this.projectedAccountNames(
      ledgerId,
      identity,
      overlays,
    );
    return moves.filter(({ from, to }) => !names.has(from) && names.has(to));
  }

  async moveBankMappings({
    ledgerId,
    moves,
  }: {
    ledgerId: string;
    moves: BankMappingMove[];
  }): Promise<boolean> {
    if (moves.length === 0) return true;
    try {
      await this.remap(moves);
      return true;
    } catch (error) {
      // The commit stands; the result says which mappings it left behind,
      // so the next bank sync does not post to an account that is gone.
      this.logger.error("Bank mappings not updated after the commit", {
        ledgerId,
        error,
      });
      return false;
    }
  }

  private remap(moves: readonly BankMappingMove[]): Promise<void> {
    return this.bankMappings.remap(
      moves.map(({ id, plaidItemId, to }) => ({
        id,
        plaidItemId,
        ledgerAccount: to,
      })),
    );
  }

  /** The account names in the files the ledger loads once `overlays` land. */
  private async projectedAccountNames(
    ledgerId: string,
    identity: Identity,
    overlays: FileOverlay[],
  ): Promise<Set<string>> {
    const written = new Map(
      overlays.map(({ path, content }) => [path, content]),
    );
    const loaded = await this.ledgerRepo.projectedSourceFiles({
      ledgerId,
      identity,
      overlays,
    });
    const paths = loaded.filter((path) => !written.has(path));
    const unchanged =
      paths.length === 0
        ? []
        : await this.ledgerRepo.getFilesContent({ ledgerId, identity, paths });
    return accountNamesIn([
      ...loaded.flatMap((path) => written.get(path) ?? []),
      ...unchanged.map((file) => file.content),
    ]);
  }

  /** Every member's mappings whose account `rename` gives another name. */
  private async mappingMoves(
    ledgerId: string,
    identity: Identity,
    rename: (account: string) => string | undefined,
  ): Promise<BankMappingMove[]> {
    const mappings = await this.bankMappings.list({ ledgerId, identity });
    return mappings.flatMap(({ id, plaidItemId, name, ledgerAccount }) => {
      const to = rename(ledgerAccount);
      return to === undefined
        ? []
        : [{ id, plaidItemId, plaidAccount: name, from: ledgerAccount, to }];
    });
  }

  /**
   * The moves that keep `from`'s documents with it (w31-routine/149): every file
   * under its folders in each `option "documents"` root the entry point
   * declares, its descendants' folders included, to the same place under
   * `to`'s folder. Without them the folder names an account no entry uses,
   * and discovery drops every statement in it without a word, as stock
   * Beancount does. Its folders are each one discovery reads as its, a name
   * stored decomposed or full-width included (w31-routine/429), so each moves
   * to the one folder `to` is spelled as. A file the ledger loads stays, since
   * an include names it where it is. Refused when one of `to`'s folders
   * already holds a file, or two of `from`'s hold the same name, so two
   * folders never merge.
   */
  private async documentMoves({
    ledgerId,
    identity,
    entryPoint,
    loaded,
    from,
    to,
  }: {
    ledgerId: string;
    identity: Identity;
    entryPoint: string | undefined;
    loaded: ReadonlySet<string>;
    from: string;
    to: string;
  }): Promise<DocumentMove[]> {
    const moves: DocumentMove[] = [];
    if (entryPoint === undefined) return moves;
    const moving = new Set<string>();
    for (const root of documentRoots(entryPoint, LEDGER_ENTRY_POINT)) {
      const sources = await this.accountFolders(ledgerId, identity, root, from);
      const target = accountFolder(root, to);
      const arriving: DocumentMove[] = [];
      for (const source of sources) {
        for (const file of await this.filesUnder(ledgerId, identity, source)) {
          if (loaded.has(file.path) || moving.has(file.path)) continue;
          arriving.push({
            from: file.path,
            to: `${target}${file.path.slice(source.length)}`,
            sha: file.sha,
          });
        }
      }
      if (arriving.length === 0) continue;
      const left = new Set(arriving.map((move) => move.from));
      const landing = new Set(arriving.map((move) => move.to));
      const targets = new Set([
        target,
        ...(await this.accountFolders(ledgerId, identity, root, to)),
      ]);
      for (const folder of targets) {
        // When `folder` sits inside a `source` (parent → child, e.g.
        // `Assets:Bank` → `Assets:Bank:Checking`, NFKC variants included),
        // `filesUnder(source)` swept `folder`'s pre-existing files into
        // `left`; they already live in `to`'s folder rather than vacating it
        // (w31-routine/586).
        const nested = sources.some((source) =>
          folder.startsWith(`${source}/`),
        );
        const held = (await this.filesUnder(ledgerId, identity, folder)).find(
          (file) => nested || !left.has(file.path) || landing.has(file.path),
        );
        if (held) {
          throw new BadUserInputError(
            `${held.path} is already in ${folder}, the documents folder of ${to}; moving ${sources.join(" and ")} there would merge two folders. Move or remove the files in ${folder} first, or rename to another account.`,
            "to",
          );
        }
      }
      const destinations = new Map<string, string>();
      for (const move of arriving) {
        const other = destinations.get(move.to);
        if (other !== undefined) {
          throw new BadUserInputError(
            `${other} and ${move.from} are both documents of ${from} and would both move to ${move.to}. Rename or remove one of them first.`,
            "from",
          );
        }
        destinations.set(move.to, move.from);
      }
      for (const move of arriving) moving.add(move.from);
      moves.push(...arriving);
    }
    return moves;
  }

  /**
   * Each folder under `root` that holds `account`'s documents as discovery
   * reads a folder's name (w31-routine/429), listed one level at a time into
   * the folders that may lead to one.
   */
  private async accountFolders(
    ledgerId: string,
    identity: Identity,
    root: string,
    account: string,
  ): Promise<string[]> {
    const found: string[] = [];
    const pending = [root];
    while (pending.length > 0) {
      for (const entry of await this.listed(
        ledgerId,
        identity,
        pending.pop()!,
      )) {
        if (entry.type !== "dir") continue;
        const folders = (
          root === "" ? entry.path : entry.path.slice(root.length + 1)
        ).split("/");
        if (holdsAccount(folders, account)) found.push(entry.path);
        else if (leadsToAccount(folders, account)) pending.push(entry.path);
      }
    }
    return found;
  }

  /** Every file under `folder`, at any depth; none when there is no such folder. */
  private async filesUnder(
    ledgerId: string,
    identity: Identity,
    folder: string,
  ): Promise<LedgerFileEntry[]> {
    const files: LedgerFileEntry[] = [];
    const pending = [folder];
    while (pending.length > 0) {
      for (const entry of await this.listed(
        ledgerId,
        identity,
        pending.pop()!,
      )) {
        if (entry.type === "dir") pending.push(entry.path);
        else files.push(entry);
      }
    }
    return files;
  }

  /** The entries in `folder`, `""` for the repository's root; none when there is no such folder. */
  private listed(
    ledgerId: string,
    identity: Identity,
    folder: string,
  ): Promise<LedgerFileEntry[]> {
    // Git keeps no empty folder, so a missing one lists as NOT_FOUND (w23-routine/014).
    return this.ledgerRepo
      .listDirContent({ ledgerId, identity, dirPath: folder || undefined })
      .catch((error: unknown) => {
        if (error instanceof NotFoundError) return [];
        throw error;
      });
  }
}

/** Each mapping as a result reports it, without the rows it names. */
export function reportMappingMoves(
  moves: readonly BankMappingMove[],
  updated: boolean,
): MovedBankMapping[] {
  return moves.map(({ plaidAccount, from, to }) => ({
    plaidAccount,
    from,
    to,
    updated,
  }));
}

/**
 * Refuse a rename whose new name an option that names the account cannot
 * hold (w31-routine/214): Beancount takes an option's leaf only when every part
 * starts with an uppercase letter or a digit, and keeps the option's default
 * for any other, so the reports would stop booking to the account. `change` is
 * the option's line, renamed.
 */
function assertOptionLeaf(
  path: string,
  change: AccountRenameChange,
  to: string,
): void {
  if (isValidLeaf(to.slice(to.indexOf(":") + 1))) return;
  throw new BadUserInputError(
    `${path} line ${change.line} names the account in ${change.before.trim()}, and Beancount takes an option's account only when every part after the root starts with an uppercase letter or a digit, so the option cannot name ${to}. Rename to such a name, or remove the option first.`,
    "to",
  );
}

/**
 * The refusals that need no read: names, the root, and a rename onto itself.
 * `to` must be a name a write may open: one stock Beancount loads, a
 * non-Latin leaf included (w31-routine/013), with no component that starts with
 * another script's digit (w31-routine/212). `from` need only be one account token as a
 * ledger may hold it written: its root or first component may start with a
 * caseless or titlecase letter (`Expenses:日本`, which the hosted engine loads
 * and stock refuses), a component with any decimal digit
 * (`Assets:Bank:۱۲۳۴`), and a later one with any non-ASCII character
 * (`Assets:Bank:épargne`). Renaming one is how a ledger gets rid of it.
 */
function assertRenamable(from: string, to: string): void {
  for (const [name, value, loads, rule] of [
    ["from", from, writtenAsAccount, LEDGER_ACCOUNT_NAME_RULE],
    ["to", to, loadsAsAccount, ACCOUNT_NAME_RULE],
  ] as const) {
    if (!loads(value)) {
      throw new BadUserInputError(
        `${name} ${JSON.stringify(value)} is not an account name Beancount loads. ${rule}`,
        name,
      );
    }
  }
  if (from === to) {
    throw new BadUserInputError("from and to are the same account");
  }
  const fromRoot = rootOf(from);
  const toRoot = rootOf(to);
  if (fromRoot !== toRoot) {
    throw new BadUserInputError(
      `${from} is under ${fromRoot} and ${to} under ${toRoot}: moving an account to another root changes how every report reads it, so it is not a rename. Keep the ${fromRoot} root.`,
    );
  }
}
