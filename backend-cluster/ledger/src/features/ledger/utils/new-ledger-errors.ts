import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import { withStockLines } from "@/foundation/rustledger/stock-lines";
import {
  NewLedgerErrorsError,
  UnbalancedTransactionError,
  type LedgerWriteAction,
} from "@/shared/errors";

/**
 * The engine's imbalance wording, shared with the structural balance check's
 * message (`transaction-balance.ts`). An edit whose ONLY new error speaks it
 * is refused as UNBALANCED like an add, not VALIDATION_FAILED (w23-routine/087).
 */
const IMBALANCE_PREFIX = "Transaction does not balance";
const RESIDUAL_SUFFIX = withStockLines(/residual (.+)$/);

/**
 * `onecommodity`'s error, once per account (`one-commodity.ts`): it sits on
 * the account's last entry, so a later entry in another file moves it there.
 * It is matched on the account and its currencies, in whichever file it sits
 * (w31-routine/127).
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
 *   without a cost (`coherent-cost.ts`). An earlier one in another file, or
 *   deleting the first, moved it there (w31-routine/128).
 * - `unique_prices`' "Disagreeing price entries", once per pair and day, on
 *   the price that comes first when the day's prices are sorted by line,
 *   whatever their file (`unique-prices.ts`), so lines written above one
 *   price moved it to the other's file (w31-routine/128). The message names no pair
 *   or day; a second disagreeing pair or day still counts by the per-message
 *   count.
 * - `noduplicates`' "Duplicate entry: …" for any entry but a transaction or
 *   a price, on the later copy by date and line, whatever their file
 *   (`noduplicates.ts`, w31-routine/128, w31-routine/373).
 * - "Duplicate balance assertion with different amounts", on each later
 *   balance of the day by line, whatever its file (`duplicate-balances.ts`,
 *   w31-routine/193). The message names no account or day.
 * - A second commodity directive for a currency ("Duplicate commodity
 *   directives for 'X'"), a second open ("Account X is already open (opened
 *   on …)") or close ("Account X already closed") of an account, and
 *   `noduplicates`' "Duplicate transaction: …", on the later copy by date and
 *   line, whatever its file (`stock-syntax-errors.ts`,
 *   `repeated-opens-closes.ts`, `noduplicates.ts`), and "Unused Pad entry",
 *   which names no account, on the earlier of one day's two pads of an
 *   account. Lines written above the earlier copy moved each to the other
 *   copy's file (w31-routine/374).
 * - A second open after a close of the account ("Account X is opened again
 *   after its close on …", `reopened-accounts.ts`), the same error as a
 *   second open of an open account in other words (w31-routine/454).
 * - A file included again ("Duplicate filename parsed: …"), on the later
 *   include, and a plugin that cannot run, on the first file to declare it
 *   (`error-places.ts`): another order of the includes, or the first of two
 *   `plugin` lines taken out, moves each to another file (w23-routine/539).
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
 * and narration, `(2026-08-30, "Groceries")`. Editing either one rewrote the
 * message, so the error the ledger already had read as a new one and the
 * entry could no longer be renamed or re-dated, which is when it most needs
 * editing (w21/367). Matching ignores that tag; the per-error count below
 * still makes a second broken entry count as introduced.
 *
 * A failed balance assertion quotes the figure the account actually reached
 * and the residual ("expected 40.00 USD, got 49.75 USD (9.75 too much)",
 * w31-routine/422), which any edit to an amount above it changes, so
 * correcting an entry while an assertion was off was refused as a new error
 * unless the edit fixed it exactly. The assertion is the same one: matching
 * keeps its account and expected amount and ignores everything from "got"
 * on (w21/618).
 * The explicit-tolerance wording ("Balance exceeds explicit tolerance for A:
 * expected 100 USD ~ 0.01, got 0 USD (100 too little)") also quotes the
 * reached figure and its residual, so it is trimmed the same way (w21/681).
 * `check_drained`'s zero balance on a close is in Beancount's words
 * ("Balance failed for 'A': expected 0 USD != accumulated 49.75 USD (49.75
 * too much)"), so its accumulated figure is trimmed too (w31-routine/156).
 *
 * A lot-booking error quotes the account's lots: "Not enough units in A:
 * requested 10, available 5" and "Ambiguous lot match for HOOL: 2 lots match
 * in A". A buy dated before the reduction changes that figure, so importing a
 * sale's missing buys one batch at a time was refused on every partial batch
 * (w31-routine/115). The reduction is the same one: matching keeps the account and
 * the requested amount and ignores what is available and how many lots match.
 * The pad plugin's "Attempt to pad an entry with cost for balance: (5 QAV {10
 * USD, 2026-02-01})" quotes the padded account's whole inventory, which any
 * entry above the balance changes (`pad-at-cost.ts`, w31-routine/194): matching
 * ignores the inventory. It comes once per lot, so a lot bought before the
 * balance still counts as one more. Stock's words for a posting at cost that
 * reduces a position held without a cost quote the account's balance or the
 * lots it matched (`No position matches "1 QAV {10 USD}" against balance
 * (-2 QAV, 6 QAV {30 USD, 2026-11-02})`, `Not enough lots to reduce "…": …`,
 * `Ambiguous matches for "…": …`, `uncosted-reductions.ts`, w31-routine/203):
 * matching keeps the posting and ignores those.
 *
 * `check_commodity` reports each undeclared currency once, naming the first
 * account that uses it (`check-commodity.ts`): "Missing Commodity directive
 * for 'USD' in 'Assets:Bank'". Opening an account that sorts first names
 * that account instead, so the error the ledger already had read as new and
 * the write was refused (w31-routine/127). The currency is the error's identity:
 * matching drops the account. `onecommodity`'s "More than one currency in
 * account 'A': USD,EUR" lists the currencies in the order they were first
 * used, so an earlier entry in the other one reversed the list. Matching
 * sorts them.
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

/**
 * Lines a write moves to another file: the 0-based lines `[start, end)` of
 * `file` as it stands, which land in `to`. An entry move writes one per
 * moved entry (w31-routine/126).
 */
export interface MovedLines {
  file: string;
  start: number;
  end: number;
  to: string;
}

/**
 * Errors in `after` that `before` did not have, matched by message and file
 * but not line: editing or deleting a block shifts every later line, so an
 * existing error below the edit moves without being new (w21/m1). Each
 * `before` error excuses one `after` error, in order, so a second copy of a
 * known message still counts as introduced. A plugin error placed by a rule
 * that reads across files matches in any file (w31-routine/127, w31-routine/128).
 *
 * An error inside lines the write `moved` is matched in the file they move
 * to: an entry that already had an error carries it to its new file, where
 * keyed on the old one it read as new and the move was refused (w31-routine/126).
 *
 * An error with no file excuses, and is excused by, one with the same message
 * in any file, once the errors placed alike are matched: an engine error the
 * ledger cannot place among same-day twins gains or loses its place when a
 * write adds or removes a twin, without being new (w31-routine/315).
 *
 * The error of a transaction that was refused before the write too is known,
 * though its reason is now of another kind ({@link withoutKnownRefusals}).
 *
 * backend-v2 restates this rule as `diffBeanCheckErrors`, because packages
 * share no code (`backend-cluster/backend-v2/src/features/ledger/utils/
 * bean-check-errors.ts`). It checks appended ledger text, file writes,
 * renames and reverts, and the verdict reported after a commit. A rule added
 * to one copy belongs in the other in the same change, with its rows in
 * both packages' `__tests__/matching-messages.ts`, which are kept identical:
 * the pad, lot and duplicate-balance rules landed here alone, and backend-v2
 * refused a valid write over an error the ledger already had (w31-routine/208).
 * The dashboard's `matchingMessage` (`dashboard/src/common/hooks/
 * use-write-outcome.ts`) and the mobile app's (`mobile/src/common/
 * new-ledger-error.ts`) restate it too, for the errors a save left behind.
 */
export function newLedgerErrors(
  before: readonly BeancountErrorPublic[],
  after: readonly BeancountErrorPublic[],
  moved: readonly MovedLines[] = [],
): BeancountErrorPublic[] {
  const fileKey = (message: string, file: string) =>
    placedAcrossFiles(message) ? "" : file;
  const fileBefore = ({ source }: BeancountErrorPublic) => {
    if (!source) return undefined;
    const index = source.lineno - 1;
    const block = moved.find(
      ({ file, start, end }) =>
        file === source.filename && start <= index && index < end,
    );
    return block?.to ?? source.filename;
  };
  const placed = (error: BeancountErrorPublic, file: string | undefined) => ({
    error,
    message: error.message,
    file: file ?? "",
  });
  const compared = withoutKnownRefusals(
    before.map((error) => placed(error, fileBefore(error))),
    // A warning is not an error `bean-check` would refuse (w21/188).
    after.filter(isError).map((error) => placed(error, error.source?.filename)),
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

/**
 * What a write's projection check found: the ledger's error count before and
 * after, plus the errors the write would introduce. Computed for every
 * structured write and returned on the response; `allowInvalid` suppresses
 * only the refusal, never the detection (w23-routine/161). Counts exclude warnings,
 * as the diff does.
 */
export type ProjectedLedgerErrors = {
  errorsBefore: number;
  errorsAfter: number;
  newErrors: BeancountErrorPublic[];
};

const isError = (error: BeancountErrorPublic): boolean =>
  error.severity !== "warning";

/** Errors bean-check fails on: the engine's warnings are not errors (w21/188). */
const countLedgerErrors = (errors: readonly BeancountErrorPublic[]): number =>
  errors.filter(isError).length;

/**
 * Diff a write's projection (`after`) against the ledger it would land on.
 * `before` is always read: the counts are reported on the response whether
 * the write is refused, committed, or previewed.
 */
export async function projectNewLedgerErrors(
  after: readonly BeancountErrorPublic[],
  before: () => Promise<readonly BeancountErrorPublic[]>,
  moved?: readonly MovedLines[],
): Promise<ProjectedLedgerErrors> {
  const beforeErrors = await before();
  return {
    errorsBefore: countLedgerErrors(beforeErrors),
    errorsAfter: countLedgerErrors(after),
    newErrors: newLedgerErrors(beforeErrors, after, moved),
  };
}

/**
 * Lines one edit of a write replaced in a file: the 0-based lines
 * `[start, end)` of the text as the edit found it, now `lines` long. A cut
 * entry is a replacement by nothing; an added include line replaces nothing.
 */
export interface LineEdit {
  start: number;
  end: number;
  lines: number;
  /**
   * What the written lines hold when they bring an entry the file does not
   * have, in the words a refusal names it by: "in the entry being added to
   * main.bean" for an appended entry, or the same for an entry a move brings
   * in. A rewritten entry has none, as its lines stand where it does.
   */
  adds?: string;
}

/** Each file's edits, by path, in the order the write made them. */
export type SourceLineEdits = ReadonlyMap<string, readonly LineEdit[]>;

/**
 * The projection with each new error at its line in the file as it stands.
 * The engine reads the written text, where an edit above an error moves it,
 * so a refused delete named the line after the cut (w5/1202) and an edit
 * that made an entry one line longer named the line below the error
 * (w31-routine/116). A refusal and a preview commit nothing, so both name the
 * reader's line. An error on a line the write itself wrote has no line in
 * the file as it stands and keeps its own, the one the preview shows; a
 * refusal names it by what the write adds there ({@link refuseProjectedErrors}).
 */
export function atLinesBeforeEdits(
  projection: ProjectedLedgerErrors,
  edits: SourceLineEdits,
): ProjectedLedgerErrors {
  return {
    ...projection,
    newErrors: projection.newErrors.map((error) => {
      const source = error.source;
      const made = source && edits.get(source.filename);
      if (!source || !made) return error;
      const index = lineBeforeEdits(source.lineno - 1, made);
      return index === undefined
        ? error
        : { ...error, source: { ...source, lineno: index + 1 } };
    }),
  };
}

/**
 * The 0-based line `index` of a written file at its index in the file as it
 * stands, or `undefined` on a line one of `edits` wrote.
 */
export function lineBeforeEdits(
  index: number,
  edits: readonly LineEdit[],
): number | undefined {
  const at = beforeEdits(index, edits);
  return typeof at === "number" ? at : undefined;
}

/** {@link lineBeforeEdits}, with the edit that wrote the line, if one did. */
function beforeEdits(
  index: number,
  edits: readonly LineEdit[],
): number | LineEdit {
  // Undo the edits last to first, each in the text it produced.
  let at = index;
  for (const edit of [...edits].reverse()) {
    const { start, end, lines } = edit;
    if (at < start) continue;
    if (at < start + lines) return edit;
    at += end - start - lines;
  }
  return at;
}

/**
 * Where a refusal names `error`: its `file:line` in the file as it stands,
 * as a preview does (w31-routine/116). An error in an entry the write would
 * add is named by that entry instead. The file has no such line yet, and a
 * reader sent past its end, or to a blank line there, could not tell the
 * entry was never written (w23-routine/431). A rewritten entry keeps its
 * written line, counted from where the entry starts, which an editor maps
 * onto its own lines (mobile's `tidyRefusalDetail`).
 */
function citation(
  { source }: BeancountErrorPublic,
  edits: SourceLineEdits,
): string | undefined {
  if (!source) return undefined;
  const at = beforeEdits(source.lineno - 1, edits.get(source.filename) ?? []);
  if (typeof at === "number") return `${source.filename}:${at + 1}`;
  return at.adds ?? `${source.filename}:${source.lineno}`;
}

/**
 * The refusal half of the write gate, over an already-computed projection:
 * callers that report the projection refuse from it instead of diffing twice.
 * `edits` are the write's, so each error is named where the reader finds it
 * ({@link citation}).
 */
export function refuseProjectedErrors(
  projection: ProjectedLedgerErrors,
  action: LedgerWriteAction,
  edits: SourceLineEdits = new Map(),
): void {
  const introduced = projection.newErrors.map((error) => ({
    message: error.message,
    at: citation(error, edits),
    hint: error.hint,
  }));
  if (introduced.length === 0) return;
  const [only] = introduced;
  if (introduced.length === 1 && only !== undefined) {
    const text = withoutEntryTag(only.message);
    const residual = RESIDUAL_SUFFIX.exec(text)?.[1];
    if (text.startsWith(IMBALANCE_PREFIX) && residual !== undefined) {
      throw new UnbalancedTransactionError(
        only.at ? `${only.message} (${only.at})` : only.message,
        { residual },
      );
    }
  }
  throw new NewLedgerErrorsError(introduced, action);
}
