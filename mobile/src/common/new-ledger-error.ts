/** One entry of `getLedgerErrors`, as `useLedgerErrors` returns it. */
export type LedgerError = {
  filename: string | null | undefined;
  lineno: number | null | undefined;
  message: string;
  /** The engine's own remediation hint, when it has one (w21/424). */
  hint?: string | null;
};

/** The engine's fix hint for an error, or null when it gave none (w21/424). */
export function errorHint(error: { hint?: string | null }): string | null {
  const hint = error.hint?.trim();
  return hint ? hint : null;
}

/** An error's message followed by its hint, as a screen reader says it. */
export function errorMessageWithHint(error: {
  message: string;
  hint?: string | null;
}): string {
  const hint = errorHint(error);
  return hint ? `${error.message}. ${hint}` : error.message;
}

/** An account that mixes currencies: its error lists them in any order. */
const MIXED_ACCOUNT =
  /^(More than one (?:cost )?currency in account '[^']*': )(.*)$/s;

/**
 * The part of an error's message that says which error it is. Some messages
 * quote a figure that any entry above them changes: a failing balance's "got
 * 75.00 USD", the units a refused sale found, the average cost a sale is
 * compared with (w23-routine/546). Others end with the entry's date
 * and narration. Compared in full, the error a ledger already had read as new
 * after every save that moved its figure without closing the gap.
 *
 * These are the rules of `withoutEntryTag`, which is in the ledger service
 * (`backend-cluster/ledger/src/features/ledger/utils/new-ledger-errors.ts`,
 * for `newLedgerErrors`) and in backend-v2 (`backend-cluster/backend-v2/src/
 * features/ledger/utils/bean-check-errors.ts`, for `diffBeanCheckErrors`), and
 * of the dashboard's `matchingMessage` (`dashboard/src/common/hooks/
 * use-write-outcome.ts`), restated because packages share no code. A rule
 * added there belongs here too. The ones in stock Beancount's words ("!=
 * accumulated", "No position matches") are for servers older than the app.
 */
function matchingMessage(message: string): string {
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

/**
 * Errors that are one per thing and sit on whichever copy comes last, or
 * first, across the files of the ledger: a save in one file can move one to
 * another. They match in any file. The servers' `PLACED_ACROSS_FILES`, in the
 * two files named above, says what places each.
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

const withFile = (message: string, file: string | null | undefined) =>
  `${message}\u0000${file ?? ""}`;

/** An error as it reads, in its file. */
const exactKey = ({ message, filename }: LedgerError) =>
  withFile(message, filename);

/** Which error it is, whatever its figures say now, in its file. */
const matchingKey = (error: LedgerError) => {
  const message = matchingMessage(error.message);
  const anyFile = PLACED_ACROSS_FILES.some((pattern) => pattern.test(message));
  return withFile(message, anyFile ? null : error.filename);
};

/** Which error it is, wherever it sits. */
const messageKey = ({ message }: LedgerError) => matchingMessage(message);

/** Both lists without the pairs with one key: each error excuses one other. */
function pairOff<T extends LedgerError>(
  before: readonly LedgerError[],
  after: readonly T[],
  keyOf: (error: LedgerError) => string,
): { before: LedgerError[]; after: T[] } {
  const waiting = new Map<string, LedgerError[]>();
  for (const error of before) {
    const key = keyOf(error);
    const alike = waiting.get(key);
    if (alike) alike.push(error);
    else waiting.set(key, [error]);
  }
  const unmatched = after.filter((error) => !waiting.get(keyOf(error))?.pop());
  return { before: [...waiting.values()].flat(), after: unmatched };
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

/**
 * Both lists without the errors of each transaction that could not be booked
 * before the write and cannot be after it, for a reason of another kind: a
 * sale entered before its purchases reads "interpolation failed: …", then
 * "Not enough units in …", then "Ambiguous lot match for …" as they are added
 * (w23-routine/547). The rule of the servers' `withoutKnownRefusals`.
 */
function withoutKnownRefusals<T extends LedgerError>(
  before: readonly LedgerError[],
  after: readonly T[],
): { before: LedgerError[]; after: T[] } {
  const isRefusal = ({ message }: LedgerError) => ENTRY_TAG.test(message);
  const entryKey = ({ message, filename }: LedgerError) =>
    withFile(ENTRY_TAG.exec(message)?.[0] ?? "", filename);
  // Those that read alike, then those of one kind, are left to the match by
  // message: another account or requested amount still counts as new.
  let others = {
    before: before.filter(isRefusal),
    after: after.filter(isRefusal),
  };
  for (const partOf of [matchingMessage, kindOf]) {
    others = pairOff(
      others.before,
      others.after,
      (error) => `${partOf(error.message)}\u0000${entryKey(error)}`,
    );
  }
  const left = pairOff(others.before, others.after, entryKey);
  const without = <E>(all: readonly E[], from: E[], unpaired: E[]) => {
    const known = new Set(from);
    for (const error of unpaired) known.delete(error);
    return all.filter((error) => !known.has(error));
  };
  return {
    before: without(before, others.before, left.before),
    after: without(after, others.after, left.after),
  };
}

/**
 * The first error a write left that the ledger did not have before, or null.
 * Compared by matching message and file, as the servers do, never by line: a
 * save that adds or removes lines moves every later error without making it
 * new. Each earlier error excuses one later copy, so a second copy of a known
 * error still counts. With no snapshot from before the write there is nothing
 * to compare, and nothing is reported — a guess here would blame the user's
 * save for old errors.
 */
export function firstNewLedgerError<T extends LedgerError>(
  before: readonly LedgerError[] | null,
  after: readonly T[] | null | undefined,
): T | null {
  if (!before || !after) return null;
  // Errors that read as they did go first: of two that differ in a figure
  // alone, the one named must be the one the save added.
  const changed = pairOff(before, after, exactKey);
  if (changed.after.length === 0) return null;
  const refused = withoutKnownRefusals(changed.before, changed.after);
  const left = pairOff(refused.before, refused.after, matchingKey);
  // The server gives an error no file when it cannot tell which of several
  // entries it is about, so one can lose its file or gain it without being new.
  const unplaced = left.before.filter(({ filename }) => !filename);
  const added = pairOff(unplaced, left.after, messageKey).after;
  return (
    added.find(({ filename }) => filename) ??
    pairOff(left.before, added, messageKey).after[0] ??
    null
  );
}
