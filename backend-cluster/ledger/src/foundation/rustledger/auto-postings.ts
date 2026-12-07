import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  headerNarration,
  indexBlocks,
  transactionPostings,
  type BlockIndex,
} from "./block-index";
import {
  bookErrorEntryKey,
  entryKey,
  pairBookErrors,
  reducedAccount,
  transactionEntryKey,
} from "./book-errors";
import { bucketCurrency } from "./cost-currency";
import { mayLeavePriceOut } from "./price-at-cost";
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
 * A transaction with more than one auto posting (w31-routine/216). Stock's
 * `categorize_by_currency` allows one posting with no amount (the account
 * alone, an auto posting) per transaction, whatever its currencies. It
 * reports `You may not have more than one auto-posting per currency` on the
 * last one, and `_book` leaves the whole transaction out of its entries
 * (`booking_full.py:164-167`, `450-459`): no balance, BQL row or assertion
 * sees any of its postings.
 *
 * A currency group with two numbers left out (w31-routine/217). Stock puts a posting
 * with a currency and no number (`Assets:Bank  USD`) in that currency's
 * group, and the auto posting joins every group. `interpolate_group` fills
 * one number per group: with two left out, as such a posting beside the auto
 * posting or beside another such posting, it reports `Too many missing
 * numbers for currency group 'USD'` on the first posting that leaves one out,
 * and books none of that group's postings (`booking_full.py:226-233`,
 * `865-874`). The transaction keeps its other groups' postings; with none
 * left, it keeps its entry and no posting. A price with no number on a
 * posting at cost (`10 QAV {5 USD} @ USD`) is a number left out too
 * (w31-routine/220): beside a blank leg, units left out or a second such price,
 * stock fails the group this way, where alone it says it cannot infer that
 * price (`price-at-cost.ts`, w31-routine/219).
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
 * transaction, the other groups too. A posting at cost whose price leaves
 * its number out it books with no price and reports nothing, beside a blank
 * leg or a second such price too.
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
 * out. `priced` says whether the engine books it with a price, where it
 * writes one: not one that leaves its number out at a cost (w31-routine/220).
 */
type Written = Array<{
  account: string;
  units?: { number: BigNumber; currency: string };
  priced?: boolean;
}>;

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** A transaction stock refuses whole, on its first line. */
interface Refusal {
  file: string;
  line: number;
  /** Its last line. */
  endLine: number;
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
 * Whether a booking of `files` with `errors` may hold a currency group stock
 * cannot fill, which may refuse a transaction whole: the engine reported a
 * transaction with more than one posting it has no amount for, or a file
 * writes a price with no number after a cost spec (w31-routine/220). Most ledgers
 * never do.
 */
export function mayLeaveGroupUnfilled(
  errors: readonly BeancountError[],
  files: FileMap,
): boolean {
  return (
    errors.some(missingAmounts) || Object.values(files).some(mayLeavePriceOut)
  );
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
 * auto posting, which joins every group: each group that leaves two numbers
 * out, with stock's error on the first posting of the group that leaves one
 * out, and the group's own postings. A posting leaves out its units' number
 * where it gives a currency and no number, and its price's where it writes a
 * price with no number at a cost (w31-routine/220): `QAV {5 USD} @ USD` leaves out
 * both. Stock books the groups in the order their first postings come, and
 * `whole` says no other group is left to book.
 *
 * `undefined` when no group fails, and when stock reads a posting otherwise:
 * a currency it infers from the other postings or the account, a cost spec
 * its parser refuses, or a price that leaves its number out without a cost,
 * which stock fills. A cost spec that leaves a number out (`{}`, `{USD}`)
 * leaves none out on a sale, which takes the lot's, and one on a buy, which
 * the text does not tell: its group fails where two other numbers are left
 * out, the first of them on its line or before, and is `undefined`
 * otherwise. So is a group that fails with a sale from one of the `sold`
 * accounts, whose lots the engine could not match: stock refuses that sale
 * before it fills a number.
 */
function unfilledGroups(
  postings: readonly ReadPosting[],
  sold: ReadonlySet<string> = new Set(),
):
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
    { postings: ReadPosting[]; missing: number[]; unsure: number[] }
  >();
  for (const posting of postings) {
    const { currencies, decimals } = posting.read;
    if (currencies.auto) continue;
    const currency = bucketCurrency(currencies);
    const { cost, price } = decimals;
    // Stock's parser drops a `@@` price on a posting that leaves its units out.
    const dropped =
      price?.total === true && decimals.units.number === undefined;
    const priceLeftOut =
      !dropped && price !== undefined && price.number === undefined;
    if (
      currency === undefined ||
      currencies.units === undefined ||
      cost?.refused === true ||
      (priceLeftOut && cost === undefined) ||
      (dropped && currencies.cost?.currency === undefined)
    ) {
      return undefined;
    }
    const group = groups.get(currency) ?? {
      postings: [],
      missing: [],
      unsure: [],
    };
    group.postings.push(posting);
    if (decimals.units.number === undefined) group.missing.push(posting.line);
    if (priceLeftOut) group.missing.push(posting.line);
    if (cost !== undefined && !fullCost(cost)) group.unsure.push(posting.line);
    groups.set(currency, group);
  }
  const failed: Array<{ error: Placed; postings: ReadPosting[] }> = [];
  for (const [currency, group] of groups) {
    const missing =
      auto === undefined ? group.missing : [...group.missing, auto];
    if (missing.length < 2) {
      if (group.unsure.length > 0) return undefined;
      continue;
    }
    const line = Math.min(...missing);
    if (
      group.unsure.some((unsure) => unsure < line) ||
      group.postings.some(
        ({ read }) =>
          read.decimals.cost !== undefined && sold.has(read.currencies.account),
      )
    ) {
      return undefined;
    }
    failed.push({
      error: { message: tooManyMissing(currency), line },
      postings: group.postings,
    });
  }
  if (failed.length === 0) return undefined;
  return { groups: failed, whole: failed.length === groups.size };
}

/** A transaction that may leave a currency group unfilled, on its first line. */
interface Place {
  file: string;
  line: number;
  /** The accounts whose sale in it the engine could not match to a lot. */
  sold: ReadonlySet<string>;
}

/**
 * The first line of each transaction that may leave a currency group
 * unfilled, each once: where the engine reported `E3002` for more than one
 * posting it has no amount for, and where the text writes a price with no
 * number after a cost spec, which the engine books with no price and no error
 * (w31-routine/220). Each comes with the accounts whose sale the engine refused in
 * a transaction of its date and narration.
 */
function unfilledPlaces(
  errors: readonly BeancountError[],
  files: FileMap,
  index: BlockIndex,
): Place[] {
  const seen = new Set<string>();
  const places = errors
    .filter(placed)
    .filter(missingAmounts)
    .flatMap(({ file, line }) => {
      if (seen.has(placeOf(file, line))) return [];
      seen.add(placeOf(file, line));
      return [{ file, line }];
    });
  for (const file of Object.keys(files)) {
    if (!mayLeavePriceOut(files[file]!)) continue;
    for (const block of index.blocks(file)) {
      const line = block.startLine + 1;
      if (!seen.has(placeOf(file, line)) && mayLeavePriceOut(block.text)) {
        places.push({ file, line });
      }
    }
  }
  const sold = new Map<string, Set<string>>();
  for (const error of errors) {
    const account = reducedAccount(error);
    const key = account && bookErrorEntryKey(error);
    if (key) sold.set(key, (sold.get(key) ?? new Set()).add(account!));
  }
  return places.map(({ file, line }) => {
    const block = sold.size > 0 ? index.at(file, line) : undefined;
    const read = block && readBlock(block);
    return { file, line, sold: (read && sold.get(read.key)) ?? new Set() };
  });
}

const writtenOf = (postings: readonly ReadPosting[]): Written =>
  postings.map(({ read: { currencies, decimals } }) => {
    const { number } = decimals.units;
    const { units } = currencies;
    const { cost, price } = decimals;
    return {
      account: currencies.account,
      ...(number === undefined || units === undefined
        ? {}
        : { units: { number: number.value, currency: units } }),
      ...(price === undefined
        ? {}
        : { priced: price.number !== undefined || cost === undefined }),
    };
  });

type Booked = Transaction["postings"][number];

/**
 * Whether `booked` books `written`: its account, its units if written, and a
 * price where it books one.
 */
const books = (
  { account, units, priced }: Written[number],
  booked: Booked | undefined,
): boolean =>
  booked !== undefined &&
  booked.account === account &&
  (priced === undefined || (booked.price != null) === priced) &&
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
 * to book, `sold` as {@link unfilledGroups} reads it.
 */
function refusalOf(
  postings: readonly ReadPosting[],
  sold: ReadonlySet<string>,
): { errors: Placed[]; uncategorized: boolean } | undefined {
  const autos = postings.filter(({ read }) => read.currencies.auto);
  if (autos.length > 1) {
    return {
      errors: [{ message: AUTO_POSTINGS, line: autos[autos.length - 1]!.line }],
      uncategorized: true,
    };
  }
  const unfilled = unfilledGroups(postings, sold);
  if (!unfilled?.whole) return undefined;
  return {
    errors: unfilled.groups.map(({ error }) => error),
    uncategorized: false,
  };
}

/**
 * The transactions stock books none of for the postings it cannot fill,
 * found by the engine's `E3002` on each one's first line, in `directives` (a
 * booking of `files`) and its `errors`: a second auto posting (w31-routine/216), and
 * currency groups with two numbers left out where no other group is left to
 * book (w31-routine/217), a price with no number at a cost among them, found by its
 * text (w31-routine/220). Each comes with stock's
 * errors, and `uncategorized` holds those stock keeps no entry for. `replaces`
 * tells the engine's errors that stock does not report beside them: every
 * error on the transaction's first line but a parse error, and each `BOOK`
 * error that names its date and narration. `covers` tells an error placed on
 * one of their postings, where the ledger reports a number it cannot fill
 * alone (`price-at-cost.ts`, `zero-units-at-cost.ts`) and stock reports
 * nothing more than its `Too many missing numbers`.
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
  covers: (error: BeancountError) => boolean;
} {
  const found = {
    refused: [] as DirectiveJson[],
    uncategorized: [] as DirectiveJson[],
    errors: [] as BeancountError[],
    replaces: (_error: BeancountError) => false,
    covers: (_error: BeancountError) => false,
  };
  const index = indexBlocks(files);
  const reported = unfilledPlaces(errors, files, index);
  if (reported.length === 0) return found;

  const byKey = new Map<string, Refusal[]>();
  for (const { file, line, sold } of reported) {
    const block = index.at(file, line);
    const read = block && readBlock(block);
    const refusal = read && refusalOf(read.postings, sold);
    if (read === undefined || refusal === undefined) continue;
    const list = byKey.get(read.key) ?? [];
    list.push({
      file,
      line,
      endLine: block!.endLine,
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
  const taken: Refusal[] = [];
  const take = (key: string, directive: DirectiveJson, refusal: Refusal) => {
    keys.add(key);
    places.add(placeOf(refusal.file, refusal.line));
    taken.push(refusal);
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
  // is dropped when every transaction it may name is refused, or when the
  // twin the engine left unbooked as it says is (w31-routine/315).
  const named = new Set(
    [...keys].filter((key) =>
      (transactions.get(key) ?? []).every((directive) =>
        found.refused.includes(directive),
      ),
    ),
  );
  let paired: ReturnType<typeof pairBookErrors> | undefined;
  found.replaces = (error) => {
    if (error.severity !== "error" || error.phase === "parse") return false;
    if (placed(error) && places.has(placeOf(error.file, error.line))) {
      return true;
    }
    const key = bookErrorEntryKey(error);
    if (key === undefined || !keys.has(key)) return false;
    if (named.has(key)) return true;
    if (placed(error)) return false;
    paired ??= pairBookErrors(
      errors.filter((each) => !placed(each)),
      directives,
    );
    const pair = paired.get(error);
    return pair !== undefined && found.refused.includes(pair.twins[pair.nth]!);
  };
  found.covers = (error) =>
    placed(error) &&
    taken.some(
      ({ file, line, endLine }) =>
        file === error.file && line < error.line && error.line <= endLine,
    );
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
 * books the others (w31-routine/217), found by the engine's `E3002` on each one's
 * first line in `errors`, or by a price with no number at a cost in their
 * text (w31-routine/220): each with the postings of its failed groups, and stock's
 * error for each failed group. `undefined` when there is none.
 */
export function partlyUnfilled(
  errors: readonly BeancountError[],
  files: FileMap,
): { transactions: PartlyUnfilled[]; errors: BeancountError[] } | undefined {
  const index = indexBlocks(files);
  const reported = unfilledPlaces(errors, files, index);
  if (reported.length === 0) return undefined;
  const transactions: PartlyUnfilled[] = [];
  const found: BeancountError[] = [];
  for (const { file, line, sold } of reported) {
    const block = index.at(file, line);
    const postings = block && transactionPostings(block, readLine);
    const unfilled = postings && unfilledGroups(postings, sold);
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
