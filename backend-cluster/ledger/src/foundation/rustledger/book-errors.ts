import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import type BigNumber from "bignumber.js";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
  type BlockIndex,
} from "./block-index";
import { readCrossFileSource } from "./cross-file-order";
import { postingDecimals } from "./posting-syntax-errors";
import { sourceDateOf } from "./source-date";
import {
  isTransactionBlock,
  splitIntoBlocks,
  type SourceBlock,
} from "./source-slice";

/**
 * Put booking and interpolation errors on the transaction they are about.
 *
 * The engine reports `BOOK` errors ("interpolation failed: cannot infer
 * currency for posting to account Assets:Cash (2026-01-05, "narration")") with
 * no file or line, so the app could not open them and the file editor's banner,
 * which matches by file, never listed them. The message ends with the entry's
 * date and narration: the transaction whose first line has that date and ends
 * its strings with that narration is the one. Several transactions sharing both
 * are told apart by order, as the engine reports them in the order it books
 * them (w21/534). When the counts of errors and transactions differ, the
 * transaction the engine left unbooked is the one ({@link pairBookErrors},
 * w31-routine/315); else, the one transaction whose text writes the posting a failed
 * reduction names ({@link mayBeAbout}); when that does not settle it either,
 * the error is left as it was.
 */

/**
 * The trailing `(YYYY-MM-DD, "narration")` suffix of a `BOOK` error.
 * rustledger interpolates the decoded narration directly without re-escaping
 * quotes, backslashes, or line breaks (e.g. `(2026-01-05, "say "hi"")`), while
 * synthetic AVERAGE errors use `JSON.stringify` (`"say \"hi\""`). Matching
 * from the first `(YYYY-MM-DD, "` to the final `")$` captures raw narrations
 * containing quotes, newlines, or parenthesized dates (w31-routine/582).
 */
const BOOK_ENTRY = /\((\d{4}-\d{2}-\d{2}), "([^]*)"\)$/u;

type Block = { file: string; line: number };
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

function parseErrorNarration(raw: string): string {
  if (!raw.includes("\\")) return raw;
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

/** What pairs a `BOOK` error with its transaction: the date and the narration. */
export const entryKey = (date: string, narration: string): string =>
  `${date}\u0000${narration}`;

/**
 * The transaction a `BOOK` error names by the date and narration its message
 * ends with, as {@link transactionEntryKey} keys it; `undefined` for any
 * other error.
 */
export function bookErrorEntryKey(error: BeancountError): string | undefined {
  if (error.code !== "BOOK") return undefined;
  const match = BOOK_ENTRY.exec(error.message.trim());
  return match
    ? entryKey(match[1]!, parseErrorNarration(match[2]!))
    : undefined;
}

/**
 * The engine's errors for a reduction it cannot book, the account each names,
 * and the commodity where it names one. `Not enough units` names none, but
 * the units the sale asks for (`requested 3.50`, its posting's number).
 */
const REDUCTIONS = [
  /^No matching lot for (?<commodity>\S+) in (?<account>\S+) \(/u,
  /^Ambiguous lot match for (?<commodity>\S+): \d+ lots match in (?<account>\S+) \(/u,
  /^Not enough units in (?<account>\S+): requested (?:(?<requested>\d+(?:\.\d+)?)(?=, available ))?/u,
];

/** What an engine `BOOK` error for a reduction names: its account, and its commodity or the units it asks for. */
export function reduction(
  error: BeancountError,
): { account: string; commodity?: string; requested?: string } | undefined {
  if (error.code !== "BOOK") return undefined;
  for (const pattern of REDUCTIONS) {
    const groups = pattern.exec(error.message.trim())?.groups;
    if (groups === undefined) continue;
    const { account, commodity, requested } = groups;
    return {
      account: account!,
      ...(commodity === undefined ? {} : { commodity }),
      ...(requested === undefined ? {} : { requested }),
    };
  }
  return undefined;
}

/** The account an engine `BOOK` error for a reduction names. */
export const reducedAccount = (error: BeancountError): string | undefined =>
  reduction(error)?.account;

/** The engine's interpolation errors that name the posting they could not fill. */
const NAMED_POSTINGS = [
  /^interpolation failed: cannot infer currency for posting to account (\S+) \(/u,
  /^interpolation failed: cannot tell which currency the bare price on the (\S+) posting /u,
];

/** The account whose posting an engine `BOOK` error is about, when it names one. */
function erroredAccount(error: BeancountError): string | undefined {
  const reduced = reducedAccount(error);
  if (reduced !== undefined) return reduced;
  for (const pattern of NAMED_POSTINGS) {
    const account = pattern.exec(error.message.trim())?.[1];
    if (account !== undefined) return account;
  }
  return undefined;
}

/** A posting whose units the engine did not fill. */
const unfilledUnits = (posting: Posting): boolean => !posting.units?.number;

/**
 * Whether `transaction` holds a posting the engine left as `error` says it
 * failed: to the account the error names, with units it did not fill or a
 * cost it did not book (no number, or no lot date: the engine dates every
 * lot it books in an account a reduction can fail in). An error that names
 * no account fits a posting with units it did not fill or a cost with no
 * number. The engine books every posting of a transaction it does not refuse.
 */
function leftUnbooked(
  error: BeancountError,
  transaction: Transaction,
): boolean {
  const account = erroredAccount(error);
  return transaction.postings.some((posting) =>
    account === undefined
      ? unfilledUnits(posting) ||
        (posting.cost != null && posting.cost.number == null)
      : posting.account === account &&
        (unfilledUnits(posting) ||
          (posting.cost != null &&
            (posting.cost.number == null || !posting.cost.date))),
  );
}

/** A `BOOK` error's transaction: the stream's twins it may name and which of them it is. */
interface PairedBookError {
  /** The transactions sharing the date and narration it names, in stream order. */
  twins: Transaction[];
  /** The index in `twins` of the one it is about. */
  nth: number;
}

/**
 * The transaction each of `errors` that names one by its date and narration
 * is about, among `directives`.
 *
 * A key's errors and transactions pair in order when they are as many: the
 * engine reports them in the order it books them (w21/534). Otherwise the
 * transactions are narrowed to the ones the engine left as an error says
 * ({@link leftUnbooked}): when as many remain as errors, they pair in order,
 * and when each error fits one alone, it is that one. A sale that oversells
 * and a cash transfer on the same day with the same narration are told apart
 * so: the failed sale alone holds a posting to the account the error names
 * that the engine did not book (w31-routine/315). Twins the engine's output cannot
 * tell apart stay unpaired, so an unproven twin stays counted. `settled`
 * holds the transactions the ledger refused itself, whose engine errors gave
 * way to its own: no error left is about them.
 */
export function pairBookErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  settled?: ReadonlySet<DirectiveJson>,
): Map<BeancountError, PairedBookError> {
  const named = new Map<string, BeancountError[]>();
  for (const error of errors) {
    const key = bookErrorEntryKey(error);
    if (key === undefined) continue;
    const list = named.get(key) ?? [];
    list.push(error);
    named.set(key, list);
  }
  const paired = new Map<BeancountError, PairedBookError>();
  if (named.size === 0) return paired;
  const twinsOf = new Map<string, Transaction[]>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const key = transactionEntryKey(directive);
    if (!named.has(key)) continue;
    const list = twinsOf.get(key) ?? [];
    list.push(directive);
    twinsOf.set(key, list);
  }
  for (const [key, list] of named) {
    const twins = twinsOf.get(key);
    if (twins === undefined) continue;
    const pair = (nths: readonly number[]) =>
      list.forEach((error, at) => paired.set(error, { twins, nth: nths[at]! }));
    if (twins.length === list.length) {
      pair(twins.map((_, nth) => nth));
      continue;
    }
    const fitting = list.map((error) =>
      twins.flatMap((twin, nth) =>
        !settled?.has(twin) && leftUnbooked(error, twin) ? [nth] : [],
      ),
    );
    const left = [...new Set(fitting.flat())].sort((a, b) => a - b);
    if (
      left.length === list.length &&
      fitting.every((nths, at) => nths.includes(left[at]!))
    ) {
      pair(left);
    } else if (fitting.every((nths) => nths.length === 1)) {
      pair(fitting.map(([nth]) => nth!));
    }
  }
  return paired;
}

/** A transaction's date and narration, the key a `BOOK` error names it by. */
export function transactionEntryKey(
  directive: Extract<DirectiveJson, { type: "transaction" }>,
): string {
  return entryKey(directive.date, directive.narration ?? "");
}

/**
 * Every transaction's first line, keyed by its date and narration, reading
 * each file as the engine reads its declarations (BOM stripped,
 * syntax-recovered and standalone indented headers normalized) and matching
 * every valid Beancount transaction header ({@link isTransactionBlock}) and
 * single- or multi-line narration before any `;` comment
 * ({@link headerNarration}, w31-routine/582).
 */
function transactionLines(
  files: Readonly<Record<string, string>>,
  entryPoint: string,
  blocks: BlockIndex,
): Map<string, Block[]> {
  const found = new Map<string, Block[]>();
  const names = [
    entryPoint,
    ...Object.keys(files)
      .filter((name) => name !== entryPoint)
      .sort(),
  ];
  for (const file of names) {
    if (files[file] === undefined) continue;
    for (const block of blocks.blocks(file)) {
      if (!block.isDated || !isTransactionBlock(block)) continue;
      const date = sourceDateOf(block.text);
      const narration = headerNarration(block);
      if (date === undefined || narration === undefined) continue;
      const key = entryKey(date, narration);
      const list = found.get(key) ?? [];
      list.push({ file, line: block.startLine + 1 });
      found.set(key, list);
    }
  }
  return found;
}

/** A posting line's account, units currency and units number, where it writes them. */
function readPosting(
  line: string,
):
  | { account: string; units: string | undefined; number?: BigNumber }
  | undefined {
  const read = postingDecimals(line);
  if (read === undefined) return undefined;
  return {
    account: read.account,
    units: read.units.currency,
    number: read.units.number?.value,
  };
}

/**
 * Whether the transaction written at `block` may be the one a failed reduction
 * is about, as its text reads. The engine's error (`No matching lot`,
 * `Ambiguous lot match`, `Not enough units`) names the account of its posting,
 * and its commodity or the units it asks for: a transaction that writes no
 * such posting is not it. A posting that leaves its currency or number out may
 * be it, and so may a transaction whose lines do not all read as postings.
 */
function mayBeAbout(
  reduced: NonNullable<ReturnType<typeof reduction>>,
  block: SourceBlock,
): boolean {
  const postings = transactionPostings(block, readPosting);
  if (postings === null) return true;
  return postings.some(
    ({ read }) =>
      read.account === reduced.account &&
      (reduced.commodity === undefined ||
        read.units === undefined ||
        read.units === reduced.commodity) &&
      (reduced.requested === undefined ||
        read.number === undefined ||
        read.number.abs().eq(reduced.requested)),
  );
}

/**
 * `errors` with each engine `BOOK` error placed on its transaction's first
 * line. `booked.directives` is the booked stream the errors came from, read
 * only when a date and narration names more transactions than errors: the
 * twin the engine left unbooked is the one ({@link pairBookErrors}, with
 * `booked.settled`), placed on the line of its place among its twins in the
 * text (w31-routine/315). Twins in several files are not placed so: the stream's
 * order of them is the engine's or stock's, and the two differ. Those, and
 * twins the stream does not tell apart, are told apart by their text: of a
 * failed reduction's twins, the only one that writes a posting to the account
 * it names, in its commodity or of the units it asks for, is the one
 * ({@link mayBeAbout}). A wallet count in an included file that fails beside
 * a same-day sale with the same narration in the main file is placed so.
 *
 * Twins exactly as many as their errors are each one error's, and are paired
 * in order. Across files that order is not the engine's, so a pair in order
 * could swap two errors: there each error the text places goes there first,
 * and the rest pair in order with the twins left, when as many are left.
 */
export function locateBookErrors(
  errors: readonly BeancountError[],
  files: Readonly<Record<string, string>>,
  entryPoint: string,
  booked?: {
    directives: () => readonly DirectiveJson[];
    settled?: ReadonlySet<DirectiveJson>;
  },
): BeancountError[] {
  const keyOf = (error: BeancountError) =>
    error.file ? undefined : bookErrorEntryKey(error);
  if (!errors.some((error) => keyOf(error) !== undefined)) return [...errors];

  const index = indexBlocks(files, readCrossFileSource);
  const blocks = transactionLines(files, entryPoint, index);
  const keyed = new Map<string, BeancountError[]>();
  for (const error of errors) {
    const key = keyOf(error);
    if (key === undefined) continue;
    const list = keyed.get(key) ?? [];
    list.push(error);
    keyed.set(key, list);
  }
  const seen = new Map<string, number>();
  const inSeveralFiles = (candidates: readonly Block[]) =>
    candidates.some(({ file }) => file !== candidates[0]!.file);
  let paired: Map<BeancountError, PairedBookError> | undefined;
  // The stream's twins are in the text's order within one file. Across files
  // the engine's order and stock's (by line number alone) differ, so the
  // index of a twin in one is not its place in the other.
  const twinOf = (error: BeancountError, candidates: readonly Block[]) => {
    if (booked === undefined || inSeveralFiles(candidates)) return undefined;
    paired ??= pairBookErrors(
      errors.filter((candidate) => keyOf(candidate) !== undefined),
      booked.directives(),
      booked.settled,
    );
    const pair = paired.get(error);
    return pair?.twins.length === candidates.length
      ? candidates[pair.nth]
      : undefined;
  };
  const onlyFitting = (error: BeancountError, candidates: readonly Block[]) => {
    const reduced = reduction(error);
    if (reduced === undefined) return undefined;
    const fitting = candidates.filter(({ file, line }) => {
      const block = index.at(file, line);
      return block === undefined || mayBeAbout(reduced, block);
    });
    return fitting.length === 1 ? fitting[0] : undefined;
  };
  // Each error's twin, for a key whose twins are as many as its errors and in
  // several files: the one the text places, else the next left, in order.
  const acrossFiles = new Map<BeancountError, Block>();
  const pairedKeys = new Set<string>();
  const pairAcrossFiles = (key: string, candidates: readonly Block[]) => {
    if (pairedKeys.has(key)) return;
    pairedKeys.add(key);
    const taken = new Set<Block>();
    const left: BeancountError[] = [];
    for (const error of keyed.get(key)!) {
      const at = onlyFitting(error, candidates);
      if (at === undefined) {
        left.push(error);
      } else {
        acrossFiles.set(error, at);
        taken.add(at);
      }
    }
    const free = candidates.filter((block) => !taken.has(block));
    if (left.length !== free.length) return;
    left.forEach((error, n) => acrossFiles.set(error, free[n]!));
  };
  return errors.map((error) => {
    const key = keyOf(error);
    if (key === undefined) return error;
    const candidates = blocks.get(key);
    if (!candidates) return error;
    let at: Block | undefined;
    if (candidates.length === keyed.get(key)!.length) {
      if (inSeveralFiles(candidates)) {
        pairAcrossFiles(key, candidates);
        at = acrossFiles.get(error);
      } else {
        const n = seen.get(key) ?? 0;
        seen.set(key, n + 1);
        at = candidates[n];
      }
    } else {
      at = twinOf(error, candidates) ?? onlyFitting(error, candidates);
    }
    if (at === undefined) return error;
    return {
      ...error,
      file: at.file,
      line: at.line,
      column: error.column ?? 1,
    };
  });
}

/**
 * Whether the engine left a posting of `directive` with an empty units
 * number: it could not fill it (`QAR {10 # 5 USD}` beside a leg it cannot
 * balance, `QAR {{55 USD}}`), so it did not book the transaction (w31-routine/218).
 */
const holdsUnfilledPosting = (directive: DirectiveJson): boolean =>
  directive.type === "transaction" &&
  directive.postings.some((posting) => posting.units?.number === "");

/**
 * The transactions a `BOOK` error is about, found in the stream by the date and
 * narration its message ends with. Beancount books none of such an entry's
 * postings; the engine keeps it, half booked, so balances must be told which
 * to skip (w21/678). A sale that fails in one currency group of several is
 * booked again without that group first (`currency-groups.ts`, w31-routine/201).
 *
 * Transactions sharing a date and narration cannot be told apart by the
 * message alone: a key's transactions are marked when they are exactly as
 * many as the errors that name it, or else the ones the engine left unbooked
 * as the errors say ({@link pairBookErrors}, w31-routine/315); an unproven twin stays
 * counted rather than a good entry being hidden; `settled` holds those the
 * ledger refused itself. A transaction holding a posting the
 * engine could not fill is one it did not book whatever its errors say, so it
 * is always among them: its twin, or a plugin's revalidation that dropped its
 * error, must not let a balance read the empty number (w31-routine/218).
 */
export function unbookedTransactions(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  settled?: ReadonlySet<DirectiveJson>,
): DirectiveJson[] {
  const unfilled = directives.filter(holdsUnfilledPosting);
  const named = transactionsNamed(errors, directives, settled);
  if (unfilled.length === 0) return named;
  return [...new Set([...named, ...unfilled])];
}

/** The transactions a `BOOK` error names, as {@link pairBookErrors} pairs them. */
function transactionsNamed(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  settled: ReadonlySet<DirectiveJson> | undefined,
): DirectiveJson[] {
  const named = new Set<DirectiveJson>();
  const paired = pairBookErrors(errors, directives, settled);
  for (const { twins, nth } of paired.values()) {
    named.add(twins[nth]!);
  }
  return [...named];
}

/**
 * The `BOOK` errors with no place that name one of `transactions` by its date
 * and narration.
 */
export function bookErrorsNaming(
  errors: readonly BeancountError[],
  transactions: Iterable<DirectiveJson>,
): BeancountError[] {
  const keys = new Set<string>();
  for (const directive of transactions) {
    if (directive.type !== "transaction") continue;
    keys.add(entryKey(directive.date, directive.narration ?? ""));
  }
  return errors.filter((error) => {
    if (error.file) return false;
    const key = bookErrorEntryKey(error);
    return key !== undefined && keys.has(key);
  });
}

/**
 * How many of a transaction's postings stock reads as auto postings, with no
 * amount and no price; its `categorize_by_currency` refuses a second one.
 */
export function autoPostingCount(directive: DirectiveJson): number {
  if (directive.type !== "transaction") return 0;
  return directive.postings.filter(
    (posting) => posting.units == null && posting.price == null,
  ).length;
}

/** The engine's message for an elided posting it found no currency for. */
const NO_CURRENCY =
  /^interpolation failed: cannot infer currency for posting to account (\S+) \((\d{4}-\d{2}-\d{2}), "([^]*)"\)$/u;

/** The account of a transaction's only posting when it has no amount, cost or price. */
function loneElidedAccount(directive: DirectiveJson): string | undefined {
  if (directive.type !== "transaction" || directive.postings.length !== 1) {
    return undefined;
  }
  const [posting] = directive.postings;
  return posting.units == null && posting.cost == null && posting.price == null
    ? posting.account
    : undefined;
}

/**
 * The transactions whose only posting has no amount, and the `BOOK` errors the
 * engine reports for them. Stock interpolation fills an elided posting from
 * the transaction's residual. With no other posting there is no residual, so
 * stock drops the posting and reports nothing: the entry loads with no
 * postings. The engine reports "cannot infer currency" instead (w31-routine/138).
 *
 * An error is paired with its transaction by date, narration and account.
 * A key is taken only when its transactions and errors are as many, as in
 * {@link unbookedTransactions}. A posting with a cost or a price is left
 * alone: stock cannot resolve its units either and refuses it.
 */
export function loneElidedTransactions(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
): { transactions: Set<DirectiveJson>; errors: Set<BeancountError> } {
  const byKey = new Map<
    string,
    { errors: BeancountError[]; transactions: DirectiveJson[] }
  >();
  const slot = (key: string) => {
    const found = byKey.get(key) ?? { errors: [], transactions: [] };
    byKey.set(key, found);
    return found;
  };
  for (const error of errors) {
    if (error.code !== "BOOK") continue;
    const match = NO_CURRENCY.exec(error.message.trim());
    if (!match) continue;
    slot(
      `${entryKey(match[2]!, parseErrorNarration(match[3]!))}\u0000${match[1]}`,
    ).errors.push(error);
  }
  const found = {
    transactions: new Set<DirectiveJson>(),
    errors: new Set<BeancountError>(),
  };
  if (byKey.size === 0) return found;
  for (const directive of directives) {
    const account = loneElidedAccount(directive);
    if (account === undefined) continue;
    const narration = (directive as { narration?: string | null }).narration;
    const key = `${entryKey(directive.date, narration ?? "")}\u0000${account}`;
    byKey.get(key)?.transactions.push(directive);
  }
  for (const pair of byKey.values()) {
    if (pair.errors.length !== pair.transactions.length) continue;
    pair.errors.forEach((error) => found.errors.add(error));
    pair.transactions.forEach((directive) => found.transactions.add(directive));
  }
  return found;
}

/**
 * `files` with the transactions the `BOOK` errors name blanked out, line for
 * line, so BQL (which books the source itself) sees what Beancount sees: an
 * entry that failed booking is not in the ledger (w21/678). Returns undefined
 * when no error could be placed on a transaction, leaving the files as they
 * are. Blank lines keep every other line number, and so every other error's
 * place, where it was. An error on a posting's line (`Failed to categorize
 * posting 1`, w31-routine/198) blanks the transaction that holds it.
 */
export function withoutUnbookedTransactions(
  files: Readonly<Record<string, string>>,
  errors: readonly BeancountError[],
  entryPoint: string,
): Record<string, string> | undefined {
  const located = locateBookErrors(errors, files, entryPoint).filter(
    (error) =>
      error.code === "BOOK" &&
      error.file !== null &&
      error.file !== undefined &&
      typeof error.line === "number",
  );
  if (located.length === 0) return undefined;
  const lines = new Map<string, Set<number>>();
  for (const error of located) {
    const set = lines.get(error.file!) ?? new Set<number>();
    set.add(error.line!);
    lines.set(error.file!, set);
  }
  const result: Record<string, string> = { ...files };
  for (const [file, placed] of lines) {
    const content = files[file];
    if (content === undefined) continue;
    const text = content.split(/(\r?\n)/u);
    const blocks = splitIntoBlocks(readCrossFileSource(content));
    const blank = new Set<number>();
    for (const line of placed) {
      const zeroBased = line - 1;
      const block = blocks.find(
        ({ startLine, endLine }) =>
          startLine <= zeroBased && zeroBased < endLine,
      );
      if (block !== undefined) {
        for (let at = block.startLine; at < block.endLine; at += 1) {
          blank.add(at);
        }
      }
    }
    // `split` keeps the separators at odd indexes: lines are the even ones.
    for (const at of blank) {
      if (at * 2 < text.length) text[at * 2] = "";
    }
    result[file] = text.join("");
  }
  return result;
}
