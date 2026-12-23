import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import { mayLeaveGroupUnfilled, partlyUnfilled } from "./auto-postings";
import {
  averageAccounts,
  averageBookingErrors,
  mayBookAverage,
} from "./average-booking";
import { indexBlocks, transactionPostings } from "./block-index";
import {
  bookErrorEntryKey,
  locateBookErrors,
  reducedAccount,
  reduction,
  transactionEntryKey,
  unbookedTransactions,
} from "./book-errors";
import {
  bucketCurrency,
  costCurrencyRefusals,
  lotsHeld,
} from "./cost-currency";
import { readCrossFileSource } from "./cross-file-order";
import { restoreEntrySortOrder } from "./entry-sort-order";
import {
  postingCurrencies,
  postingDecimals,
  type PostingCurrencies,
} from "./posting-syntax-errors";
import {
  mayHoldUncostedBesideLots,
  lotlessTransactions,
  uncostedReductionRefusals,
} from "./uncosted-reductions";

/**
 * A transaction whose sale fails in one currency group keeps its other groups
 * (w31-routine/201).
 *
 * Beancount books a transaction one currency group at a time
 * (`booking_full.py:161-250`): its postings are grouped by the currency they
 * weigh in, the cost currency, else the price currency, else the units', and
 * an auto posting joins every group. When a reduction in one group cannot be
 * booked (`No position matches`, `Not enough lots to reduce`, `Ambiguous
 * matches`, `AVERAGE method is not supported`), stock skips that group alone:
 * the transaction keeps its other groups' postings, and they move the
 * balances. The engine refuses the whole transaction, and so does the
 * ledger's AVERAGE refusal (w31-routine/183), so a sale with a fee or a transfer in a
 * second currency left those legs out of every balance, and each later
 * balance assertion on them failed.
 *
 * A group with two numbers left out (a posting with a currency and no number
 * beside an auto posting or another such) fails to interpolate the same way,
 * the transaction's other groups booked (w31-routine/217, `auto-postings.ts`); the
 * engine books the posting against the residual, or refuses the whole
 * transaction.
 *
 * {@link failedCurrencyGroups} finds those transactions in a first booking
 * and comments out the failed group's postings, line for line, so that the
 * source booked again books the other groups as stock does.
 */

/** An indented comment: the transaction goes on past it. */
const COMMENTED_OUT = "  ;";

/**
 * The sale a refusal is about: an account it may be in, and its commodity or
 * the units it asks for, where the error names them. Only a posting at cost
 * that reduces the account's holdings is a sale (w31-routine/355).
 */
interface Sale {
  in: (account: string) => boolean;
  commodity?: string;
  requested?: BigNumber;
}

/** A transaction refused for a sale, on its first line. */
interface Refusal {
  file: string;
  line: number;
  errors: BeancountError[];
  sales: Sale[];
  /**
   * The date and narration it shares with other transactions the engine
   * refused, and how many share them: placed by order, they are booked
   * again together or not at all, or the one left would lose its place.
   */
  twins?: { key: string; count: number };
}

/** A posting line's currencies, and its units number where it writes one. */
type Read = PostingCurrencies & { number?: BigNumber };
type Posting = { line: number; read: Read };

const readPosting = (line: string): Read | undefined => {
  const read = postingCurrencies(line);
  const number = read && postingDecimals(line)?.units.number?.value;
  return read && (number === undefined ? read : { ...read, number });
};

const placed = (
  error: BeancountError,
): error is BeancountError & { file: string; line: number } =>
  typeof error.file === "string" && typeof error.line === "number";

/**
 * Whether a booking with `errors` may hold a transaction refused in one
 * currency group: the engine refused a sale, a file names the AVERAGE method,
 * an account may hold a currency both at cost and without one (w31-routine/203), or
 * a currency group may leave two numbers out: the engine reported more than
 * one posting with no amount (w31-routine/217), or a file writes a price with no
 * number at a cost (w31-routine/220). Most never do, and skip reading the booked
 * stream.
 */
export function mayFailOneGroup(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): boolean {
  return (
    errors.some((error) => reducedAccount(error) !== undefined) ||
    mayLeaveGroupUnfilled(errors, files) ||
    mayBookAverage(files) ||
    mayHoldUncostedBesideLots(files, entryPoint)
  );
}

/**
 * Each transaction refused for a sale: by the engine, found by the date and
 * narration its error names (transactions sharing them only when each has its
 * error, told apart by order), by the ledger for an AVERAGE position, as
 * `average` gives them, and for a posting at cost that reduces a position
 * held without a cost, as `reduced` gives them (w31-routine/203). `undefined` for a
 * transaction whose refusals are not all on its first line.
 */
function refusals(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
  average: {
    accounts: ReadonlySet<string>;
    errors: BeancountError[];
    refused: DirectiveJson[];
    superseded: ReadonlySet<BeancountError>;
  },
  reduced: {
    accounts: string[];
    errors: BeancountError[];
    refused: DirectiveJson[];
    /** The engine's errors stock's refusal stands in for (w6/m14). */
    replaced?: ReadonlySet<BeancountError>;
  },
): Map<DirectiveJson, Refusal | undefined> {
  const found = new Map<DirectiveJson, Refusal | undefined>();
  const add = (
    directive: DirectiveJson,
    error: BeancountError,
    sale: Sale,
    twins?: Refusal["twins"],
  ) => {
    const known = found.get(directive);
    if (known === undefined && found.has(directive)) return;
    if (!placed(error)) {
      found.set(directive, undefined);
    } else if (known === undefined) {
      found.set(directive, {
        file: error.file,
        line: error.line,
        errors: [error],
        sales: [sale],
        twins,
      });
    } else if (known.file !== error.file || known.line !== error.line) {
      found.set(directive, undefined);
    } else {
      known.errors.push(error);
      known.sales.push(sale);
      known.twins ??= twins;
    }
  };

  const named = new Map<string, number>();
  const own = errors.filter((error) => !reduced.replaced?.has(error));
  for (const error of own) {
    const key = reducedAccount(error) && bookErrorEntryKey(error);
    if (key) named.set(key, (named.get(key) ?? 0) + 1);
  }
  if (named.size > 0) {
    const transactions = new Map<string, DirectiveJson[]>();
    for (const directive of directives) {
      if (directive.type !== "transaction") continue;
      const key = transactionEntryKey(directive);
      if (!named.has(key)) continue;
      const list = transactions.get(key) ?? [];
      list.push(directive);
      transactions.set(key, list);
    }
    // Transactions sharing a date and narration are told apart by order when
    // each has its error, as `locateBookErrors` places them.
    const located = locateBookErrors(errors, files, entryPoint);
    const seen = new Map<string, number>();
    errors.forEach((error, index) => {
      if (reduced.replaced?.has(error)) return;
      const reducedBy = reduction(error);
      const key = bookErrorEntryKey(error);
      const list = key === undefined ? undefined : transactions.get(key);
      if (!reducedBy || !list || list.length !== named.get(key!)) return;
      const nth = seen.get(key!) ?? 0;
      seen.set(key!, nth + 1);
      // Stock lists the AVERAGE refusal of the same sale alone (w31-routine/202).
      if (average.superseded.has(error)) return;
      add(
        list[nth]!,
        located[index]!,
        {
          in: (account) => account === reducedBy.account,
          commodity: reducedBy.commodity,
          requested:
            reducedBy.requested === undefined
              ? undefined
              : new BigNumber(reducedBy.requested),
        },
        list.length > 1 ? { key: key!, count: list.length } : undefined,
      );
    });
  }
  average.refused.forEach((directive, index) =>
    add(directive, average.errors[index]!, {
      in: (account) => average.accounts.has(account),
    }),
  );
  reduced.refused.forEach((directive, index) =>
    add(directive, reduced.errors[index]!, {
      in: (account) => account === reduced.accounts[index],
    }),
  );
  return found;
}

/**
 * A refused transaction's postings by the group stock books each in, read
 * off its text, with those whose cost currency is left to the account's lots
 * apart. `undefined` when the text has two auto postings or leaves a
 * currency stock does not settle, and when the transaction has one group,
 * which a failed sale refuses whole.
 */
function groupsOf(
  postings: readonly Posting[],
): { groups: Map<Posting, string>; unsettled: Posting[] } | undefined {
  if (postings.filter(({ read }) => read.auto).length > 1) return undefined;
  const groups = new Map<Posting, string>();
  const unsettled: Posting[] = [];
  for (const posting of postings) {
    if (posting.read.auto) continue;
    const bucket = bucketCurrency(posting.read);
    if (bucket !== undefined) groups.set(posting, bucket);
    // Only a cost's currency is left to the account's lots.
    else if (posting.read.cost !== undefined) unsettled.push(posting);
    else return undefined;
  }
  // Stock gives a lone unsettled posting the transaction's one group.
  const known = new Set(groups.values()).size;
  if (known + unsettled.length < 2 || (known === 1 && unsettled.length === 1)) {
    return undefined;
  }
  return { groups, unsettled };
}

/** Lines `from` to `to`, both 1-based and included. */
const span = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/**
 * The lines of each of `postings` (the postings of `block`) that `pick`
 * takes, up to the next posting: the metadata and comments are the posting's.
 */
function postingLines<T extends { line: number }>(
  block: { endLine: number },
  postings: readonly T[],
  pick: (posting: T) => boolean,
): number[] {
  return postings.flatMap((posting, at) =>
    pick(posting)
      ? span(posting.line, (postings[at + 1]?.line ?? block.endLine + 1) - 1)
      : [],
  );
}

/** `text` with each of `lines` (1-based) commented out, its line breaks kept. */
function commentedOut(text: string, lines: ReadonlySet<number>): string {
  // `split` keeps the separators at odd indexes: lines are the even ones.
  const parts = text.split(/(\r?\n)/u);
  for (let i = 0, line = 1; i < parts.length; i += 2, line += 1) {
    if (lines.has(line)) parts[i] = COMMENTED_OUT;
  }
  return parts.join("");
}

/**
 * The transactions that fail in one currency group where stock books their
 * other groups, in `directives` (one booking of `files`) and its `errors`: a
 * sale that fails (below), and a group with two numbers left out (w31-routine/217).
 * Returns `files` with each failed group's
 * postings commented out, a posting's metadata and comments with it, every
 * line kept, and stock's errors for those transactions. `undefined` when
 * there is none.
 */
export function failedCurrencyGroups(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): { files: FileMap; errors: BeancountError[] } | undefined {
  const sales = failedSaleGroups(directives, errors, files, entryPoint);
  const unfilled = partlyUnfilled(errors, files);
  if (unfilled === undefined) return sales;
  const blanked = new Map<string, Set<number>>();
  for (const { file, block, postings, failed } of unfilled.transactions) {
    const lines = blanked.get(file) ?? new Set<number>();
    blanked.set(file, lines);
    postingLines(block, postings, (posting) => failed.has(posting)).forEach(
      (line) => lines.add(line),
    );
  }
  const source = sales?.files ?? files;
  const result: FileMap = { ...source };
  for (const [file, lines] of blanked) {
    result[file] = commentedOut(source[file]!, lines);
  }
  return {
    files: result,
    errors: [...(sales?.errors ?? []), ...unfilled.errors],
  };
}

/** Those of `postings` that `keep` takes, or all of them where it takes none. */
const narrowed = (
  postings: Posting[],
  keep: (posting: Posting) => boolean,
): Posting[] => {
  const kept = postings.filter(keep);
  return kept.length > 0 ? kept : postings;
};

/** A refused transaction's postings, in the groups stock books them in. */
interface Grouped {
  refusal: Refusal;
  postings: Posting[];
  groups: Map<Posting, string>;
  /** Those whose cost currency is left to the account's lots. */
  unsettled: Posting[];
}

/** The postings at cost that `sale` may be, by its account and commodity. */
const named = (grouped: Grouped, sale: Sale): Posting[] =>
  narrowed(
    grouped.postings.filter(
      ({ read }) => read.cost !== undefined && sale.in(read.account),
    ),
    ({ read }) =>
      sale.commodity === undefined ||
      read.units === undefined ||
      read.units === sale.commodity,
  );

/**
 * Whether `grouped`'s failed group is read off the accounts' positions: a
 * cost currency it leaves to the lots, or a sale that may be postings of two
 * groups. Most failed sales are the one posting at cost in their account.
 */
const readsPositions = (grouped: Grouped): boolean =>
  grouped.unsettled.length > 0 ||
  grouped.refusal.sales.some(
    (sale) =>
      new Set(
        named(grouped, sale).map((posting) => grouped.groups.get(posting)),
      ).size > 1,
  );

/**
 * The one group of `grouped`'s failed sales, against `held`, the accounts'
 * positions before it where {@link readsPositions}: `undefined` when the
 * sales are in two groups or in none, or the transaction has no other group.
 * A cost currency left out takes the one cost currency of the account's lots
 * (none, or two, and the transaction stays refused whole).
 *
 * A sale is a posting at cost in an account its refusal names, in the
 * commodity the error names where it names one, that reduces the account's
 * positions, as stock reads a reduction: a buy in another currency group of
 * the same account is booked with that group (w31-routine/355). Of two such sales,
 * the one of the units a `Not enough units` error asks for is it. Each test
 * narrows the postings only where one passes it, so a sale the text or the
 * error does not tell apart (a units currency left out, an error about a
 * commodity no posting holds) leaves every posting it may be.
 */
function failedGroup(
  grouped: Grouped,
  held: ReturnType<typeof lotsHeld> | undefined,
): string | undefined {
  for (const posting of grouped.unsettled) {
    const [currency, ...others] = held!.costCurrencies(posting.read.account);
    if (currency === undefined || others.length > 0) return undefined;
    grouped.groups.set(posting, currency);
  }
  const reduces = ({ read }: Posting) =>
    held === undefined ||
    read.units === undefined ||
    (read.number !== undefined &&
      held.reducedBy(read.account, read.units, read.number));
  const failed = new Set<string>();
  for (const sale of grouped.refusal.sales) {
    let sales = narrowed(named(grouped, sale), reduces);
    sales = narrowed(
      sales,
      ({ read }) =>
        sale.requested !== undefined &&
        read.number?.abs().eq(sale.requested) === true,
    );
    for (const posting of sales) failed.add(grouped.groups.get(posting)!);
  }
  const [group, ...others] = failed;
  return group === undefined ||
    others.length > 0 ||
    new Set(grouped.groups.values()).size < 2
    ? undefined
    : group;
}

/**
 * The transactions that a sale failing in one currency group refuses whole
 * where stock books their other groups, in `directives` (one booking of
 * `files`) and its `errors`: the engine's own refusals of a sale (no lot
 * matches, too few units, an ambiguous match) and the ledger's refusal of a
 * sale from an AVERAGE position. Returns `files` with each failed group's
 * postings commented out, a posting's metadata and comments with it, every
 * line kept, and the errors those transactions keep, each on the
 * transaction's first line. `undefined` when there is none.
 *
 * Each posting is put in its group as stock puts it from the text: a cost
 * that leaves its currency out takes the price's, and with no price the
 * cost currency of the account's lots, when they are all in one. A
 * transaction whose text does not settle that, or whose failed sales are not
 * all in one group, stays refused whole.
 */
function failedSaleGroups(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): { files: FileMap; errors: BeancountError[] } | undefined {
  const accounts = mayBookAverage(files)
    ? averageAccounts(directives, files, entryPoint)
    : new Set<string>();
  const holdsUncosted = mayHoldUncostedBesideLots(files, entryPoint);
  if (
    accounts.size === 0 &&
    !holdsUncosted &&
    !errors.some((error) => reducedAccount(error))
  ) {
    return undefined;
  }
  let ordered: DirectiveJson[] | undefined;
  const inOrder = () =>
    (ordered ??= restoreEntrySortOrder([...directives], files, entryPoint));
  const average =
    accounts.size > 0
      ? averageBookingErrors(inOrder(), files, entryPoint, errors)
      : { errors: [], refused: [], superseded: new Set<BeancountError>() };

  // The transactions refused: by the engine, for AVERAGE, and with a cost
  // stock cannot categorize, which the engine may have booked (w31-routine/198).
  // They hold nothing.
  let refused: Set<DirectiveJson> | undefined;
  const unbooked = () => {
    if (refused !== undefined) return refused;
    refused = new Set([
      ...unbookedTransactions(errors, directives),
      ...average.refused,
    ]);
    for (const directive of costCurrencyRefusals(
      inOrder(),
      errors,
      files,
      entryPoint,
      refused,
    ).refused) {
      refused.add(directive);
    }
    return refused;
  };

  const index = indexBlocks(files, readCrossFileSource);
  const read = new Map<DirectiveJson, Grouped>();
  // A posting at cost that reduces a position held without a cost and
  // matches no lot fails its group, the transaction's others booked (w31-routine/203).
  let reduced: Parameters<typeof refusals>[5] = {
    accounts: [],
    errors: [],
    refused: [],
  };
  if (holdsUncosted) {
    reduced = uncostedReductionRefusals(
      inOrder(),
      errors,
      files,
      entryPoint,
      unbooked(),
      lotlessTransactions(errors, directives),
    );
  }
  if (
    accounts.size === 0 &&
    reduced.refused.length === 0 &&
    !errors.some((error) => reducedAccount(error))
  ) {
    return undefined;
  }
  const found = refusals(
    directives,
    errors,
    files,
    entryPoint,
    { accounts, ...average },
    reduced,
  );
  for (const [directive, refusal] of found) {
    if (refusal === undefined) continue;
    const block = index.at(refusal.file, refusal.line);
    const postings = block && transactionPostings(block, readPosting);
    const grouped = postings && groupsOf(postings);
    if (grouped)
      read.set(directive, { refusal, postings: postings!, ...grouped });
  }
  if (read.size === 0) return undefined;

  // Each transaction's failed group, read where it needs them off the
  // accounts' positions before it, as booked so far without the transactions
  // refused: the rest take the cost currency of the account's lots, and a
  // sale reduces them.
  const failedGroups = new Map<DirectiveJson, string>();
  const held = [...read.values()].some(readsPositions) ? lotsHeld() : undefined;
  const skipped = held && unbooked();
  for (const directive of held ? inOrder() : read.keys()) {
    const grouped = read.get(directive);
    const group = grouped && failedGroup(grouped, held);
    if (group !== undefined) failedGroups.set(directive, group);
    if (held && !skipped!.has(directive)) held.book(directive);
  }
  const failing = [...read].flatMap(([directive, grouped]) => {
    const group = failedGroups.get(directive);
    return group === undefined ? [] : [{ ...grouped, group }];
  });
  const twins = new Map<string, number>();
  for (const { refusal } of failing) {
    const key = refusal.twins?.key;
    if (key !== undefined) twins.set(key, (twins.get(key) ?? 0) + 1);
  }
  const blanked = new Map<string, Set<number>>();
  const kept: BeancountError[] = [];
  for (const { refusal, postings, groups, group } of failing) {
    if (refusal.twins && twins.get(refusal.twins.key) !== refusal.twins.count) {
      continue;
    }
    const lines = blanked.get(refusal.file) ?? new Set<number>();
    blanked.set(refusal.file, lines);
    const block = index.at(refusal.file, refusal.line)!;
    postingLines(
      block,
      postings,
      (posting) => groups.get(posting) === group,
    ).forEach((line) => lines.add(line));
    kept.push(...refusal.errors);
  }
  if (kept.length === 0) return undefined;
  const result: FileMap = { ...files };
  for (const [file, lines] of blanked) {
    result[file] = commentedOut(files[file]!, lines);
  }
  return { files: result, errors: kept };
}
