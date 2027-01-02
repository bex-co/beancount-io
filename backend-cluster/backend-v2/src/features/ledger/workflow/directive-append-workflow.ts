import {
  type BcioOptionsPublic,
  rethrowFavaError,
  unwrapFavaResponse,
} from "@/foundation/fava";
import { logger } from "@/shared/logger";
import { parseLedgerId } from "@/shared/str";
import type { DirectiveLimitPreview } from "@/features/ledger/operations/directive-limit-preview";
import { BadUserInputError, echoValue } from "@/shared/errors";
import {
  routeEntry,
  type EntryRoute,
} from "@/features/ledger/utils/entry-file-resolver";
import { parseDirectiveDate } from "@/features/ledger/utils/directive-date";
import { assertAmountsFitEngineDecimal } from "@/features/ledger/utils/engine-decimal";
import {
  insertDirectives,
  parseDirectiveText,
  quoteOpeningLine,
} from "@/features/ledger/utils/directive-text";
import { assertSafeRepoPath } from "@/features/ledger/utils/safe-repo-path";
import {
  addIncludeLines,
  assertLiteralIncludePath,
} from "@/features/ledger/utils/include-target";
import { LEDGER_ENTRY_POINT } from "@/features/ledger/utils/ledger-entry-point";
import { assertWritableText } from "@/shared/file-content";
import { unifiedDiff } from "@/shared/unified-diff";
import {
  atLinesBeforeEdits,
  diffBeanCheckErrors,
  lineBeforeEdits,
  toBeanCheckErrors,
  type LineEdit,
} from "@/features/ledger/utils/bean-check-errors";
import {
  checkBudgetAccountsExist,
  extractDirectiveBudgetAccounts,
  withBudgetIssues,
  type BudgetClose,
  type BudgetOpen,
} from "@/features/ledger/utils/budget-account-check";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import {
  type EntryWriteRun,
  sendCommit,
} from "@/features/ledger/utils/entry-write-idempotency";
import {
  findCommitOf,
  gitBlobSha,
  ledgerHeadCommit,
  type UnansweredAppend,
} from "@/features/ledger/utils/unanswered-commit";
import type {
  ILedgerRepoService,
  ILedgerGeneratedFileWriter,
} from "@/features/ledger/service/ledger-repo-service";
import type { Identity } from "@/server/api/identity";
import {
  MAX_APPENDED_DIRECTIVES,
  unbalancedOrValidationError,
  type AppendDirectiveTextInput,
  type AppendDirectiveTextResult,
} from "@/features/ledger/utils/directive-text-contract";

/** At most this many characters of a line are quoted back in a refusal. */
const EXCERPT_LENGTH = 40;

/**
 * What an append is told when a quote the file already holds would take the
 * new text into a string. Each surface fixes that line with its own file
 * update; it named MCP's tool without saying whose it was (w31-routine/410).
 */
export const UNCLOSED_QUOTE_HINT =
  'Add the closing quote on that line, or write the quote as \\", with MCP `updateLedgerFiles`, GraphQL `updateLedgerFile`, or REST `PUT` on the file, then send this call again. allowInvalid does not help: the ledger still would not read what is added.';

/**
 * Refuse text that a `"` above it would take into a string (w31-routine/282). A quote
 * no later one in the file closes, as a half-typed `note` leaves, is an
 * invalid token to Beancount, which reads the lines below as usual. The first
 * quote of the text written below it closes it instead, so every line between
 * is the string's text: no entry there is booked, and no include loads. The
 * write was previewed as valid, or refused for the invalid tokens the new
 * entry's own words became, and `allowInvalid` committed it unread. No flag
 * makes the ledger read it, so a preview and `allowInvalid` are refused too,
 * naming the line to fix.
 *
 * `lines` are the 1-based lines of `written` that the write's directives or
 * include lines start on; `edits` map a line of `written` to the file as it
 * stands. A string the call's own text opens is left to the bean-check, which
 * names that text.
 */
function refuseTakenIntoString(
  path: string,
  written: string,
  lines: readonly number[],
  edits: readonly LineEdit[],
): void {
  for (const line of lines) {
    const quote = quoteOpeningLine(written, line);
    const index = quote && lineBeforeEdits(quote.index, edits);
    if (!quote || index === null) continue;
    const opening = [...quote.text.trimEnd()];
    const excerpt =
      opening.length > EXCERPT_LENGTH
        ? `${opening.slice(0, EXCERPT_LENGTH).join("").trimEnd()}…`
        : opening.join("");
    throw new BadUserInputError(
      `${path}:${index + 1} opens a string no later quote closes (\`${excerpt}\`): Beancount would read what is added below it as part of that string, so the ledger would never see it. Close or escape that quote first.`,
      undefined,
      UNCLOSED_QUOTE_HINT,
    );
  }
}

/**
 * Appending Beancount text, coordinated over the repository service (w2/012).
 *
 * This lived inside `LedgerEntryService`'s writer, driving the raw Fava client
 * to read files, bean-check a projection, and commit — a second write path
 * into the repository that the repo service's guards did not cover. The gap
 * that mattered: `assertSafeRepoPath` ran only on a caller-supplied `path`, so
 * a target produced by the ledger's own routing rules reached the commit
 * unasserted.
 *
 * It moved here rather than into the service because it is multi-step
 * coordination — parse, route, read, project, check, commit — which is what
 * `workflow/` is for. The steps that touch the repository now go through
 * `ILedgerRepoService` plus its internal generated-file writer, so every path
 * is asserted per operation. Generated merges can grow past the explicit-file
 * upload cap without changing authorization, path or repository guards.
 *
 * The reason this was deferred out of m28 — that `LEDGER_FILES_WRITE` would
 * narrow the credential ceiling alongside `LEDGER_ENTRIES_WRITE` — turned out
 * not to hold: the two actions declare the same relationship
 * (`ledger` → `write_contents`), the same credential requirement, and the same
 * audit class, so the ceiling is identical and only the audit trail gains a
 * row. That row is honest — this operation does write files.
 */
export interface IDirectiveAppendWorkflow {
  appendDirectiveText(params: {
    identity: Identity;
    ledgerId: string;
    input: AppendDirectiveTextInput;
    /** The append's `requestId` at work: its attempts nobody answered. */
    run?: EntryWriteRun<UnansweredAppend>;
  }): Promise<AppendDirectiveTextResult>;
}

/** Exactly the repository capabilities an append needs, and no others. */
type RepoDeps = Pick<
  ILedgerRepoService,
  | "getFilesContent"
  | "checkProjectedFiles"
  | "projectedSourceFiles"
  | "projectedEntryHashes"
> &
  ILedgerGeneratedFileWriter;

export class DirectiveAppendWorkflow implements IDirectiveAppendWorkflow {
  private readonly logger = logger.child({ module: "directive-append" });

  constructor(
    private readonly ledgerRepo: RepoDeps,
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly giteaClientFactory: Pick<
      IGiteaClientFactory,
      "getUserApiClient"
    >,
    /** Lets a preview refuse what the commit would (w5/904); absent, a preview does not look. */
    private readonly limitPreview?: DirectiveLimitPreview,
  ) {}

  /**
   * The order matters: parse, route, project, *check the projection*, then
   * commit. Checking after the commit would leave the caller holding a broken
   * ledger and a refusal, which is the failure mode `allowInvalid` exists to
   * make a deliberate choice rather than an accident.
   */
  async appendDirectiveText({
    identity,
    ledgerId,
    input,
    run,
  }: {
    identity: Identity;
    ledgerId: string;
    input: AppendDirectiveTextInput;
    run?: EntryWriteRun<UnansweredAppend>;
  }): Promise<AppendDirectiveTextResult> {
    const { text, path, dryRun = false, allowInvalid = false } = input;
    // The projected bean-check cannot see engine rounding: it runs the engine
    // over the new text and the engine rounds instead of failing. Refuse an
    // amount past its 28 digits here, before any read (w23-routine/081).
    assertAmountsFitEngineDecimal(text);
    const directives = parseDirectiveText(text);
    if (directives.length > MAX_APPENDED_DIRECTIVES) {
      throw new BadUserInputError(
        `text holds ${directives.length} directives; at most ${MAX_APPENDED_DIRECTIVES} may be appended per call. Split the text into several calls.`,
      );
    }
    // A date that is not on the calendar is refused before any routing: the
    // router would otherwise throw on it, and only for a ledger that routes
    // by date, so the same typo was a server error or not depending on the
    // ledger's options.
    const dates = directives.map((directive) =>
      directive.date === null ? null : parseDirectiveDate(directive.date),
    );
    // Still asserted here, ahead of any work, so a bad explicit path is a
    // refusal rather than a wasted read. Auto-routed targets are asserted too
    // now — by the repo service, on every operation it is handed.
    if (path !== undefined) {
      assertSafeRepoPath(path, "path");
      await this.assertLoaded(ledgerId, identity, path);
    }

    const bcioData = await this.fetchBcioOptions(ledgerId, identity);

    // Group by target file so one commit covers however many files the
    // ledger's own routing rules spread the text across: each file's
    // directives, by their index in the text.
    const byPath = new Map<string, number[]>();
    const newFileRefusals = new Map<string, BadUserInputError>();
    for (const [index, directive] of directives.entries()) {
      const route: EntryRoute =
        path !== undefined
          ? { path }
          : bcioData
            ? routeEntry(directive.kind, dates[index] ?? new Date(), bcioData)
            : { path: "main.bean" };
      const target = route.path;
      if (route.newFileRefusal) {
        newFileRefusals.set(target, route.newFileRefusal);
      }
      const group = byPath.get(target);
      if (group) group.push(index);
      else byPath.set(target, [index]);
    }

    // One batched read rather than one call per file. A target that does not
    // exist yet is simply absent from the result — which is how a `create`
    // tells itself apart from an `update` below.
    const existing = new Map(
      (
        await this.ledgerRepo.getFilesContent({
          ledgerId,
          identity,
          paths: [...byPath.keys()],
        })
      ).map((file) => [file.path, file]),
    );
    // Asked once the files are read, and before any check that an append
    // already in the ledger would fail: one that lands later than this changes
    // a file just read, and the commit below is refused.
    for (const earlier of run?.unanswered ?? []) {
      const landed = await this.landedAppend(ledgerId, identity, earlier);
      if (landed) return landed;
    }
    // A routed file with an unportable path is refused, naming its
    // option, before the preview or the commit would create it. Left to the
    // repository's create, the preview passed and the commit's refusal named
    // `operations[0].path`, which no caller sent (w31-routine/451).
    for (const [target, refusal] of newFileRefusals) {
      if (!existing.has(target)) throw refusal;
    }

    // Routing can reach a file nothing includes — a new year's file under
    // per-year includes — whose directives would commit unseen by any report
    // and pass a check that never loads them. The entry point gains the
    // include in the same commit, ahead of any directive threaded into it
    // (w23-routine/062). A named `path` is a loaded file already (w23-routine/035).
    const included =
      path === undefined
        ? await this.unloadedTargets(
            ledgerId,
            identity,
            [...byPath.keys()],
            existing,
          )
        : [];
    for (const target of included) {
      assertLiteralIncludePath(target, "path");
    }
    if (included.length > 0 && !existing.has(LEDGER_ENTRY_POINT)) {
      const [entryPoint] = await this.ledgerRepo.getFilesContent({
        ledgerId,
        identity,
        paths: [LEDGER_ENTRY_POINT],
      });
      if (entryPoint) existing.set(LEDGER_ENTRY_POINT, entryPoint);
    }
    const withIncludes = (target: string, content: string) => {
      const insertions: LineEdit[] = [];
      const written =
        target === LEDGER_ENTRY_POINT
          ? addIncludeLines(content, included, "path", (insertion) =>
              insertions.push(insertion),
            )
          : content;
      return { content: written, insertions };
    };

    // One record per touched file rather than five collections keyed on the
    // same path: the sha, the projected text, and where each directive landed
    // travel together, so nothing has to be re-looked-up to build the commit.
    const targets = [...byPath].map(([target, indexes]) => {
      const current = existing.get(target);
      // Inserting re-encodes the whole file (w23-routine/030).
      if (current) assertWritableText(current);
      const before = current?.content ?? "";
      const includes = withIncludes(target, before);
      const result = insertDirectives(
        includes.content,
        indexes.map((index) => directives[index]),
      );
      // Each directive's lines name it, so a refusal of an error in one cites
      // the directive, not a line the file does not have (w23-routine/432),
      // in addLedgerEntries' words, with the text's index when it holds
      // several (w23-routine/431).
      const insertions = [
        ...includes.insertions,
        ...result.insertions.map((edit, position) => ({
          ...edit,
          adds:
            directives.length === 1
              ? `in the entry being added to ${target}`
              : `in entry ${indexes[position]} being added to ${target}`,
        })),
      ];
      // Written below a quote nothing closes, an include or directive would be
      // that string's text (w31-routine/282): refused, previewed or not. Check
      // `startLine` so a leading `;` comment whose own `"` closes the string
      // above still triggers the refusal (w31-routine/498).
      refuseTakenIntoString(
        target,
        includes.content,
        includes.insertions.map((insertion) => insertion.at + 1),
        [],
      );
      refuseTakenIntoString(
        target,
        result.content,
        result.inserted.map((inserted) => inserted.startLine),
        insertions,
      );
      return {
        path: target,
        sha: current?.sha,
        before: current ? before : null,
        content: result.content,
        placed: result.inserted.map((inserted, position) => ({
          index: indexes[position],
          line: inserted.line,
        })),
        insertions,
        appended: result.appended,
      };
    });
    const entryPoint = existing.get(LEDGER_ENTRY_POINT);
    if (included.length > 0 && entryPoint && !byPath.has(LEDGER_ENTRY_POINT)) {
      assertWritableText(entryPoint);
      const includes = withIncludes(LEDGER_ENTRY_POINT, entryPoint.content);
      refuseTakenIntoString(
        LEDGER_ENTRY_POINT,
        includes.content,
        includes.insertions.map((insertion) => insertion.at + 1),
        [],
      );
      targets.push({
        path: LEDGER_ENTRY_POINT,
        sha: entryPoint.sha,
        before: entryPoint.content,
        content: includes.content,
        placed: [],
        insertions: includes.insertions,
        appended: false,
      });
    }

    // Only a preview asks here: a commit is checked where it lands, by the
    // ledger service, and a second look would only add a count to every write.
    if (dryRun && this.limitPreview) {
      const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
      await this.limitPreview.assertRoom({
        client: await this.favaClientFactory.getPublicApiClient(
          ledgerId,
          identity.userId,
        ),
        owner: ledgerOwner,
        repo: ledgerName,
        adding: directives.length,
      });
    }

    const { budgets, openedInCall, closedInCall } =
      extractDirectiveBudgetAccounts(directives);
    const [baseline, projected, budgetIssues] = await Promise.all([
      this.checkProjected(ledgerId, identity, []),
      this.checkProjected(
        ledgerId,
        identity,
        targets.map(({ path: p, content }) => ({ path: p, content })),
        targets.flatMap(({ path: p, placed }) =>
          placed.map(({ line }) => ({ path: p, line })),
        ),
      ),
      budgets.length === 0
        ? Promise.resolve([])
        : this.checkBudgetAccounts(
            ledgerId,
            identity,
            budgets,
            openedInCall,
            closedInCall,
          ),
    ]);
    const beanCheckNewErrors = diffBeanCheckErrors(baseline, projected);
    const edited = new Map(
      targets.map((target) => [target.path, target.insertions]),
    );
    const validation = withBudgetIssues(
      {
        errorsBefore: baseline.length,
        errorsAfter: projected.length,
        // A preview commits nothing, so it names an error at its line in the
        // file as it stands, above the lines the write would insert; a commit
        // reports the line the error has once written (w31-routine/116).
        newErrors: dryRun
          ? atLinesBeforeEdits(beanCheckNewErrors, edited)
          : beanCheckNewErrors,
        valid: beanCheckNewErrors.length === 0,
      },
      budgetIssues,
    );

    // Only a commit is refused: a preview exists to show what the write would
    // break, so it returns the diff and `newErrors` instead (w1/037). The
    // alternative taught agents to preview with `allowInvalid` and then commit
    // the same call — recording exactly what this refusal guards against.
    // The refusal names each error where the reader finds it, or by the
    // directive it would add (w23-routine/432).
    if (!allowInvalid && !dryRun) {
      if (beanCheckNewErrors.length > 0) {
        throw unbalancedOrValidationError(beanCheckNewErrors, edited);
      }
      if (budgetIssues[0]) {
        throw budgetIssues[0];
      }
    }

    const paths = [...byPath.keys()];
    const noun = directives.length === 1 ? "directive" : "directives";
    const includes =
      included.length === 0
        ? ""
        : `; ${LEDGER_ENTRY_POINT} ${dryRun ? "would include" : "now includes"} ${included.join(", ")}`;
    const summary = `${directives.length} ${noun} to ${paths.join(", ")}${includes}`;
    // Reassemble in input text order so `wrote[i]` and `entryHashes[i]`
    // align with the i-th directive in `text` even when auto-routing
    // interleaves directives across multiple files (w31-routine/600).
    const wrote: { path: string; line: number }[] = [];
    if (!dryRun) {
      for (const target of targets) {
        for (const { index, line } of target.placed) {
          wrote[index] = { path: target.path, line };
        }
      }
    }
    const result: AppendDirectiveTextResult = {
      success: true,
      message: dryRun ? `Would add ${summary}` : `Added ${summary}`,
      dryRun,
      count: directives.length,
      wrote,
      entryHashes: [],
      // A commit's diff is the ledger's history; a preview's diff is the only
      // place the caller can see what it approved — so it is only computed
      // when it will be read. A line-by-line diff of a whole ledger file is
      // not free.
      diff: dryRun
        ? targets.map((target) => ({
            path: target.path,
            diff: unifiedDiff(target.path, target.before, target.content),
          }))
        : [],
      errorsBefore: validation.errorsBefore,
      errorsAfter: validation.errorsAfter,
      newErrors: validation.newErrors,
      valid: validation.valid,
      appendedUnsorted: targets
        .filter((target) => target.appended)
        .map((target) => target.path),
    };
    if (dryRun) return result;

    const send = () =>
      this.ledgerRepo.changeGeneratedFiles({
        ledgerId,
        identity,
        operations: targets.map((target) => ({
          operation: target.sha ? ("update" as const) : ("create" as const),
          path: target.path,
          content: target.content,
          ...(target.sha && { sha: target.sha }),
        })),
        message: `Add ${summary}`,
      });
    const { commit } = run
      ? await sendCommit(
          run,
          {
            base: await this.headCommit(ledgerId, identity),
            files: targets.map(({ path: written, content }) => ({
              path: written,
              sha: gitBlobSha(content),
            })),
            result,
          },
          send,
        )
      : await send();
    this.logger.info("Appended directive text", {
      ledgerId,
      count: directives.length,
      paths,
    });
    return {
      ...result,
      entryHashes: await this.writtenEntryHashes(
        ledgerId,
        identity,
        targets,
        wrote,
      ),
      ...(commit && { commit }),
    };
  }

  private async headCommit(
    ledgerId: string,
    identity: Identity,
  ): Promise<string | undefined> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    return ledgerHeadCommit(
      await this.favaClientFactory.getPublicApiClient(
        ledgerId,
        identity.userId,
      ),
      ledgerOwner,
      ledgerName,
    );
  }

  /** What an append nobody answered would have, if it is in the ledger. */
  private async landedAppend(
    ledgerId: string,
    identity: Identity,
    { base, files, result }: UnansweredAppend,
  ): Promise<AppendDirectiveTextResult | undefined> {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const landed = await findCommitOf(
      await this.giteaClientFactory.getUserApiClient(identity.userId),
      ledgerOwner,
      ledgerName,
      base,
      files,
    );
    return (
      landed && {
        ...result,
        entryHashes: await this.writtenEntryHashes(
          ledgerId,
          identity,
          landed.files,
          [...result.wrote],
        ),
        commit: landed.commit,
      }
    );
  }

  /**
   * The routed targets the ledger would not load once written: the closure
   * of the repository plus the files this write creates (w23-routine/062). A ledger
   * service that cannot answer — one deployed before the route — leaves the
   * write as it was before, rather than refusing every routed append.
   */
  private async unloadedTargets(
    ledgerId: string,
    identity: Identity,
    paths: string[],
    existing: Map<string, { content: string }>,
  ): Promise<string[]> {
    let loaded: Set<string>;
    try {
      loaded = new Set(
        await this.ledgerRepo.projectedSourceFiles({
          ledgerId,
          identity,
          overlays: paths
            .filter((target) => !existing.has(target))
            .map((target) => ({ path: target, content: "" })),
        }),
      );
    } catch (error) {
      this.logger.warn("Could not list the projected include closure", {
        ledgerId,
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
    return paths.filter((target) => !loaded.has(target));
  }

  /**
   * The hashes the committed directives now carry, in text order, so the
   * caller can read, edit or delete what it wrote (w23-routine/060). Best-effort:
   * the commit has landed, so a failed lookup costs the hashes, not the
   * write — and a partial list would not say which hash is whose.
   */
  private async writtenEntryHashes(
    ledgerId: string,
    identity: Identity,
    targets: { path: string; content: string }[],
    wrote: { path: string; line: number }[],
  ): Promise<string[]> {
    try {
      const hashes = await this.ledgerRepo.projectedEntryHashes({
        ledgerId,
        identity,
        overlays: targets.map(({ path, content }) => ({ path, content })),
        locations: wrote,
      });
      return hashes.every((hash): hash is string => hash !== null)
        ? hashes
        : [];
    } catch (error) {
      this.logger.warn("Could not resolve the appended entries' hashes", {
        ledgerId,
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  }

  private async checkBudgetAccounts(
    ledgerId: string,
    identity: Identity,
    budgets: readonly {
      index: number;
      account: string;
      currency?: string;
      date?: string;
    }[],
    openedInCall: readonly BudgetOpen[],
    closedInCall: readonly BudgetClose[],
  ) {
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity.userId,
    );
    return checkBudgetAccountsExist({
      favaApiClient,
      ledgerOwner,
      ledgerName,
      budgets,
      openedInCall,
      closedInCall,
      field: "text",
      itemLabel: "directive",
    });
  }

  private async checkProjected(
    ledgerId: string,
    identity: Identity,
    overlays: { path: string; content: string }[],
    /** Where the appended directives start (w31-routine/797). */
    written?: { path: string; line: number }[],
  ) {
    return toBeanCheckErrors(
      await this.ledgerRepo.checkProjectedFiles({
        ledgerId,
        identity,
        overlays,
        ...(written && { written }),
      }),
    );
  }

  /**
   * The ledger's own entry-routing rules.
   *
   * Read straight from the ledger service, as `LedgerReceiptWorkflow` does for
   * the same options: it is a report read that shapes where a write lands, not
   * a write, and routing to `main.bean` when a ledger declares no rules is the
   * long-standing fallback.
   */
  /**
   * A target the caller names must be a file the ledger loads: written
   * anywhere else, the entry commits and no read ever shows it (w23-routine/035).
   * Auto-routed targets are the ledger's own routing rules and may create
   * the file they route to.
   */
  private async assertLoaded(
    ledgerId: string,
    identity: Identity,
    path: string,
  ): Promise<void> {
    const [ledgerOwner, ledgerName] = ledgerId.split("/");
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity.userId,
    );
    const sourceFiles = await unwrapFavaResponse(
      favaApiClient.reports.getLedgerSourceFiles(ledgerOwner, ledgerName),
      "get ledger source files",
    );
    if (sourceFiles.includes(path)) return;
    throw new BadUserInputError(
      `${echoValue(path)} is not included by the ledger (main.bean does not reach it); add an include for it, or omit path to auto-route`,
      "path",
      "Name a file the ledger loads (the `source-files` read lists them), or create the file and `include` it first.",
    );
  }

  private async fetchBcioOptions(
    ledgerId: string,
    identity: Identity,
  ): Promise<BcioOptionsPublic | undefined> {
    const [ledgerOwner, ledgerName] = ledgerId.split("/");
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity.userId,
    );
    const response = await favaApiClient.reports
      .getLedgerBcioOptions(ledgerOwner, ledgerName)
      .catch(rethrowFavaError("get the ledger's Beancount.io options"));
    return response.data.success ? response.data.data : undefined;
  }
}
