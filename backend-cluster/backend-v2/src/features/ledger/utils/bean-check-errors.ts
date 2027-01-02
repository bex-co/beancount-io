import { DomainError } from "@/shared/errors";
import { renameAccountInMessage } from "./account-rename";
/**
 * bean-check's errors, reduced to what a caller can act on.
 *
 * Extracted from the MCP write tools' validation helper (w2/m28) once the
 * ledger service needed the same three operations: shape a ledger-service
 * error, say which errors a write introduced, and count them. Three copies of
 * "which errors are new" would each be free to drift on the equality key, and
 * the one that drifts is the one nobody reads.
 */

/** One bean-check error: the message plus the `file:line` it points at. */
export interface BeanCheckError {
  readonly message: string;
  /** `file:line` of the offending directive, when the loader reports one. */
  readonly source?: string;
  /**
   * The engine's stable error code, when it reported one (w2/013).
   *
   * Classification reads this. The message is prose the engine is free to
   * reword, and a caller that branched on its wording — as this one did, with
   * `/does not balance|residual/i` — would silently downgrade an unbalanced
   * transaction to a generic validation failure the day it changed.
   */
  readonly code?: string;
  /**
   * What to do about it, where the ledger service can tell: a balance asserted
   * on its closing day, or without the sign of a debt (w31-routine/802).
   */
  readonly hint?: string;
}

/** A transaction whose postings do not sum to zero, per the ledger engine. */
export const UNBALANCED_ERROR_CODE = "E3001";

/**
 * The ledger service's own errors, for the entries a write brings, that an
 * imbalance beside them mostly comes from: the gain that a posting lacks with
 * the lot it does not name (w31-routine/797), and what a price in a posting's own
 * currency adds to its weight (w31-routine/810).
 */
export const IMBALANCE_CAUSES: ReadonlySet<string> = new Set([
  "UNNAMED_LOT",
  "SELF_PRICED",
]);

/**
 * A located syntax error, per the ledger engine (`parseMultiFile` reports
 * these with file and line; w21/187). An unlocatable file keeps the `LOAD`
 * code with a "parse errors in ..." summary instead.
 */
export const PARSE_ERROR_CODE = "P0012";

/** The engine's one-per-file syntax-error summary, with no file or line. */
export const LOAD_ERROR_CODE = "LOAD";
const LOAD_PARSE_SUMMARY_PATTERN = /^parse errors in /;

/**
 * Whether any of the errors is the text failing to parse. The engine's code,
 * not its prose (w2/013): a located syntax error is `P0012`, an unlocatable
 * file keeps the `LOAD` summary; with no code, fall back to the wording.
 */
export function hasParseError(errors: readonly BeanCheckError[]): boolean {
  return errors.some((error) =>
    error.code !== undefined
      ? error.code === PARSE_ERROR_CODE ||
        (error.code === LOAD_ERROR_CODE &&
          LOAD_PARSE_SUMMARY_PATTERN.test(error.message))
      : /parse error/i.test(error.message),
  );
}

/**
 * A write's verdict as REST and GraphQL publish it: its fields flat beside the
 * write's own, where MCP nests them under `validation`. `checked` and
 * `checkError` appear only when bean-check could not run.
 */
export function flattenValidation(validation: WriteValidation) {
  return {
    errorsBefore: validation.errorsBefore,
    errorsAfter: validation.errorsAfter,
    newErrors: validation.newErrors,
    valid: validation.valid,
    ...(validation.checked === false && {
      checked: false as const,
      checkError: validation.checkError,
    }),
  };
}

/** Why a check could not run: a domain message is written for callers; anything else is internal. */
export function checkFailureMessage(error: unknown): string {
  return error instanceof DomainError
    ? error.message
    : "the ledger check failed";
}

/** bean-check's verdict around a write. */
export interface WriteValidation {
  readonly errorsBefore: number;
  readonly errorsAfter: number;
  readonly newErrors: BeanCheckError[];
  /**
   * The explicit verdict a preview or commit carries (w23-routine/219): `true` only
   * when bean-check ran and the write adds no error. A preview never refuses
   * for new errors — it returns them — so a caller that gates on `isError`
   * must read this instead.
   */
  readonly valid: boolean;
  /**
   * `false` when bean-check could not run before or after the write, so the
   * counts above say nothing; `checkError` says why (w23-routine/031).
   */
  readonly checked?: false;
  readonly checkError?: string;
}

/**
 * Reduce ledger-service errors to the actionable shape: what bean-check fails
 * on. The engine's warnings (a one-posting entry, closing an account with a
 * balance) are not errors and do not count as one (w21/188).
 */
export function toBeanCheckErrors(
  errors: readonly {
    message: string;
    source?: { filename: string; lineno: number } | null;
    code?: string | null;
    hint?: string | null;
    severity?: string | null;
  }[],
): BeanCheckError[] {
  return (errors ?? [])
    .filter((error) => error.severity !== "warning")
    .map((error) => ({
      message: error.message,
      ...(error.source
        ? { source: `${error.source.filename}:${error.source.lineno}` }
        : {}),
      ...(error.code ? { code: error.code } : {}),
      ...(error.hint ? { hint: error.hint } : {}),
    }));
}

/**
 * `onecommodity`'s error, once per account: it sits on the account's last
 * entry, so a later entry in another file moves it there. It is matched on
 * the account and its currencies, in whichever file it sits (w31-routine/127).
 */
const MIXED_ACCOUNT =
  /^(More than one (?:cost )?currency in account '[^']*': )(.*)$/s;

/**
 * Errors a plugin issues once per thing and places by a rule that reads
 * entries across files, as stock Beancount places them, so a write in one
 * file can move one into another without adding one. Each matches in
 * whichever file it sits, on its message:
 *
 * - `onecommodity`'s, on its account and its sorted currencies (w31-routine/127).
 * - `coherent_cost`'s "Currency 'VTI' is used both with and without cost",
 *   once per currency, on the first transaction by date that holds it
 *   without a cost. An earlier one in another file, or deleting the first,
 *   moved it there (w31-routine/128).
 * - `unique_prices`' "Disagreeing price entries", once per pair and day, on
 *   the price that comes first when the day's prices are sorted by line,
 *   whatever their file, so lines written above one price moved it to the
 *   other's file (w31-routine/128). The message names no pair or day; a second
 *   disagreeing pair or day still counts by the per-message count.
 * - `noduplicates`' "Duplicate entry: …" for any entry but a transaction or
 *   a price, on the later copy by date and line, whatever their file
 *   (w31-routine/128, w31-routine/373).
 * - "Duplicate balance assertion with different amounts", on each later
 *   balance of the day by line, whatever its file (w31-routine/193, w31-routine/208). The
 *   message names no account or day.
 * - A second commodity directive for a currency ("Duplicate commodity
 *   directives for 'X'"), a second open ("Account X is already open (opened
 *   on …)") or close ("Account X already closed") of an account, and
 *   `noduplicates`' "Duplicate transaction: …", on the later copy by date and
 *   line, whatever its file, and "Unused Pad entry", which names no account,
 *   on the earlier of one day's two pads of an account. Lines written above
 *   the earlier copy moved each to the other copy's file, and a valid write
 *   was refused (w31-routine/374).
 * - A second open after a close of the account ("Account X is opened again
 *   after its close on …"), the ledger service's words for the same error as
 *   a second open of an open account (w31-routine/454).
 * - A file included again, which the ledger service puts on the later include,
 *   and a plugin that cannot run, on the first file to declare it: another
 *   order of the includes, or the first of two `plugin` lines taken out, moves
 *   each to another file (w23-routine/539).
 */
const PLACED_ACROSS_FILES = [
  MIXED_ACCOUNT,
  /^Currency '[^']*' is used both with and without cost$/,
  /^Disagreeing price entries$/,
  /^Duplicate entry: /,
  /^Duplicate balance assertion with different amounts$/,
  /^Duplicate commodity directives for '[^']*'$/,
  /^Account \S+ is already open \(opened on \d{4}-\d{2}-\d{2}\)$/,
  /^Account \S+ is opened again after its close on \d{4}-\d{2}-\d{2}$/,
  /^Account \S+ already closed$/,
  /^Duplicate transaction: /,
  /^Unused Pad entry$/,
  /^Duplicate filename parsed: ".*"$/s,
  /^Plugin not found: "/,
  /^Plugin ".*" is not one Beancount\.io can run, /s,
];

/** Whether an error with this matching message matches in any file. */
const placedAcrossFiles = (message: string) =>
  PLACED_ACROSS_FILES.some((pattern) => pattern.test(message));

/**
 * The engine ends an interpolation or lot-match error with the entry's date
 * and narration, `(2026-08-30, "Groceries")`, so editing either one rewrote
 * an existing error's message.
 *
 * A failed balance assertion quotes the figure the account reached and the
 * residual ("expected 40.00 USD, got 49.75 USD (9.75 too much)",
 * w31-routine/422), as does the explicit-tolerance wording. Any write above
 * the assertion changes them, so while an assertion was off a valid append
 * was refused for the error the ledger already had (w31-routine/113). The
 * assertion is the same one: matching keeps its account and expected amount
 * and ignores everything from "got" on, as the ledger service's
 * `newLedgerErrors` does (w21/618, w21/681).
 * `check_drained`'s zero balance on a close is in Beancount's words
 * ("expected 0 USD != accumulated 49.75 USD (49.75 too much)"), so its
 * accumulated figure is ignored the same way (w31-routine/156).
 *
 * A lot-booking error quotes the account's lots the same way: "Not enough
 * units in A: requested 10, available 5" and "Ambiguous lot match for HOOL: 2
 * lots match in A". A buy before the reduction changes that figure, so every
 * partial import of a sale's missing buys was refused (w31-routine/115). Matching
 * keeps the account and the requested amount and ignores what is available
 * and how many lots match, as the ledger service does.
 * The pad plugin's "Attempt to pad an entry with cost for balance: (5 QAV {10
 * USD, 2026-02-01})" quotes the padded account's whole inventory, which any
 * entry above the balance changes (w31-routine/194): matching ignores the inventory.
 * Stock's words for a posting at cost that reduces a position held without a
 * cost quote the account's balance or the lots it matched (`No position
 * matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD,
 * 2026-11-02})`, `Not enough lots to reduce "…": …`, `Ambiguous matches for
 * "…": …`, w31-routine/203): matching keeps the posting and ignores those. The ledger
 * service gained these three and the duplicate-balance rule first, and a
 * ledger that already had one of them refused a valid write here until this
 * copy caught up (w31-routine/208).
 *
 * `check_commodity` reports each undeclared currency once, naming the first
 * account that uses it: "Missing Commodity directive for 'USD' in
 * 'Assets:Bank'". Opening an account that sorts first, or renaming the first
 * one, names another account, so the error the ledger already had read as
 * new (w31-routine/127). The currency is the error's identity: matching drops the
 * account. `onecommodity`'s "More than one currency in account 'A': USD,EUR"
 * lists the currencies in the order they were first used, so an earlier
 * entry in the other one reversed the list. Matching sorts them.
 *
 * An error about a sale's cost quotes the sale's own figure beside one that
 * earlier purchases set, so a right purchase dated before the sale read as a
 * new error (w23-routine/546). `check_average_cost` ends "(20 vs. 11)", an
 * `AVERAGE` pool or a `{*}` merge "costs 11 USD per unit, not the 20 USD the
 * cost spec states", and `sellgains` "(75 USD) vs. (46 USD); difference: …".
 * A cost or price that a sale of `{}` leaves to be worked out follows the lot
 * it takes, and the option plugins count the contracts still open and work
 * out what an assigned leg should cost. Matching keeps what the entry states
 * and ignores the rest.
 *
 * A managed price include with no prices ends with why ("fetch failed (http):
 * HTTP 503"), which is another reason once the feed is asked again. The
 * include is the error's identity: matching ignores the reason
 * (w31-routine/670).
 */
function withoutEntryTag(message: string): string {
  return message
    .replace(/ \(\d{4}-\d{2}-\d{2}, ".*"\)$/s, "")
    .replace(
      /^(Balance (?:failed|exceeds explicit tolerance) for [^:]+:.*?expected [^,]*), got .*$/s,
      "$1",
    )
    .replace(
      /^(Balance failed for '[^']*': expected \S+ \S+) != accumulated .*$/s,
      "$1",
    )
    .replace(
      /^((?:Not enough units in|Insufficient units of) .*?: requested [^,]*), available [^;]*/s,
      "$1",
    )
    .replace(/^(Attempt to pad an entry with cost for balance: ).*$/s, "$1")
    .replace(/^(No position matches ".*") against balance \(.*\)$/s, "$1")
    .replace(
      /^((?:Not enough lots to reduce|Ambiguous matches for) ".*"): .*$/s,
      "$1",
    )
    .replace(/^(Ambiguous lot match for [^:]+: )\d+ (lots match in )/, "$1$2")
    .replace(/^(Ambiguous match: )\d+ (lots match for )/, "$1$2")
    .replace(
      /^(Cost basis on reducing posting is too far from the average cost \(\S+) vs\. .*$/s,
      "$1",
    )
    .replace(
      /^(\S+: (?:AVERAGE pool|\{\*\} merge) of .*? costs? )[^,]*(, not the )/s,
      "$1$2",
    )
    .replace(/^(Invalid price vs\. proceeds\/gains: \([^)]*\)) vs\. .*$/s, "$1")
    .replace(
      /^(interpolation failed: (?:inferred cost for \S+ posting is negative|the price of the \S+ posting would have to be)) .*$/s,
      "$1",
    )
    .replace(
      /^(\S+ expired \S+ but )\S+ (contract\(s\) remain open in )/,
      "$1$2",
    )
    .replace(/^(\S+ assignment: .*?[,;] (?:expected|not its cost)) .*$/s, "$1")
    .replace(/^(Missing Commodity directive for '[^']*') in '.*'$/s, "$1")
    .replace(
      /^(include "[^"]*": )(?:managed price source is unavailable|no such price pair); .*$/s,
      "$1",
    )
    .replace(
      MIXED_ACCOUNT,
      (_, head: string, currencies: string) =>
        `${head}${currencies.split(",").sort().join(",")}`,
    );
}

/** What ends the error of a transaction that could not be booked. */
const ENTRY_TAG = / \(\d{4}-\d{2}-\d{2}, ".*"\)$/s;

/** The kind of such an error: its words, without what the entry states. */
const kindOf = (message: string) =>
  message
    .replace(ENTRY_TAG, "")
    .split(/\s+/)
    .filter((word) => /^[a-z]+$/.test(word))
    .join(" ");

/** An error's message, and the file it is in once the write is made. */
interface PlacedError {
  readonly message: string;
  readonly file: string;
}

/**
 * Both lists without the errors of each transaction that could not be booked
 * before the write and cannot be after it, for a reason of another kind.
 *
 * The engine gives one reason, which follows the lots before the entry. A sale
 * entered before its purchases reads "interpolation failed: …", then "Not
 * enough units in …", then "Ambiguous lot match for …" as they are added, and
 * at each change of kind a right purchase was refused (w23-routine/547).
 *
 * Such an error ends with the entry's date and narration, which tell the entry
 * together with its file; an error without them takes no part. Each entry's
 * errors pair one for one: first those that read alike, then those of one
 * kind. Both are left to the match by message, so another account or requested
 * amount still counts as new. The rest pair whatever their kind, and are known.
 *
 * It cannot tell two entries of one file with the same date and narration
 * apart. If a write lets the engine book the one and stops it booking the
 * other, for a reason of another kind, the second reads as known.
 */
function withoutKnownRefusals<T extends PlacedError>(
  before: readonly T[],
  after: readonly T[],
): { before: T[]; after: T[] } {
  const paired = new Set<T>();
  let known = new Set<T>();
  for (const partOf of [withoutEntryTag, kindOf, () => ""]) {
    const keyOf = (error: T) => {
      const tag = ENTRY_TAG.exec(error.message)?.[0];
      if (tag === undefined || paired.has(error)) return undefined;
      return [tag, error.file, partOf(error.message)].join("\u0000");
    };
    known = new Set();
    const waiting = new Map<string, T[]>();
    for (const error of before) {
      const key = keyOf(error);
      if (key === undefined) continue;
      const alike = waiting.get(key);
      if (alike) alike.push(error);
      else waiting.set(key, [error]);
    }
    for (const error of after) {
      const match = waiting.get(keyOf(error) ?? "")?.pop();
      if (match) known.add(match).add(error);
    }
    for (const error of known) paired.add(error);
  }
  const isLeft = (error: T) => !known.has(error);
  return { before: before.filter(isLeft), after: after.filter(isLeft) };
}

/** Files a write moves, `oldPath` to `newPath`: their errors move with them. */
export type FileRenames = ReadonlyMap<string, string>;

const NO_RENAMES: FileRenames = new Map();

/**
 * An account a write renames, children included: the errors that named
 * `from` name `to` after the write (w31-routine/114).
 */
export interface AccountRenaming {
  readonly from: string;
  readonly to: string;
}

/**
 * Lines a write drops from files it otherwise keeps, by path: 1-based in the
 * file as it stands, ascending. A delete's `removeIncludes` drops include
 * lines this way (w31-routine/102).
 */
export type DroppedLines = ReadonlyMap<string, readonly number[]>;

/**
 * `errors` at their lines in the files as they stand. bean-check reads the
 * rewritten text, where every line below a dropped one sits one higher, so
 * `main.bean:89` named the blank line above the entry at 90 (w31-routine/102). The
 * ledger service maps a delete's cut entries back the same way (w5/1202).
 */
export function atCurrentLines(
  errors: readonly BeanCheckError[],
  dropped: DroppedLines,
): BeanCheckError[] {
  return errors.map((error) => {
    const located = error.source?.match(/^(.+):(\d+)$/);
    const lines = located && dropped.get(located[1]);
    if (!located || !lines) return error;
    let line = Number(located[2]);
    for (const droppedLine of lines) if (droppedLine <= line) line += 1;
    return { ...error, source: `${located[1]}:${line}` };
  });
}

/**
 * Lines one step of a write put into a file: `lines` of them, starting at the
 * 0-based line `at` of the text as that step found it, in place of the
 * `replaced` lines there. An insertion replaces none.
 */
export interface LineEdit {
  readonly at: number;
  readonly lines: number;
  readonly replaced?: number;
  /**
   * What the written lines hold when they bring a directive the file does
   * not have, in the words a refusal names it by ({@link citation}): "in the
   * entry being added to main.bean". An include line has none.
   */
  readonly adds?: string;
}

/** Each file's edits, by path, in the order the write made them. */
export type LineEdits = ReadonlyMap<string, readonly LineEdit[]>;

/**
 * `errors` at their lines in the files as they stand, before a write edits
 * them: bean-check reads the written text, where every line below an edit
 * moves by the lines it added or removed, so an append's refusal named
 * `main.bean:91` in an 87-line file (w31-routine/116), and a file edit that grew one
 * line into three named every error below it two lines low (w31-routine/118). An
 * error on a line the write wrote has no line in the file as it stands and
 * keeps its own, the one the preview's diff shows; a refusal names it by
 * what the write adds there ({@link citation}). The twin of
 * {@link atCurrentLines}, which takes the lines a write drops by their number
 * in the file as it stands.
 */
export function atLinesBeforeEdits(
  errors: readonly BeanCheckError[],
  edited: LineEdits,
): BeanCheckError[] {
  return errors.map((error) => {
    const located = error.source?.match(/^(.+):(\d+)$/);
    const edits = located && edited.get(located[1]);
    if (!located || !edits) return error;
    const index = lineBeforeEdits(Number(located[2]) - 1, edits);
    return index === null
      ? error
      : { ...error, source: `${located[1]}:${index + 1}` };
  });
}

/**
 * The 0-based line `index` of a written file at its index in the file as it
 * stands, or null on a line one of `edits` wrote.
 */
export function lineBeforeEdits(
  index: number,
  edits: readonly LineEdit[],
): number | null {
  const at = beforeEdits(index, edits);
  return typeof at === "number" ? at : null;
}

/** {@link lineBeforeEdits}, with the edit that wrote the line, if one did. */
function beforeEdits(
  index: number,
  edits: readonly LineEdit[],
): number | LineEdit {
  // Undo the edits last to first, each in the text it produced.
  let at = index;
  for (const edit of [...edits].reverse()) {
    const { at: start, lines, replaced = 0 } = edit;
    if (at < start) continue;
    if (at < start + lines) return edit;
    at += replaced - lines;
  }
  return at;
}

/**
 * Where a refusal names `error`: its `file:line` in the file as it stands,
 * as a preview does ({@link atLinesBeforeEdits}). An error in a directive the
 * write would add is named by that directive (`adds`) instead. A refusal
 * writes nothing, so the file has no such line, and its written line sent the
 * reader to an unrelated entry, past the file's last line, or into a file
 * that does not exist (w23-routine/432). An error on a line an edit without
 * `adds` wrote keeps its written line. The ledger service's `citation` for
 * the structured writes (w23-routine/431), restated because packages share no
 * code.
 */
export function citation(
  { source }: BeanCheckError,
  edited: LineEdits,
): string | undefined {
  const located = source?.match(/^(.+):(\d+)$/);
  if (!located) return source;
  const at = beforeEdits(Number(located[2]) - 1, edited.get(located[1]) ?? []);
  return typeof at === "number"
    ? `${located[1]}:${at + 1}`
    : (at.adds ?? source);
}

/**
 * Errors in `after` that `before` did not have, matched by message and file
 * but not line: a write that inserts or removes lines moves every error below
 * it without introducing one, and keying on `file:line` refused a valid append
 * over the moved error (w23-routine/034). Each `before` error excuses one `after`
 * error, so a second copy of a known message still counts as new. A plugin
 * error placed by a rule that reads across files matches in any file
 * (w31-routine/127, w31-routine/128). An error with no file excuses, and is excused by, one
 * with the same message in any file, once the errors placed alike are
 * matched: an engine error the ledger cannot place among same-day twins gains
 * or loses its place when a write adds or removes a twin, without being new
 * (w31-routine/315). The error of a transaction that was refused before the write
 * too is known, though its reason is now of another kind
 * ({@link withoutKnownRefusals}).
 *
 * This is the ledger service's `newLedgerErrors` rule (w21/m1), restated
 * because packages share no code (`backend-cluster/ledger/src/features/ledger/
 * utils/new-ledger-errors.ts`). The ledger service checks the structured
 * writes it previews with its copy. This one checks appended ledger text, file
 * writes, renames and reverts, and the verdict reported after a commit. A rule
 * added to one copy belongs in the other in the same change, with its rows in
 * both packages' `__tests__/matching-messages.ts`, which are kept identical
 * (w31-routine/208). The dashboard's `matchingMessage` (`dashboard/src/common/
 * hooks/use-write-outcome.ts`) and the mobile app's (`mobile/src/common/
 * new-ledger-error.ts`) restate it too, for the errors a save left behind.
 */
export function diffBeanCheckErrors(
  before: readonly BeanCheckError[],
  after: readonly BeanCheckError[],
  renames: FileRenames = NO_RENAMES,
  account?: AccountRenaming,
): BeanCheckError[] {
  const fileOf = (error: BeanCheckError) =>
    error.source?.replace(/:\d+$/, "") ?? "";
  // A renamed account's errors name its new name after the write: keyed on
  // the old one, every one of them read as new (w31-routine/114). Both sides read the
  // new name, so a quoted narration that keeps the old one still matches; on
  // the `after` side, names already at or under `to` are not renamed twice when
  // `to` sits under `from` (w31-routine/620).
  const renamed = (message: string, isAfter: boolean) =>
    account
      ? renameAccountInMessage(message, account.from, account.to, isAfter)
      : message;
  const fileKey = (message: string, file: string) =>
    placedAcrossFiles(message) ? "" : file;
  const compared = withoutKnownRefusals(
    // A moved file's errors did not appear with the move: keyed on the old
    // path every one of them read as new (w1/236).
    before.map((error) => ({
      error,
      message: renamed(error.message, false),
      file: renames.get(fileOf(error)) ?? fileOf(error),
    })),
    after.map((error) => ({
      error,
      message: renamed(error.message, true),
      file: fileOf(error),
    })),
  );
  // Each message's `before` errors, counted per file ("" for none).
  const left = new Map<string, Map<string, number>>();
  for (const error of compared.before) {
    const message = withoutEntryTag(error.message);
    const files = left.get(message) ?? new Map<string, number>();
    const file = fileKey(message, error.file);
    files.set(file, (files.get(file) ?? 0) + 1);
    left.set(message, files);
  }
  const take = (files: Map<string, number> | undefined, file: string) => {
    const count = files?.get(file) ?? 0;
    if (count > 0) files!.set(file, count - 1);
    return count > 0;
  };
  const unmatched = compared.after.filter(({ message: full, file }) => {
    const message = withoutEntryTag(full);
    return !take(left.get(message), fileKey(message, file));
  });
  const added = unmatched.filter(({ message, file }) => {
    const files = left.get(withoutEntryTag(message));
    if (file === "") {
      return ![...(files?.keys() ?? [])].some((at) => take(files, at));
    }
    return !take(files, "");
  });
  return added.map(({ error }) => error);
}

export function toWriteValidation(
  before: readonly BeanCheckError[],
  after: readonly BeanCheckError[],
  renames: FileRenames = NO_RENAMES,
  account?: AccountRenaming,
): WriteValidation {
  return {
    errorsBefore: before.length,
    errorsAfter: after.length,
    ...withValidity(diffBeanCheckErrors(before, after, renames, account)),
  };
}

/** `newErrors` with the `valid` verdict they imply (w23-routine/219). */
function withValidity(newErrors: BeanCheckError[]): {
  newErrors: BeanCheckError[];
  valid: boolean;
} {
  return { newErrors, valid: newErrors.length === 0 };
}

/**
 * A structured write's projection check, as the ledger reports it: the error
 * counts before and after plus the errors the write adds. Always computed —
 * `allowInvalid` suppresses only the refusal (w23-routine/161). A preview's ground
 * truth: nothing was committed, so no post-write read can see what the write
 * would break.
 */
export interface ReportedProjection {
  readonly errorsBefore: number;
  readonly errorsAfter: number;
  readonly newErrors: BeanCheckError[];
  /** `true` when the write adds no bean-check error (w23-routine/219). */
  readonly valid: boolean;
}

/**
 * Shape the ledger's `errors_before`/`errors_after`/`new_errors` triple. A
 * ledger service older than the report answers without the fields; the
 * report then reads clean rather than failing the write.
 */
export function toReportedProjection(data: {
  errors_before?: number | null;
  errors_after?: number | null;
  new_errors?:
    | readonly {
        message: string;
        source?: { filename: string; lineno: number } | null;
        code?: string | null;
        hint?: string | null;
        severity?: string | null;
      }[]
    | null;
}): ReportedProjection {
  return {
    errorsBefore: data.errors_before ?? 0,
    errorsAfter: data.errors_after ?? 0,
    ...withValidity(toBeanCheckErrors(data.new_errors ?? [])),
  };
}
