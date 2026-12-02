import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
} from "./block-index";
import {
  bookErrorEntryKey,
  entryKey,
  transactionEntryKey,
} from "./book-errors";
import { bucketCurrency } from "./cost-currency";
import {
  postingCurrencies,
  postingDecimals,
  type PostingCurrencies,
  type PostingDecimals,
} from "./posting-syntax-errors";
import type { SourceBlock } from "./source-slice";
import { sourceDateOf } from "./source-date";

/**
 * Transactions with more postings left to fill than stock fills.
 *
 * A transaction with more than one auto posting (w31/216). Stock's
 * `categorize_by_currency` allows one posting with no amount (the account
 * alone, an auto posting) per transaction, whatever its currencies. It
 * reports `You may not have more than one auto-posting per currency` on the
 * last one, and `_book` leaves the whole transaction out of its entries
 * (`booking_full.py:164-167`, `450-459`): no balance, BQL row or assertion
 * sees any of its postings.
 *
 * A currency group with two numbers left out (w31/217). Stock puts a posting
 * with a currency and no number (`Assets:Bank  USD`) in that currency's
 * group, and the auto posting joins every group. `interpolate_group` fills
 * one number per group: with two left out, as such a posting beside the auto
 * posting or beside another such posting, it reports `Too many missing
 * numbers for currency group 'USD'` on the first posting that leaves one out,
 * and books none of that group's postings (`booking_full.py:226-233`,
 * `865-874`). The transaction keeps its other groups' postings; with none
 * left, it keeps its entry and no posting.
 *
 * The engine reports `E3002` on the transaction's first line instead:
 * "Transaction has 2 postings with missing amounts", or "multiple postings
 * with missing amounts in the same currency" for two such postings. Given
 * two auto postings in one currency it fails the booking too, a second error
 * for one mistake (`BOOK` "cannot infer currency", or "(2 unknowns)" beside a
 * residual), and in two currencies it books each against one currency's
 * residual and marks nothing, so every balance counted the transaction and a
 * later assertion that relied on it passed. A posting with a currency and no
 * number beside an auto posting it books against the residual, in one
 * currency or several; two such postings in one currency fail the whole
 * transaction, the other groups too.
 */

/** Stock's error for a transaction's second auto posting. */
const AUTO_POSTINGS =
  "You may not have more than one auto-posting per currency";

/** Stock's error for a currency group with two numbers left out. */
const tooManyMissing = (currency: string) =>
  `Too many missing numbers for currency group '${currency}'`;

/**
 * The engine's error for a transaction with more than one posting it has no
 * amount for: "Transaction has 2 postings with missing amounts; …", and
 * "Transaction has multiple postings with missing amounts in the same
 * currency (2 in USD); …".
 */
const MISSING_AMOUNTS =
  /^Transaction has (?:\d+|multiple) postings with missing amounts[; ]/u;

/** A posting line, its currencies and its numbers as stock's parser reads them. */
interface Read {
  currencies: PostingCurrencies;
  decimals: PostingDecimals;
}

/** A transaction's posting, on its 1-based line. */
interface ReadPosting {
  line: number;
  read: Read;
}

/** Stock's error for what it cannot fill, without its file. */
interface Placed {
  message: string;
  line: number;
}

/**
 * A transaction's postings as written: each one's account, and its units
 * where it writes them; the engine may drop a posting that leaves its number
 * out.
 */
type Written = Array<{
  account: string;
  units?: { number: BigNumber; currency: string };
}>;

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** A transaction stock refuses whole, on its first line. */
interface Refusal {
  file: string;
  line: number;
  /** Its postings as written, which tell it from a twin. */
  written: Written;
  errors: BeancountError[];
  /** Whether stock keeps no entry for it: a second auto posting. */
  uncategorized: boolean;
}

const readLine = (line: string): Read | undefined => {
  const currencies = postingCurrencies(line);
  const decimals = postingDecimals(line);
  return currencies && decimals && { currencies, decimals };
};

/**
 * Whether the engine reported a transaction with more than one posting it
 * has no amount for, which stock may refuse whole: most ledgers never do.
 */
export function reportsMissingAmounts(
  errors: readonly BeancountError[],
): boolean {
  return errors.some(missingAmounts);
}

const missingAmounts = (error: BeancountError): boolean =>
  error.code === "E3002" && MISSING_AMOUNTS.test(error.message);

const placed = (
  error: BeancountError,
): error is BeancountError & { file: string; line: number } =>
  typeof error.file === "string" && typeof error.line === "number";

const placeOf = (file: string, line: number) => `${file}\u0000${line}`;

/** Stock's `BOOK` error at `line` of `file`. */
const bookError = (
  file: string,
  { message, line }: Placed,
): BeancountError => ({
  message,
  code: "BOOK",
  phase: "validate",
  hint: null,
  file,
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

/** Whether stock reads a cost spec's numbers all written: none to fill. */
const fullCost = ({ amount, refused }: NonNullable<Read["decimals"]["cost"]>) =>
  !refused &&
  amount?.currency !== undefined &&
  amount.per !== undefined &&
  (!amount.hashed || amount.total !== undefined);

/**
 * The currency groups stock cannot fill in a transaction with at most one
 * auto posting, which joins every group: each group with two postings that
 * give a currency and no number, or one beside the auto posting, with stock's
 * error on the first posting of the group that leaves a number out, and the
 * group's own postings. Stock books the groups in the order their first
 * postings come, and `whole` says no other group is left to book.
 * `undefined` when no group fails, and when stock reads a posting otherwise:
 * a currency it infers from the other postings or the account, a cost or
 * price that leaves a number out.
 */
function unfilledGroups(postings: readonly ReadPosting[]):
  | {
      groups: Array<{ error: Placed; postings: ReadPosting[] }>;
      whole: boolean;
    }
  | undefined {
  const autos = postings.filter(({ read }) => read.currencies.auto);
  if (autos.length > 1) return undefined;
  const auto = autos[0]?.line;
  const groups = new Map<
    string,
    { postings: ReadPosting[]; missing: number[] }
  >();
  for (const posting of postings) {
    const { currencies, decimals } = posting.read;
    if (currencies.auto) continue;
    const currency = bucketCurrency(currencies);
    const missing = decimals.units.number === undefined;
    if (
      currency === undefined ||
      currencies.units === undefined ||
      (decimals.price !== undefined && decimals.price.number === undefined) ||
      (decimals.cost !== undefined && (missing || !fullCost(decimals.cost)))
    ) {
      return undefined;
    }
    const group = groups.get(currency) ?? { postings: [], missing: [] };
    group.postings.push(posting);
    if (missing) group.missing.push(posting.line);
    groups.set(currency, group);
  }
  const failed = [...groups].flatMap(([currency, group]) => {
    const missing =
      auto === undefined ? group.missing : [...group.missing, auto];
    return missing.length < 2
      ? []
      : [
          {
            error: {
              message: tooManyMissing(currency),
              line: Math.min(...missing),
            },
            postings: group.postings,
          },
        ];
  });
  if (failed.length === 0) return undefined;
  return { groups: failed, whole: failed.length === groups.size };
}

/**
 * The places of the engine's `E3002` for a transaction with more than one
 * posting it has no amount for, each once: its first line.
 */
function missingAmountPlaces(
  errors: readonly BeancountError[],
): Array<{ file: string; line: number }> {
  const seen = new Set<string>();
  return errors
    .filter(placed)
    .filter(missingAmounts)
    .flatMap(({ file, line }) => {
      if (seen.has(placeOf(file, line))) return [];
      seen.add(placeOf(file, line));
      return [{ file, line }];
    });
}

const writtenOf = (postings: readonly ReadPosting[]): Written =>
  postings.map(({ read: { currencies, decimals } }) => {
    const { number } = decimals.units;
    const { units } = currencies;
    return {
      account: currencies.account,
      ...(number === undefined || units === undefined
        ? {}
        : { units: { number: number.value, currency: units } }),
    };
  });

type Booked = Transaction["postings"][number];

/** Whether `booked` books `written`: its account, and its units if written. */
const books = (
  { account, units }: Written[number],
  booked: Booked | undefined,
): boolean =>
  booked !== undefined &&
  booked.account === account &&
  (units === undefined ||
    (booked.units?.currency === units.currency &&
      // The engine gives a posting it could not fill an empty number.
      booked.units.number !== "" &&
      new BigNumber(booked.units.number).isEqualTo(units.number)));

/**
 * Whether `booked` may be the engine's booking of the `written` postings:
 * their accounts and written units in order, but for postings that leave
 * their number out, which the engine drops when it fills none.
 */
function fits(written: Written, booked: readonly Booked[]): boolean {
  // can[j]: the postings read so far may give the first j booked.
  let can = booked.map(() => false).concat(false);
  can[0] = true;
  for (const posting of written) {
    const next = can.map(() => false);
    can.forEach((reached, j) => {
      if (!reached) return;
      if (posting.units === undefined) next[j] = true;
      if (books(posting, booked[j])) next[j + 1] = true;
    });
    can = next;
  }
  return can[booked.length]!;
}

/** A source block's postings, and the date and narration it is keyed by. */
function readBlock(block: SourceBlock) {
  const narration = headerNarration(block);
  const date = sourceDateOf(block.text);
  const postings = transactionPostings(block, readLine);
  if (narration === undefined || date === undefined || postings === null) {
    return undefined;
  }
  return { key: entryKey(date, narration), postings };
}

/**
 * Stock's errors for a transaction it books none of: a second auto posting,
 * on the last one, or each currency group it cannot fill when none is left
 * to book.
 */
function refusalOf(
  postings: readonly ReadPosting[],
): { errors: Placed[]; uncategorized: boolean } | undefined {
  const autos = postings.filter(({ read }) => read.currencies.auto);
  if (autos.length > 1) {
    return {
      errors: [{ message: AUTO_POSTINGS, line: autos[autos.length - 1]!.line }],
      uncategorized: true,
    };
  }
  const unfilled = unfilledGroups(postings);
  if (!unfilled?.whole) return undefined;
  return {
    errors: unfilled.groups.map(({ error }) => error),
    uncategorized: false,
  };
}

/**
 * The transactions stock books none of for the postings it cannot fill,
 * found by the engine's `E3002` on each one's first line, in `directives` (a
 * booking of `files`) and its `errors`: a second auto posting (w31/216), and
 * currency groups with two numbers left out where no other group is left to
 * book (w31/217). Each comes with stock's
 * errors, and `uncategorized` holds those stock keeps no entry for. `replaces`
 * tells the engine's errors that stock does not report beside them: every
 * error on the transaction's first line but a parse error, and each `BOOK`
 * error that names its date and narration.
 *
 * The postings are read off the text, as stock's parser reads a posting:
 * `E3002` also counts a posting with a price and no units, which stock
 * refuses otherwise. A transaction is told by its date and narration, as
 * `unbookedTransactions` tells it. Of twins that share them, a refused one is
 * taken when they are all refused, or else when one transaction in the stream
 * has its accounts and written units in order and no other twin's text gives
 * that one: the engine may leave out a posting that leaves its number out.
 * One whose header runs over several lines, or whose text does not read, is
 * left as the engine booked it.
 */
export function autoPostingRefusals(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
): {
  refused: DirectiveJson[];
  uncategorized: DirectiveJson[];
  errors: BeancountError[];
  replaces: (error: BeancountError) => boolean;
} {
  const found = {
    refused: [] as DirectiveJson[],
    uncategorized: [] as DirectiveJson[],
    errors: [] as BeancountError[],
    replaces: (_error: BeancountError) => false,
  };
  const reported = missingAmountPlaces(errors);
  if (reported.length === 0) return found;

  const index = indexBlocks(files);
  const byKey = new Map<string, Refusal[]>();
  for (const { file, line } of reported) {
    const block = index.at(file, line);
    const read = block && readBlock(block);
    const refusal = read && refusalOf(read.postings);
    if (read === undefined || refusal === undefined) continue;
    const list = byKey.get(read.key) ?? [];
    list.push({
      file,
      line,
      written: writtenOf(read.postings),
      errors: refusal.errors.map((error) => bookError(file, error)),
      uncategorized: refusal.uncategorized,
    });
    byKey.set(read.key, list);
  }
  if (byKey.size === 0) return found;

  const transactions = new Map<string, Transaction[]>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const key = transactionEntryKey(directive);
    if (!byKey.has(key)) continue;
    const list = transactions.get(key) ?? [];
    list.push(directive);
    transactions.set(key, list);
  }
  // The postings each twin's text writes, read only for twins not all refused.
  let written: Map<string, Written[]> | undefined;
  const writtenPostings = (key: string): Written[] => {
    if (written === undefined) {
      written = new Map();
      for (const file of Object.keys(files)) {
        for (const block of index.blocks(file)) {
          const read = readBlock(block);
          if (read === undefined || !byKey.has(read.key)) continue;
          const list = written.get(read.key) ?? [];
          list.push(writtenOf(read.postings));
          written.set(read.key, list);
        }
      }
    }
    return written.get(key) ?? [];
  };
  const keys = new Set<string>();
  const places = new Set<string>();
  const take = (key: string, directive: DirectiveJson, refusal: Refusal) => {
    keys.add(key);
    places.add(placeOf(refusal.file, refusal.line));
    found.refused.push(directive);
    if (refusal.uncategorized) found.uncategorized.push(directive);
    found.errors.push(...refusal.errors);
  };
  for (const [key, refusals] of byKey) {
    const list = transactions.get(key) ?? [];
    if (list.length === refusals.length) {
      list.forEach((directive, at) => take(key, directive, refusals[at]!));
      continue;
    }
    for (const refusal of refusals) {
      const [match, ...others] = list.filter((directive) =>
        fits(refusal.written, directive.postings),
      );
      if (match === undefined || others.length > 0) continue;
      const rivals = writtenPostings(key).filter((written) =>
        fits(written, match.postings),
      );
      if (rivals.length === 1) take(key, match, refusal);
    }
  }
  // A `BOOK` error names a transaction by its date and narration alone: it
  // is dropped only when every transaction it may name is refused.
  const named = new Set(
    [...keys].filter((key) =>
      (transactions.get(key) ?? []).every((directive) =>
        found.refused.includes(directive),
      ),
    ),
  );
  found.replaces = (error) => {
    if (error.severity !== "error" || error.phase === "parse") return false;
    if (placed(error) && places.has(placeOf(error.file, error.line))) {
      return true;
    }
    const key = bookErrorEntryKey(error);
    return key !== undefined && named.has(key);
  };
  return found;
}

/** A transaction stock books some currency groups of, and the postings of those it fails. */
interface PartlyUnfilled {
  file: string;
  block: SourceBlock;
  postings: ReadPosting[];
  failed: ReadonlySet<ReadPosting>;
}

/**
 * The transactions where a currency group has two numbers left out and stock
 * books the others (w31/217), found by the engine's `E3002` on each one's
 * first line in `errors`: each with the postings of its failed groups, and
 * stock's error for each failed group. `undefined` when there is none.
 */
export function partlyUnfilled(
  errors: readonly BeancountError[],
  files: FileMap,
): { transactions: PartlyUnfilled[]; errors: BeancountError[] } | undefined {
  const reported = missingAmountPlaces(errors);
  if (reported.length === 0) return undefined;
  const index = indexBlocks(files);
  const transactions: PartlyUnfilled[] = [];
  const found: BeancountError[] = [];
  for (const { file, line } of reported) {
    const block = index.at(file, line);
    const postings = block && transactionPostings(block, readLine);
    const unfilled = postings && unfilledGroups(postings);
    if (!unfilled || unfilled.whole) continue;
    transactions.push({
      file,
      block: block!,
      postings: postings!,
      failed: new Set(unfilled.groups.flatMap(({ postings }) => postings)),
    });
    found.push(...unfilled.groups.map(({ error }) => bookError(file, error)));
  }
  return transactions.length > 0 ? { transactions, errors: found } : undefined;
}
